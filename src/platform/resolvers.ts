import type {API, Action, Config, Dataset, Diff, Edge, Gap, Lot, Reply, Snapshot, Source, Status} from '../shared/contracts'
import {classifyPrepared, prepare} from '../engine/classify'
import {EngineError, StaleRevisionError} from '../engine/errors'
import {
  explain as engineExplain,
  projectHistory,
  projectRanking,
  projectRevisionSnapshot,
  simulateRevision,
  verifiedEvidenceRequest,
  investigationSourceVersions,
} from '../engine/investigate'
import {rankGapsPrepared, type Ranking} from '../engine/rank'
import {
  applyVerifiedEvidence,
  createRevisionSnapshot,
  validateRevisionSources,
  validateRevisionSnapshot,
  type RevisionSnapshot,
} from '../engine/snapshot'
import {validateQuery} from '../engine/validate'
import {
  actionIdentity,
  canonicalAction,
  correlationId,
  correlationJql,
  issueUrl,
  newClaimId,
  newPreviewToken,
  planAction,
  sameAction,
  validateActionDocument,
  type ActionPlan,
} from './actions'
import {isReviewer, readTrustedContext, type TrustedContext} from './auth'
import {ConfluenceError, type ConfluenceAdapter} from './confluence'
import {hydrateDataset} from './dataset'
import {DEMO_SEED} from './demo'
import {
  createEvidenceService,
  type EvidenceIssue,
  type EvidenceService,
  type LiveEvidence,
} from './evidence'
import {isConsentRequired} from './http'
import {
  JiraError,
  JiraWriteError,
  adfToText,
  type JiraAdapter,
  type JiraIssue,
  type JiraProject,
  type JiraSearchIssue,
} from './jira'
import {AppError, fail, failureFor, newRequestId, ok} from './reply'
import {
  apiSchemas,
  configInput,
  parseInput,
  summarizeInput,
  type ConfigRecord,
  type DataRecord,
  type PreviewRecord,
  type ActionReservation,
} from './schemas'
import {
  canonicalJson,
  gapsWithRanking,
  digestOf,
  investigationId,
  MAX_REVISIONS,
  PlatformStore,
  reviewerPolicyOf,
  StoreError,
  type RevisionRankingEntry,
  type StoredRevision,
} from './store'

export type ResolverRequest = {
  payload: unknown
  context: Record<string, unknown>
}

export type ResolverHandler = (request: ResolverRequest) => Promise<Reply<unknown>>

export type ResolverDeps = {
  store: (installationId: string) => PlatformStore
  jira: JiraAdapter
  confluence: ConfluenceAdapter
  evidence?: EvidenceService
  reviewers: ReadonlySet<string>
  allowJiraAdminReviewer: boolean
  installationId: () => string | undefined
  newRequestId?: () => string
  now?: () => string
}

export function createResolvers(deps: ResolverDeps): Record<string, ResolverHandler> {
  const requestId = deps.newRequestId ?? newRequestId
  const now = deps.now ?? (() => new Date().toISOString())
  const evidence = deps.evidence ?? createEvidenceService({jira: deps.jira, confluence: deps.confluence})

  async function guarded(
    request: ResolverRequest,
    run: (context: TrustedContext, id: string) => Promise<Reply<unknown>>
  ): Promise<Reply<unknown>> {
    const id = requestId()
    const context = readTrustedContext(request.context, deps.installationId())
    if (!context) return fail(id, 'FORBIDDEN', 'Open TraceRivet from Jira and sign in with an Atlassian account.')
    try {
      return await run(context, id)
    } catch (error) {
      if (isConsentRequired(error)) throw error
      return platformFailure(error, id)
    }
  }

  async function checkJiraAdmin(): Promise<{
    state: 'verified' | 'denied' | 'unavailable'
    error?: unknown
  }> {
    if (!deps.jira.isJiraAdmin) return {state: 'unavailable'}
    try {
      return {state: (await deps.jira.isJiraAdmin()) ? 'verified' : 'denied'}
    } catch (error) {
      if (isConsentRequired(error)) throw error
      return {state: 'unavailable', error}
    }
  }

  async function jiraAdminFailure(id: string): Promise<Reply<never> | null> {
    const check = await checkJiraAdmin()
    if (check.state === 'verified') return null
    if (check.state === 'denied') {
      return fail(
        id,
        'FORBIDDEN',
        'This operation requires global Jira Administer permission or a TraceRivet reviewer allowlist entry.'
      )
    }
    if (check.error instanceof JiraError && check.error.kind === 'forbidden') {
      return fail(id, 'FORBIDDEN', 'Jira denied the administrator permission check. Sign in with an account that can access Jira.')
    }
    return fail(id, 'SOURCE_UNAVAILABLE', 'Jira administrator permission could not be checked. Try again.')
  }

  async function status(context: TrustedContext, id: string, payload: unknown): Promise<Reply<Status>> {
    const parsed = parseInput(apiSchemas.status, payload)
    if (!parsed.success) return fail(id, 'INVALID_INPUT', `Correct the request: ${parsed.fields}.`)

    const allowlisted = isReviewer(context, deps.reviewers)
    let reviewer = allowlisted
    let reviewerCheck: NonNullable<Status['reviewerCheck']> = allowlisted ? 'verified' : 'disabled'
    const warnings: string[] = []
    let config = null
    let data = null
    let stored = true
    try {
      const store = deps.store(context.installationId)
      config = await store.readConfig()
      data = await store.readData()
    } catch {
      stored = false
      warnings.push('Stored TraceRivet configuration is unavailable. Contact the TraceRivet administrator.')
    }

    if (!allowlisted) {
      if (!deps.allowJiraAdminReviewer) {
        reviewerCheck = 'disabled'
      } else if (!stored) {
        reviewerCheck = 'unavailable'
      } else if (config && reviewerPolicyOf(config) !== 'jira-admin') {
        // A legacy configuration is never upgraded by an administrator.
        reviewerCheck = 'legacy'
      } else {
        const check = await checkJiraAdmin()
        reviewerCheck = check.state
        reviewer = check.state === 'verified'
        if (check.state === 'denied') {
          warnings.push('Your account does not hold the global Jira Administer permission.')
        } else if (check.state === 'unavailable') {
          warnings.push('Jira administrator permission could not be checked. Retry status.')
        }
      }
    }

    const datasetVersion = data?.datasetVersion ?? config?.mapping.datasetVersion ?? 'v1'
    const ready = stored && config !== null && data !== null && config.mapping.datasetVersion === data.datasetVersion
    let jira: Status['jira'] = 'unavailable'
    let confluence: Status['confluence'] = 'unavailable'
    let canCreate = false

    if (stored && config && !data) {
      warnings.push('Stored demo data is missing or inconsistent. Contact the TraceRivet administrator; published configuration is not replaced automatically.')
    }
    if (stored && !config && data) warnings.push('Setup is incomplete. Run setup again.')
    if (stored && config && data && config.mapping.datasetVersion !== data.datasetVersion) {
      warnings.push('Stored configuration is inconsistent. Contact the TraceRivet administrator; it is not replaced automatically.')
    }

    if (stored && config) {
      let projectId: string | null = null
      try {
        const project = await deps.jira.getProject(config.mapping.projectKey)
        projectId = project.id
        const permission = await deps.jira.getPermissions(project.id)
        canCreate = permission.create
      } catch (error) {
        if (isConsentRequired(error)) throw error
        warnings.push(jiraWarning(error))
      }

      // Metadata access is not availability: the same service used by setup
      // retrieves and validates the bodies, as the current caller.
      let live: LiveEvidence | null = null
      try {
        live = await evidence.retrieve(config.mapping)
      } catch (error) {
        if (isConsentRequired(error)) throw error
        warnings.push('Live source checks could not be completed.')
      }
      if (live) {
        warnings.push(...live.warnings)
        jira =
          projectId !== null && live.jira === 'live' && live.defect?.projectId === projectId
            ? 'live'
            : 'unavailable'
        confluence = live.confluence
        if (jira === 'unavailable' && live.jira === 'live') {
          canCreate = false
          warnings.push('Configured Jira records are unavailable.')
        }
      }
    }

    return ok(id, {ready, reviewer, reviewerCheck, canCreate, jira, confluence, datasetVersion}, dedupe(warnings))
  }

  async function setupDemo(context: TrustedContext, id: string, payload: unknown): Promise<Reply<Status>> {
    const allowlisted = isReviewer(context, deps.reviewers)
    if (!allowlisted && !deps.allowJiraAdminReviewer) {
      return fail(id, 'FORBIDDEN', 'This operation requires a TraceRivet reviewer.')
    }
    if (!allowlisted) {
      const denied = await jiraAdminFailure(id)
      if (denied) return denied
    }
    const parsed = configInput.safeParse(payload)
    if (!parsed.success) return fail(id, 'INVALID_INPUT', `Correct the request: ${summarizeInput(parsed.error)}.`)
    const mapping = parsed.data
    if (mapping.datasetVersion !== DEMO_SEED.datasetVersion) {
      return fail(id, 'INVALID_INPUT', 'Choose the dataset version provided by this TraceRivet build.')
    }

    // A replay is a no-op on immutable storage. Decide it before any live read
    // so a drifted or briefly unavailable source cannot break idempotency.
    const store = deps.store(context.installationId)
    let existing
    try {
      existing = await store.readConfig()
    } catch (error) {
      return setupStoreFailure(error, id)
    }
    if (existing) {
      const policy = reviewerPolicyOf(existing)
      if (!allowlisted && policy !== 'jira-admin') {
        return fail(
          id,
          'FORBIDDEN',
          'This installation uses the legacy allowlist reviewer policy. A Jira administrator cannot take it over.'
        )
      }
      try {
        await store.initialize(mapping, DEMO_SEED, policy)
      } catch (error) {
        return setupStoreFailure(error, id)
      }
      // Report the storage state as it is now. A later read failure must not
      // be hidden behind a forced ready flag.
      const current = await status(context, id, {})
      if (!current.ok) return current
      return ok(id, current.data, dedupe(['Existing configuration was preserved.', ...current.warnings]))
    }

    let project
    try {
      project = await deps.jira.getProject(mapping.projectKey)
    } catch (error) {
      if (isConsentRequired(error)) throw error
      return setupJiraFailure(error, id)
    }

    let permission
    try {
      permission = await deps.jira.getPermissions(project.id)
    } catch (error) {
      if (isConsentRequired(error)) throw error
      return fail(id, 'SOURCE_UNAVAILABLE', 'Jira permissions could not be verified. Try again.')
    }
    if (!permission.create) {
      return fail(id, 'FORBIDDEN', 'You need Create issues permission in the selected Jira project.')
    }

    let issueType
    try {
      issueType = await deps.jira.findIssueType(project.key, mapping.issueTypeId)
    } catch (error) {
      if (isConsentRequired(error)) throw error
      return setupJiraFailure(error, id)
    }
    if (!issueType) {
      return fail(id, 'INVALID_INPUT', 'Choose an issue type available in the selected Jira project.')
    }
    if (issueType.subtask) {
      return fail(id, 'INVALID_INPUT', 'Choose a standard issue type. Subtasks are not supported for TraceRivet actions.')
    }

    // Metadata alone is not ingestion: the configured bodies must parse into
    // valid TraceRivet evidence for this part, project and dataset version.
    const live = await evidence.retrieve(mapping)
    const defectIssue = live.issues.find((issue) => issue.slot === 'defect')
    if (defectIssue) return setupEvidenceFailure(defectIssue, id, 'defect')
    const pageIssue = live.issues.find((issue) => issue.slot !== 'defect')
    if (pageIssue) return setupEvidenceFailure(pageIssue, id, 'page')
    if (!live.sources.some((source) => source.kind === 'defect')) {
      return fail(id, 'SOURCE_UNAVAILABLE', 'Jira is temporarily unavailable. Try again.')
    }
    // The project key was authorized a moment ago; the issue must belong to
    // that same project id, not merely carry the same key.
    if (!live.defect || live.defect.projectId === null || live.defect.projectId !== project.id) {
      return fail(id, 'INVALID_INPUT', 'The Jira issue does not belong to the selected project.')
    }

    let result
    try {
      result = await store.initialize(mapping, DEMO_SEED, allowlisted ? 'allowlist' : 'jira-admin')
    } catch (error) {
      return setupStoreFailure(error, id)
    }

    const warnings = [
      ...(result.state === 'existing'
        ? ['Existing configuration was preserved.']
        : result.state === 'resumed'
          ? ['Interrupted setup was completed.']
          : []),
      ...live.warnings,
    ]
    return ok(
      id,
      {
        ready: true,
        reviewer: true,
        reviewerCheck: 'verified',
        canCreate: permission.create,
        jira: 'live',
        confluence: live.confluence,
        datasetVersion: DEMO_SEED.datasetVersion,
      },
      warnings
    )
  }

  async function requireProject(config: ConfigRecord): Promise<{id: string; key: string}> {
    try {
      return await deps.jira.getProject(config.mapping.projectKey)
    } catch (error) {
      if (isConsentRequired(error)) throw error
      if (error instanceof JiraError) {
        if (error.kind === 'forbidden') {
          throw new AppError('FORBIDDEN', 'You do not have access to the configured Jira project.')
        }
        if (error.kind === 'rate_limited') {
          throw new AppError('SOURCE_UNAVAILABLE', 'Jira is rate limited. Try again shortly.')
        }
      }
      throw new AppError('SOURCE_UNAVAILABLE', 'Jira is temporarily unavailable. Try again.')
    }
  }

  // Access to the configured project is rechecked before any saved revision
  // is read, not only when the investigation is first opened.
  async function loaded(context: TrustedContext): Promise<{
    store: PlatformStore
    config: ConfigRecord
    data: DataRecord
    dataset: Dataset
    projectId: string
    projectKey: string
  }> {
    const store = deps.store(context.installationId)
    const config = await store.readConfig()
    if (!config) throw new AppError('NOT_READY', 'Complete TraceRivet setup first.')
    const project = await requireProject(config)
    const data = await store.readData()
    if (!data) {
      throw new AppError('INTERNAL', 'Stored TraceRivet data is missing. Contact the TraceRivet administrator.')
    }
    if (config.mapping.datasetVersion !== data.datasetVersion) {
      throw new AppError('INTERNAL', 'Stored TraceRivet configuration is inconsistent. Contact the TraceRivet administrator.')
    }
    return {
      store,
      config,
      data,
      dataset: hydrateDataset(data),
      projectId: project.id,
      projectKey: project.key,
    }
  }

  async function liveContext(
    config: ConfigRecord,
    projectId: string
  ): Promise<{warnings: string[]; evidence: LiveEvidence | null}> {
    try {
      const live = await evidence.retrieve(config.mapping)
      // Do not retain an anchor from a different project merely because its key
      // matches. A missing/invalid anchor makes every live slot unavailable.
      if (
        live.jira !== 'live' ||
        live.defect?.projectId !== projectId ||
        live.defect.projectKey !== config.mapping.projectKey ||
        live.defect.key !== config.mapping.defectKey
      ) {
        return {
          warnings: ['Configured Jira evidence could not be verified against the authorized project. Live documentary coverage is unavailable.'],
          evidence: null,
        }
      }
      const warnings = [...live.warnings]
      if (Object.keys(config.mapping.pageRefs).length === 0) {
        warnings.push('No optional Confluence sources are configured; documentary coverage is limited to the Jira defect.')
      }
      return {warnings: dedupe(warnings), evidence: live}
    } catch (error) {
      if (isConsentRequired(error)) throw error
      return {warnings: ['Live source coverage could not be checked.'], evidence: null}
    }
  }

  function assertRevisionUsable(dataset: Dataset, data: DataRecord, stored: {datasetDigest: string; snapshot: RevisionSnapshot}): void {
    if (stored.datasetDigest !== data.datasetDigest || stored.snapshot.datasetVersion !== data.datasetVersion) {
      throw new AppError('INTERNAL', 'Stored TraceRivet investigation data is inconsistent. Contact the TraceRivet administrator.')
    }
    try {
      validateRevisionSnapshot(stored.snapshot)
      validateRevisionSources(dataset, stored.snapshot)
    } catch (error) {
      if (error instanceof EngineError) {
        throw new AppError('INTERNAL', 'Stored TraceRivet investigation data is inconsistent. Contact the TraceRivet administrator.')
      }
      throw error
    }
  }

  async function investigate(
    context: TrustedContext,
    id: string,
    payload: unknown
  ): Promise<Reply<API['investigate'][1]>> {
    const parsed = parseInput(apiSchemas.investigate, payload)
    if (!parsed.success) return fail(id, 'INVALID_INPUT', `Correct the request: ${parsed.fields}.`)
    const input = parsed.data as API['investigate'][0]
    const {store, config, data, dataset, projectId} = await loaded(context)
    const requested: Lot = {
      supplierId: input.supplierId,
      partId: input.partId,
      lotId: input.lotId,
      datasetVersion: input.datasetVersion,
    }
    let canonical: Lot
    try {
      canonical = validateQuery(dataset, requested).lot
    } catch (error) {
      return engineFailure(error, id)
    }
    const investigation = investigationId(canonical)
    const live = await liveContext(config, projectId)
    const warnings = dedupe([syntheticWarning(dataset.version), ...live.warnings])
    const revisions = await store.readRevisions(investigation)
    if (revisions.length > 0) {
      const head = revisions[revisions.length - 1]
      assertRevisionUsable(dataset, data, head)
      verifyRevisionCanonically(dataset, head.snapshot)
      return ok(id, visibleSnapshot(head.snapshot, head.ranking, dataset, live.evidence), dedupe([...warnings, ...versionWarnings(head.snapshot, live.evidence)]))
    }

    const prepared = asCorrupt(() => prepare(dataset))
    const classification = asCorrupt(() => classifyPrepared(prepared, canonical))
    const ranking = asCorrupt(() => rankGapsPrepared(prepared, canonical))
    const snapshot = asCorrupt(() =>
      createRevisionSnapshot(dataset, classification, {
        investigationId: investigation,
        revision: 1,
        parent: null,
        at: now(),
        reviewerId: null,
        reason: 'Baseline',
        sourceVersions: revisionSourceVersions(dataset, canonical, live.evidence),
      })
    )
    const entries = rankingEntries(ranking)
    const written = await store.createRevision(snapshot, entries, data.datasetDigest)
    if (written === 'exists') {
      const current = await store.readRevisions(investigation)
      const head = current[current.length - 1]
      assertRevisionUsable(dataset, data, head)
      verifyRevisionCanonically(dataset, head.snapshot)
      return ok(id, visibleSnapshot(head.snapshot, head.ranking, dataset, live.evidence), dedupe([...warnings, ...versionWarnings(head.snapshot, live.evidence)]))
    }
    return ok(id, visibleSnapshot(snapshot, entries, dataset, live.evidence), warnings)
  }

  async function storedRevision(
    store: PlatformStore,
    investigation: string,
    revision: number
  ): Promise<StoredRevision> {
    if (!/^INV-[a-f0-9]{16}$/.test(investigation)) {
      throw new AppError('INVALID_INPUT', 'Reload the investigation and try again.')
    }
    const revisions = await store.readRevisions(investigation)
    const stored = revisions.find((record) => record.revision === revision)
    if (!stored) throw new AppError('INVALID_INPUT', 'Reload the investigation and try again.')
    return stored
  }

  async function contextualSources(
    dataset: Dataset,
    config: ConfigRecord,
    projectId: string,
    snapshot: RevisionSnapshot,
    batchId: string,
    base: readonly Source[]
  ): Promise<{sources: Source[]; warnings: string[]}> {
    const live = await liveContext(config, projectId)
    const warnings = [...live.warnings]
    const relevant = relevantLotIds(dataset, snapshot, batchId)
    // Synthetic physical records are valid for this demonstration. Synthetic
    // documentary text must never fill a missing live document slot.
    const merged = new Map(base.filter((source) => source.kind === 'physical').map((source) => [source.id, source]))
    if (live.evidence) {
      for (const source of live.evidence.sources) {
        if (source.kind === 'physical' || source.partId !== snapshot.lot.partId) continue
        const lot = source.lotId?.trim()
        if (lot !== undefined && lot !== snapshot.lot.lotId && !relevant.has(lot)) continue
        const recorded = snapshot.sourceVersions[source.id]
        if (recorded === undefined) {
          warnings.push(`Contextual source ${source.id} has no recorded live version for revision ${snapshot.revision}; showing current context only.`)
        } else if (recorded !== source.version) {
          warnings.push(`Contextual source ${source.id} is at version ${source.version}; revision ${snapshot.revision} recorded version ${recorded}. The saved revision is unchanged.`)
        }
        merged.set(source.id, source)
      }
    }
    return {
      sources: [...merged.values()].sort((left, right) => left.id.localeCompare(right.id)),
      warnings: dedupe([syntheticWarning(dataset.version), ...warnings]),
    }
  }

  async function explain(
    context: TrustedContext,
    id: string,
    payload: unknown
  ): Promise<Reply<API['explain'][1]>> {
    const parsed = parseInput(apiSchemas.explain, payload)
    if (!parsed.success) return fail(id, 'INVALID_INPUT', `Correct the request: ${parsed.fields}.`)
    const input = parsed.data as API['explain'][0]
    const {store, config, data, dataset, projectId} = await loaded(context)
    const stored = await storedRevision(store, input.ref.investigationId, input.ref.revision)
    assertRevisionUsable(dataset, data, stored)
    if (!stored.snapshot.batches.some((batch) => batch.batchId === input.batchId)) {
      return fail(id, 'INVALID_INPUT', 'Choose a batch from this investigation.')
    }
    const result = asCorrupt(() => engineExplain(dataset, stored.snapshot, input))
    const contextual = await contextualSources(dataset, config, projectId, stored.snapshot, input.batchId, result.sources)
    return ok(id, {...result, sources: contextual.sources}, contextual.warnings)
  }

  async function simulate(
    context: TrustedContext,
    id: string,
    payload: unknown
  ): Promise<Reply<API['simulate'][1]>> {
    const parsed = parseInput(apiSchemas.simulate, payload)
    if (!parsed.success) return fail(id, 'INVALID_INPUT', `Correct the request: ${parsed.fields}.`)
    const input = parsed.data as API['simulate'][0]
    const {store, data, dataset} = await loaded(context)
    const stored = await storedRevision(store, input.ref.investigationId, input.ref.revision)
    assertRevisionUsable(dataset, data, stored)
    const gap = stored.snapshot.gaps.find((item) => item.gapId === input.gapId)
    if (!gap || !gap.options.includes(input.outcomeId)) {
      return fail(id, 'INVALID_INPUT', 'Choose a permitted outcome for this saved gap.')
    }
    const result = asCorrupt(() => simulateRevision(dataset, stored.snapshot, input))
    return ok(id, result, [
      'Simulation only. No revision was saved and no Jira or Confluence content was changed.',
    ])
  }

  async function commitEvidence(
    context: TrustedContext,
    id: string,
    payload: unknown
  ): Promise<Reply<API['commitEvidence'][1]>> {
    const allowlisted = isReviewer(context, deps.reviewers)
    if (!allowlisted && !deps.allowJiraAdminReviewer) {
      return fail(id, 'FORBIDDEN', 'This operation requires a TraceRivet reviewer.')
    }
    if (!allowlisted) {
      // Global Jira administration is rechecked on every privileged request,
      // so revocation applies to the next commit.
      const denied = await jiraAdminFailure(id)
      if (denied) return denied
    }
    const parsed = parseInput(apiSchemas.commitEvidence, payload)
    if (!parsed.success) return fail(id, 'INVALID_INPUT', `Correct the request: ${parsed.fields}.`)
    const input = parsed.data as API['commitEvidence'][0]
    const {store, config, data, dataset, projectId} = await loaded(context)
    if (!allowlisted && reviewerPolicyOf(config) !== 'jira-admin') {
      return fail(id, 'FORBIDDEN', 'This installation uses the legacy allowlist reviewer policy.')
    }
    if (!/^INV-[a-f0-9]{16}$/.test(input.investigationId)) {
      return fail(id, 'INVALID_INPUT', 'Reload the investigation and try again.')
    }
    const revisions = await store.readRevisions(input.investigationId)
    const head = revisions[revisions.length - 1]
    if (!head) return fail(id, 'INVALID_INPUT', 'No saved investigation matches this request.')
    assertRevisionUsable(dataset, data, head)
    if (head.revision >= MAX_REVISIONS) {
      return fail(
        id,
        'INTERNAL',
        'This investigation reached the supported revision limit. Contact the TraceRivet administrator.'
      )
    }
    if (input.expectedRevision !== head.revision) {
      return fail(id, 'STALE_REVISION', 'Reload the latest revision before retrying.')
    }
    if (head.snapshot.gaps.filter((gap) => gap.options.includes(input.recordId)).length !== 1) {
      return fail(id, 'INVALID_INPUT', 'Choose an applicable evidence record for this investigation.')
    }
    const live = await liveContext(config, projectId)
    const trusted = {reviewerId: context.accountId, at: now()}
    const request = asCorrupt(() => verifiedEvidenceRequest(dataset, head.snapshot, input, trusted))
    const result = asCorrupt(() => applyVerifiedEvidence(dataset, head.snapshot, request))
    const entries = asCorrupt(() =>
      rankingEntries(
        rankGapsPrepared(prepare(dataset), result.snapshot.lot, {
          activeRecordIds: result.snapshot.overlay,
        })
      )
    )
    // Record exactly the contextual evidence visible at this publication. The
    // engine preserves context by default, so replace only the version map
    // with physical pins + current observed context; old records stay intact.
    const snapshot: RevisionSnapshot = {
      ...result.snapshot,
      sourceVersions: revisionSourceVersions(dataset, result.snapshot.lot, live.evidence),
    }
    asCorrupt(() => validateRevisionSources(dataset, snapshot))
    const written = await store.createRevision(snapshot, entries, data.datasetDigest)
    if (written === 'exists') return fail(id, 'STALE_REVISION', 'Reload the latest revision before retrying.')
    return ok(id, {snapshot: visibleSnapshot(snapshot, entries, dataset, live.evidence), diff: result.diff}, dedupe([syntheticWarning(dataset.version), ...live.warnings]))
  }

  async function history(
    context: TrustedContext,
    id: string,
    payload: unknown
  ): Promise<Reply<API['history'][1]>> {
    const parsed = parseInput(apiSchemas.history, payload)
    if (!parsed.success) return fail(id, 'INVALID_INPUT', `Correct the request: ${parsed.fields}.`)
    const input = parsed.data as API['history'][0]
    const {store, config, data, dataset, projectId} = await loaded(context)
    if (!/^INV-[a-f0-9]{16}$/.test(input.investigationId)) {
      return fail(id, 'INVALID_INPUT', 'Reload the investigation and try again.')
    }
    const revisions = await store.readRevisions(input.investigationId)
    if (revisions.length === 0) {
      return fail(id, 'INVALID_INPUT', 'No saved investigation matches this request.')
    }
    for (const record of revisions) assertRevisionUsable(dataset, data, record)
    const selected =
      input.revision === undefined
        ? [...revisions].reverse()
        : revisions.filter((record) => record.revision === input.revision)
    if (selected.length === 0) {
      return fail(id, 'INVALID_INPUT', 'Choose a revision from this investigation.')
    }
    // Canonical verification of every stored revision against the pinned
    // dataset, including physical classification and summaries.
    asCorrupt(() =>
      projectHistory(
        revisions.map((record) => record.snapshot),
        input,
        dataset
      )
    )
    const live = await liveContext(config, projectId)
    return ok(
      id,
      {revisions: selected.map((record) => visibleSnapshot(record.snapshot, record.ranking, dataset, live.evidence))},
      dedupe([syntheticWarning(dataset.version), ...live.warnings, ...selected.flatMap((record) => versionWarnings(record.snapshot, live.evidence))])
    )
  }

  async function requireIssueType(
    config: ConfigRecord,
    project: {id: string; key: string}
  ): Promise<{id: string; name: string; subtask: boolean}> {
    let issueType
    try {
      issueType = await deps.jira.findIssueType(project.key, config.mapping.issueTypeId)
    } catch (error) {
      if (isConsentRequired(error)) throw error
      throw new AppError('SOURCE_UNAVAILABLE', 'Jira issue types could not be read. Try again.')
    }
    if (!issueType) {
      throw new AppError('INVALID_INPUT', 'Choose an issue type available in the selected Jira project.')
    }
    if (issueType.subtask) {
      throw new AppError('INVALID_INPUT', 'Choose a standard issue type. Subtasks are not supported for TraceRivet actions.')
    }
    return issueType
  }

  async function requireCreate(projectId: string): Promise<void> {
    let permission
    try {
      permission = await deps.jira.getPermissions(projectId)
    } catch (error) {
      if (isConsentRequired(error)) throw error
      throw new AppError('SOURCE_UNAVAILABLE', 'Jira permissions could not be verified. Try again.')
    }
    if (!permission.create) {
      throw new AppError('FORBIDDEN', 'You need Create issues permission in the selected Jira project.')
    }
  }

  async function savedHead(store: PlatformStore, investigation: string): Promise<StoredRevision> {
    if (!/^INV-[a-f0-9]{16}$/.test(investigation)) {
      throw new AppError('INVALID_INPUT', 'Reload the investigation and try again.')
    }
    const revisions = await store.readRevisions(investigation)
    const head = revisions[revisions.length - 1]
    if (!head) throw new AppError('INVALID_INPUT', 'Open the investigation before creating an action.')
    return head
  }

  async function previewAction(
    context: TrustedContext,
    id: string,
    payload: unknown
  ): Promise<Reply<API['previewAction'][1]>> {
    const parsed = parseInput(apiSchemas.previewAction, payload)
    if (!parsed.success) return fail(id, 'INVALID_INPUT', `Correct the request: ${parsed.fields}.`)
    const input = canonicalAction(parsed.data as Action)
    const {store, config, data, dataset, projectId, projectKey} = await loaded(context)
    if (input.projectKey !== projectKey) return fail(id, 'INVALID_INPUT', 'Choose the configured Jira project.')
    if (!/^INV-[a-f0-9]{16}$/.test(input.ref.investigationId)) return fail(id, 'INVALID_INPUT', 'Reload the investigation and try again.')
    const identity = actionIdentity(input, {id: projectId, key: projectKey})
    const reservation = await store.readActionReservation(identity)
    const revisions = await store.readRevisions(input.ref.investigationId)
    const head = revisions[revisions.length - 1]
    if (!head) return fail(id, 'INVALID_INPUT', 'Open the investigation before creating an action.')
    // A reserved historical action can receive a fresh, read-only preview,
    // even after its original token has expired or the issue type was renamed.
    if (!reservation && head.revision !== input.ref.revision) {
      return fail(id, 'STALE_REVISION', 'Reload the latest revision before previewing an action.')
    }
    const selected = revisions.find((record) => record.revision === input.ref.revision)
    if (!selected) return fail(id, 'INVALID_INPUT', 'Reload the investigation before previewing an action.')
    assertRevisionUsable(dataset, data, selected)
    verifyRevisionCanonically(dataset, selected.snapshot)
    if (reservation) assertReservationAction(reservation, input, projectId, projectKey)
    const issueType = reservation
      ? {id: reservation.issueTypeId, name: reservation.issueTypeName}
      : await requireIssueType(config, {id: projectId, key: projectKey})
    if (!reservation) await requireCreate(projectId)

    const plan = planAction({
      dataset,
      snapshot: selected.snapshot,
      ranking: selected.ranking,
      action: input,
      project: {id: projectId, key: projectKey},
      issueType: {id: issueType.id, name: issueType.name},
    })
    if (reservation && (reservation.summary !== plan.summary ||
        reservation.descriptionDigest !== expectedDescriptionDigest(plan.description) ||
        digestOf(reservation.labels) !== digestOf(plan.labels))) {
      throw new AppError('INTERNAL', 'Stored TraceRivet action data is inconsistent. Contact the TraceRivet administrator.')
    }
    const token = newPreviewToken()
    const createdAt = now()
    const createdAtMs = Date.parse(createdAt)
    if (!Number.isFinite(createdAtMs)) {
      throw new AppError('INTERNAL', 'TraceRivet could not read the current time. Try again.')
    }
    const expiresAt = new Date(createdAtMs + 5 * 60_000).toISOString()
    const record: Omit<PreviewRecord, 'integrity'> = {
      schemaVersion: 1,
      kind: 'preview',
      installationId: context.installationId,
      token,
      accountId: context.accountId,
      action: plan.action,
      investigationId: plan.action.ref.investigationId,
      revision: plan.action.ref.revision,
      projectId: plan.projectId,
      projectKey: plan.projectKey,
      issueTypeId: plan.issueTypeId,
      issueTypeName: plan.issueTypeName,
      actionIdentity: plan.actionIdentity,
      correlationId: plan.correlationId,
      summary: plan.summary,
      blocks: plan.blocks,
      description: plan.description,
      bodyText: plan.bodyText,
      labels: plan.labels,
      createdAt,
      expiresAt,
      reconcileOnly: reservation !== null,
    }
    validateActionDocument({
      action: record.action,
      project: {id: record.projectId, key: record.projectKey},
      actionIdentity: record.actionIdentity,
      correlationId: record.correlationId,
      summary: record.summary,
      labels: record.labels,
      blocks: record.blocks,
      description: record.description,
      bodyText: record.bodyText,
    })
    try {
      await store.createPreview(record)
    } catch (error) {
      if (error instanceof StoreError && (error.code === 'UNCERTAIN' || error.code === 'STORAGE')) {
        return fail(id, 'WRITE_UNKNOWN', 'The action preview may not have been saved. Try again.')
      }
      if (error instanceof StoreError && error.code === 'OVERSIZE') {
        return fail(id, 'INTERNAL', 'The action preview exceeds the supported size. Contact the TraceRivet administrator.')
      }
      throw error
    }
    return ok(id, {summary: plan.summary, body: plan.bodyText, previewId: token}, [
      syntheticWarning(dataset.version),
      ...(reservation ? ['This action is already reserved. Confirm to reconcile only; no Jira issue will be created.'] : []),
      'Preview only. No Jira issue was created and no investigation revision was changed.',
    ])
  }

  function assertPreviewMatchesPlan(preview: PreviewRecord, plan: ActionPlan): void {
    // Stored records round-trip through KVS, which does not preserve object key
    // order. Compare canonically (sorted keys), never with raw JSON.stringify.
    if (
      preview.actionIdentity !== plan.actionIdentity ||
      preview.correlationId !== plan.correlationId ||
      preview.summary !== plan.summary ||
      preview.bodyText !== plan.bodyText ||
      canonicalJson(preview.blocks) !== canonicalJson(plan.blocks) ||
      canonicalJson(preview.description) !== canonicalJson(plan.description) ||
      canonicalJson(preview.labels) !== canonicalJson(plan.labels)
    ) {
      throw new AppError('INTERNAL', 'Stored TraceRivet action data is inconsistent. Contact the TraceRivet administrator.')
    }
    validateActionDocument({
      action: preview.action,
      project: {id: preview.projectId, key: preview.projectKey},
      actionIdentity: preview.actionIdentity,
      correlationId: preview.correlationId,
      summary: preview.summary,
      labels: preview.labels,
      blocks: preview.blocks,
      description: preview.description,
      bodyText: preview.bodyText,
    })
  }

  function expectedDescriptionDigest(description: unknown): string {
    const projected = adfToText(description)
    if (!projected.complete || !projected.text) throw new AppError('INTERNAL', 'TraceRivet could not verify the action description.')
    return digestOf(projected.text)
  }

  function assertReservationAction(reservation: ActionReservation, input: Action, projectId: string, projectKey: string): void {
    if (!sameAction(reservation.action, input) ||
        reservation.projectId !== projectId || reservation.projectKey !== projectKey ||
        reservation.actionIdentity !== actionIdentity(input, {id: projectId, key: projectKey}) ||
        reservation.correlationId !== correlationId(reservation.actionIdentity)) {
      throw new AppError('INTERNAL', 'Stored TraceRivet action data is inconsistent. Contact the TraceRivet administrator.')
    }
  }

  function issueMatches(issue: JiraIssue, expected: ActionReservation, issueId: string, issueKey: string): boolean {
    return (
      issue.id === issueId && issue.key === issueKey &&
      issue.projectId === expected.projectId &&
      issue.projectKey === expected.projectKey &&
      issue.issueTypeId === expected.issueTypeId &&
      issue.summary === expected.summary &&
      expected.labels.every((label) => issue.labels.includes(label)) &&
      issue.descriptionComplete && digestOf(issue.description) === expected.descriptionDigest
    )
  }

  async function searchCorrelation(
    projectKey: string,
    correlation: string
  ): Promise<{issues: JiraSearchIssue[]; complete: boolean}> {
    const issues: JiraSearchIssue[] = []
    let nextPageToken: string | undefined
    for (let page = 0; page < 5; page++) {
      const result = await deps.jira.searchIssues({
        jql: correlationJql(projectKey, correlation),
        fields: ['project', 'issuetype', 'labels', 'summary'],
        maxResults: 50,
        ...(nextPageToken ? {nextPageToken} : {}),
      })
      issues.push(...result.issues)
      if (issues.length > 200) return {issues, complete: false}
      if (result.isLast && !result.nextPageToken) return {issues, complete: true}
      if (!result.nextPageToken || result.isLast) return {issues, complete: false}
      nextPageToken = result.nextPageToken
    }
    return {issues, complete: false}
  }

  async function verifiedResult(
    context: TrustedContext,
    id: string,
    expected: ActionReservation,
    issueId: string,
    issueKey: string,
    status: 'created' | 'existing' = 'existing'
  ): Promise<Reply<API['createAction'][1]>> {
    let issue: JiraIssue
    try {
      issue = await deps.jira.getIssue(issueKey)
    } catch (error) {
      if (isConsentRequired(error)) throw error
      return ok(id, {status: 'unknown', correlationId: expected.correlationId}, [
        'The recorded Jira issue can no longer be read by this user. No issue key or link is disclosed.',
      ])
    }
    if (!issueMatches(issue, expected, issueId, issueKey)) {
      return ok(id, {status: 'unknown', correlationId: expected.correlationId}, [
        'The recorded Jira issue does not match the expected action fields. Manual review is required.',
      ])
    }
    return ok(id, {status, issueKey: issue.key, url: issueUrl(context.siteUrl, issue.key)})
  }

  async function reconcileAction(
    context: TrustedContext,
    id: string,
    store: PlatformStore,
    reservation: ActionReservation
  ): Promise<Reply<API['createAction'][1]>> {
    const stored = await store.readActionResult(reservation.actionIdentity)
    if (stored) {
      if (stored.correlationId !== reservation.correlationId || stored.projectId !== reservation.projectId ||
          stored.projectKey !== reservation.projectKey || stored.issueTypeId !== reservation.issueTypeId ||
          stored.summary !== reservation.summary || digestOf(stored.labels) !== digestOf(reservation.labels)) {
        throw new AppError('INTERNAL', 'Stored TraceRivet action data is inconsistent. Contact the TraceRivet administrator.')
      }
      return verifiedResult(context, id, reservation, stored.issueId, stored.issueKey)
    }

    let page
    try {
      page = await searchCorrelation(reservation.projectKey, reservation.correlationId)
    } catch (error) {
      if (isConsentRequired(error)) throw error
      if (error instanceof JiraError && error.kind === 'forbidden') {
        return fail(id, 'FORBIDDEN', 'You do not have access to search the configured Jira project.')
      }
      return ok(id, {status: 'unknown', correlationId: reservation.correlationId}, [
        'Jira search could not be completed. No issue was created by this request; manual reconciliation is required.',
      ])
    }
    if (!page.complete) {
      return ok(id, {status: 'unknown', correlationId: reservation.correlationId}, [
        'Jira search could not establish uniqueness. Manual reconciliation is required.',
      ])
    }
    const keys = [...new Set(page.issues.map((issue) => issue.key))]
    const ids = [...new Set(page.issues.map((issue) => issue.id))]
    if (keys.length === 0) {
      return ok(id, {status: 'pending', correlationId: reservation.correlationId}, [
        'No matching Jira issue is visible yet. Jira search may lag behind a successful creation; this action will never be posted again automatically.',
      ])
    }
    if (keys.length !== 1 || ids.length !== 1) {
      return ok(id, {status: 'unknown', correlationId: reservation.correlationId}, [
        'More than one Jira issue matches this action. Manual reconciliation is required.',
      ])
    }

    let issue: JiraIssue
    try {
      issue = await deps.jira.getIssue(keys[0])
    } catch (error) {
      if (isConsentRequired(error)) throw error
      return ok(id, {status: 'unknown', correlationId: reservation.correlationId}, [
        'The matching Jira issue cannot be read or no longer exists. No issue key or link is disclosed.',
      ])
    }
    if (!issueMatches(issue, reservation, ids[0], keys[0])) {
      return ok(id, {status: 'unknown', correlationId: reservation.correlationId}, [
        'The matching Jira issue has inconsistent identity, project, type, labels, summary or description. Manual review is required.',
      ])
    }

    const result = {
      schemaVersion: 1 as const,
      kind: 'result' as const,
      installationId: context.installationId,
      actionIdentity: reservation.actionIdentity,
      correlationId: reservation.correlationId,
      issueId: issue.id,
      issueKey: issue.key,
      issueTypeId: reservation.issueTypeId,
      projectId: reservation.projectId,
      projectKey: reservation.projectKey,
      summary: reservation.summary,
      labels: reservation.labels,
      status: 'verified' as const,
      at: now(),
    }
    try {
      const saved = await store.createActionResult(result)
      if (saved.state === 'exists' && (saved.record.issueKey !== issue.key || saved.record.issueId !== issue.id)) {
        return ok(id, {status: 'unknown', correlationId: reservation.correlationId}, [
          'TraceRivet found conflicting Jira results. Manual reconciliation is required.',
        ])
      }
    } catch (error) {
      if (error instanceof StoreError && (error.code === 'STORAGE' || error.code === 'UNCERTAIN')) {
        return ok(id, {status: 'unknown', correlationId: reservation.correlationId}, [
          'The Jira issue was verified but its result could not be recorded. Confirm again to reconcile.',
        ])
      }
      throw error
    }
    return ok(id, {status: 'existing', issueKey: issue.key, url: issueUrl(context.siteUrl, issue.key)})
  }

  async function createAction(
    context: TrustedContext,
    id: string,
    payload: unknown
  ): Promise<Reply<API['createAction'][1]>> {
    const parsed = parseInput(apiSchemas.createAction, payload)
    if (!parsed.success) return fail(id, 'INVALID_INPUT', `Correct the request: ${parsed.fields}.`)
    const raw = parsed.data as API['createAction'][0]
    const input = canonicalAction(raw)
    const {store, config, data, dataset, projectId, projectKey} = await loaded(context)

    const preview = await store.readPreview(raw.previewId)
    if (!preview) return fail(id, 'INVALID_INPUT', 'Generate a new action preview.')
    if (preview.accountId !== context.accountId) {
      return fail(id, 'FORBIDDEN', 'This action preview belongs to another user.')
    }
    const at = Date.parse(now())
    if (!Number.isFinite(at)) throw new AppError('INTERNAL', 'TraceRivet could not read the current time. Try again.')
    if (at >= Date.parse(preview.expiresAt)) {
      return fail(id, 'INVALID_INPUT', 'This action preview expired. Generate a new preview.')
    }
    if (!sameAction(input, preview.action)) {
      return fail(id, 'INVALID_INPUT', 'The submitted action does not match its preview.')
    }
    if (preview.projectId !== projectId || preview.projectKey !== projectKey) {
      return fail(id, 'INVALID_INPUT', 'The Jira project changed since the preview. Generate a new preview.')
    }

    const identity = actionIdentity(input, {id: projectId, key: projectKey})
    const prior = await store.readActionReservation(identity)
    if (prior) {
      assertReservationAction(prior, input, projectId, projectKey)
      return reconcileAction(context, id, store, prior)
    }
    if (await store.readActionResult(identity)) return fail(id, 'INTERNAL', 'The reserved action is missing. Contact the TraceRivet administrator; no issue was created.')
    if (preview.reconcileOnly) return fail(id, 'INTERNAL', 'The reserved action is missing. Contact the TraceRivet administrator; no issue was created.')
    const head = await savedHead(store, preview.investigationId)
    assertRevisionUsable(dataset, data, head)
    if (head.revision !== preview.revision) {
      return fail(id, 'STALE_REVISION', 'Reload the latest revision before confirming the action.')
    }
    verifyRevisionCanonically(dataset, head.snapshot)
    const issueType = await requireIssueType(config, {id: projectId, key: projectKey})
    if (issueType.id !== preview.issueTypeId || issueType.name !== preview.issueTypeName) {
      return fail(id, 'INVALID_INPUT', 'The issue type changed since the preview. Generate a new preview.')
    }
    await requireCreate(projectId)

    const plan = planAction({
      dataset,
      snapshot: head.snapshot,
      ranking: head.ranking,
      action: input,
      project: {id: projectId, key: projectKey},
      issueType: {id: issueType.id, name: issueType.name},
    })
    assertPreviewMatchesPlan(preview, plan)

    // Avoid burning a permanent reservation on a failed preliminary recheck.
    // Repeat these checks after claiming, immediately before the external call.
    const recheckBeforeWrite = async (): Promise<void> => {
      const project = await requireProject(config)
      if (project.id !== preview.projectId || project.key !== preview.projectKey) {
        throw new AppError('INVALID_INPUT', 'The Jira project changed. No new issue was created.')
      }
      const type = await requireIssueType(config, project)
      if (type.id !== preview.issueTypeId || type.name !== preview.issueTypeName) {
        throw new AppError('INVALID_INPUT', 'The Jira issue type changed. Generate a new preview.')
      }
      await requireCreate(project.id)
      const current = await savedHead(store, preview.investigationId)
      assertRevisionUsable(dataset, data, current)
      if (current.revision !== preview.revision || current.integrity !== head.integrity) {
        throw new AppError('STALE_REVISION', 'Reload the latest revision before confirming the action.')
      }
      const time = Date.parse(now())
      if (!Number.isFinite(time) || time >= Date.parse(preview.expiresAt)) {
        throw new AppError('INVALID_INPUT', 'This action preview expired. Generate a new preview.')
      }
    }
    await recheckBeforeWrite()

    const claimId = newClaimId()
    const reservation = {
      schemaVersion: 1 as const,
      kind: 'action' as const,
      installationId: context.installationId,
      actionIdentity: plan.actionIdentity,
      correlationId: plan.correlationId,
      action: plan.action,
      investigationId: plan.action.ref.investigationId,
      revision: plan.action.ref.revision,
      projectId: plan.projectId,
      projectKey: plan.projectKey,
      issueTypeId: plan.issueTypeId,
      issueTypeName: plan.issueTypeName,
      summary: plan.summary,
      descriptionDigest: expectedDescriptionDigest(plan.description),
      labels: plan.labels,
      claimId,
      accountId: context.accountId,
      at: now(),
    }
    let reserved
    try {
      reserved = await store.reserveAction(reservation)
    } catch (error) {
      if (error instanceof StoreError && (error.code === 'UNCERTAIN' || error.code === 'STORAGE')) {
        return fail(
          id,
          'WRITE_UNKNOWN',
          'The action reservation outcome is unknown. Confirm again to reconcile; Jira is never posted twice.'
        )
      }
      if (error instanceof StoreError && error.code === 'OVERSIZE') {
        return fail(id, 'INTERNAL', 'The action record exceeds the supported size. Contact the TraceRivet administrator.')
      }
      throw error
    }
    if (reserved.state !== 'created' || reserved.record.claimId !== claimId) {
      assertReservationAction(reserved.record, input, projectId, projectKey)
      return reconcileAction(context, id, store, reserved.record)
    }

    try {
      await recheckBeforeWrite()
    } catch (error) {
      if (isConsentRequired(error)) throw error
      // A failed recheck after the durable claim must never permit a later
      // automatic POST. Preserve the claim and be explicit about no write.
      return ok(id, {status: 'unknown', correlationId: plan.correlationId}, [
        'Final checks failed after reserving the action. No Jira POST was attempted. Manual review is required; this action will never be posted automatically.',
      ])
    }

    let created
    try {
      created = await deps.jira.createIssue({
        projectId: plan.projectId,
        projectKey: plan.projectKey,
        issueTypeId: plan.issueTypeId,
        summary: plan.summary,
        description: plan.description,
        labels: plan.labels,
      })
    } catch (error) {
      if (isConsentRequired(error)) throw error
      if (error instanceof JiraWriteError) {
        if (error.kind === 'forbidden') {
          return fail(id, 'FORBIDDEN', 'You no longer have permission to create issues in the selected project.')
        }
        if (error.kind === 'invalid') {
          return fail(id, 'INVALID_INPUT', 'Jira rejected the action fields. Contact the TraceRivet administrator.')
        }
        if (error.kind === 'rate_limited') {
          return fail(id, 'SOURCE_UNAVAILABLE', 'Jira is rate limited. The action stays reserved; reconcile before retrying.')
        }
      }
      return ok(id, {status: 'unknown', correlationId: plan.correlationId}, [
        'TraceRivet could not confirm whether Jira created the issue. Confirm the same action again to reconcile; it will not be posted twice.',
      ])
    }

    const result = {
      schemaVersion: 1 as const,
      kind: 'result' as const,
      installationId: context.installationId,
      actionIdentity: plan.actionIdentity,
      correlationId: plan.correlationId,
      issueId: created.id,
      issueKey: created.key,
      issueTypeId: plan.issueTypeId,
      projectId: plan.projectId,
      projectKey: plan.projectKey,
      summary: plan.summary,
      labels: plan.labels,
      status: 'created' as const,
      at: now(),
    }
    try {
      const saved = await store.createActionResult(result)
      if (saved.state === 'exists' && (saved.record.issueKey !== created.key || saved.record.issueId !== created.id)) {
        return ok(id, {status: 'unknown', correlationId: plan.correlationId}, [
          'TraceRivet found conflicting Jira results. Manual reconciliation is required.',
        ])
      }
    } catch (error) {
      if (error instanceof StoreError && (error.code === 'STORAGE' || error.code === 'UNCERTAIN')) {
        return ok(id, {status: 'unknown', correlationId: plan.correlationId}, [
          'Jira accepted the issue but TraceRivet could not record the result. Confirm the same action again to reconcile; it will not be posted twice.',
        ])
      }
      throw error
    }
    return verifiedResult(context, id, reserved.record, created.id, created.key, 'created')
  }

  const handlers: Record<string, ResolverHandler> = {
    status: (request) => guarded(request, (context, id) => status(context, id, request.payload)),
    setupDemo: (request) => guarded(request, (context, id) => setupDemo(context, id, request.payload)),
    investigate: (request) => guarded(request, (context, id) => investigate(context, id, request.payload)),
    explain: (request) => guarded(request, (context, id) => explain(context, id, request.payload)),
    simulate: (request) => guarded(request, (context, id) => simulate(context, id, request.payload)),
    commitEvidence: (request) => guarded(request, (context, id) => commitEvidence(context, id, request.payload)),
    history: (request) => guarded(request, (context, id) => history(context, id, request.payload)),
    previewAction: (request) => guarded(request, (context, id) => previewAction(context, id, request.payload)),
    createAction: (request) => guarded(request, (context, id) => createAction(context, id, request.payload)),
  }
  return handlers
}

function relevantLotIds(dataset: Dataset, snapshot: RevisionSnapshot, batchId: string): Set<string> {
  const lots = new Set<string>([snapshot.lot.lotId])
  const assemblies = new Set(
    dataset.register.filter((row) => row.batchId === batchId).map((row) => row.assemblyId)
  )
  const overlay = new Set(snapshot.overlay)
  for (const row of [...dataset.records, ...dataset.candidates.filter((item) => overlay.has(item.id))]) {
    if (assemblies.has(row.assemblyId)) lots.add(row.lotId.trim())
  }
  for (const gap of snapshot.gaps) {
    if (gap.batchId !== batchId) continue
    for (const option of gap.options) {
      const candidate = dataset.candidates.find((item) => item.id === option)
      if (candidate) lots.add(candidate.lotId.trim())
    }
  }
  return lots
}

// Physical versions remain mandatory. Contextual source versions are only
// recorded when an authorized live read actually observed that source.
function revisionSourceVersions(
  dataset: Dataset,
  lot: Lot,
  live: LiveEvidence | null
): Record<string, string> {
  const allowed = investigationSourceVersions(dataset, lot)
  const physical = new Set(dataset.sources.filter((source) => source.kind === 'physical').map((source) => source.id))
  const versions = Object.fromEntries(Object.entries(allowed).filter(([id]) => physical.has(id)))
  for (const source of live?.sources ?? []) {
    if (source.kind !== 'physical' && Object.hasOwn(allowed, source.id)) versions[source.id] = source.version
  }
  return Object.fromEntries(Object.entries(versions).sort(([left], [right]) => left.localeCompare(right)))
}

// Redact saved contextual metadata at every wire projection. The immutable
// record is not changed, even when current visibility is lost.
function visibleSnapshot(
  snapshot: RevisionSnapshot,
  ranking: readonly RevisionRankingEntry[],
  dataset: Dataset,
  live: LiveEvidence | null
): Snapshot {
  const wire = projectStored(snapshot, ranking)
  // Keep the audit identity in the immutable record. Clients only need presence.
  if (wire.reviewerId !== null) wire.reviewerId = 'reviewer'
  const visible = new Set([
    ...dataset.sources.filter((source) => source.kind === 'physical').map((source) => source.id),
    ...(live?.sources ?? []).map((source) => source.id),
  ])
  wire.sourceVersions = Object.fromEntries(Object.entries(wire.sourceVersions).filter(([id]) => visible.has(id)))
  return wire
}

function versionWarnings(snapshot: RevisionSnapshot, live: LiveEvidence | null): string[] {
  const warnings: string[] = []
  for (const source of live?.sources ?? []) {
    const recorded = snapshot.sourceVersions[source.id]
    if (recorded === undefined) {
      warnings.push(`Contextual source ${source.id} has no recorded live version for revision ${snapshot.revision}; showing current context only.`)
    } else if (recorded !== source.version) {
      warnings.push(`Contextual source ${source.id} is at version ${source.version}; revision ${snapshot.revision} recorded version ${recorded}. The saved revision is unchanged.`)
    }
  }
  return warnings
}

// Full canonical classification check for saved heads, matching the history,
// explain and simulate paths.
function verifyRevisionCanonically(dataset: Dataset, snapshot: RevisionSnapshot): void {
  asCorrupt(() =>
    projectHistory([snapshot], {investigationId: snapshot.investigationId, revision: snapshot.revision}, dataset)
  )
}

function rankingEntries(ranking: Ranking): RevisionRankingEntry[] {
  return projectRanking(ranking).map(({gapId, impact, shipped}) => ({gapId, impact, shipped}))
}

function projectStored(snapshot: RevisionSnapshot, ranking: readonly RevisionRankingEntry[]): Snapshot {
  return projectRevisionSnapshot(snapshot, gapsWithRanking(snapshot, ranking))
}

function asCorrupt<T>(run: () => T): T {
  try {
    return run()
  } catch (error) {
    if (error instanceof StaleRevisionError) throw error
    if (error instanceof EngineError) {
      throw new AppError('INTERNAL', 'Stored TraceRivet investigation data is inconsistent. Contact the TraceRivet administrator.')
    }
    throw error
  }
}

function engineFailure(error: unknown, id: string): Reply<never> {
  if (error instanceof EngineError) {
    switch (error.code) {
      case 'UNKNOWN_LOT':
        return fail(id, 'UNKNOWN_LOT', 'Check the supplier, part and lot, then try again.')
      case 'AMBIGUOUS':
        return fail(id, 'AMBIGUOUS', 'Use the exact supplier, part and lot identifier.')
      case 'INCOMPLETE_SCOPE':
        return fail(id, 'INCOMPLETE_SCOPE', 'TraceRivet could not establish a complete population. Contact the TraceRivet administrator.')
      default:
        return fail(id, 'INVALID_INPUT', 'Correct the request and try again.')
    }
  }
  throw error
}

function platformFailure(error: unknown, id: string): Reply<never> {
  if (error instanceof AppError) return failureFor(error, id)
  if (error instanceof EngineError) return engineFailure(error, id)
  if (error instanceof StaleRevisionError) {
    return fail(id, 'STALE_REVISION', 'Reload the latest revision before retrying.')
  }
  if (error instanceof StoreError) {
    switch (error.code) {
      case 'CONFLICT':
        return fail(id, 'STALE_REVISION', 'Reload the latest revision before retrying.')
      case 'UNCERTAIN':
        return fail(id, 'WRITE_UNKNOWN', 'Reload the investigation and check whether the revision was saved before retrying.')
      case 'OVERSIZE':
        return fail(id, 'INTERNAL', 'The saved investigation exceeds the supported size. Contact the TraceRivet administrator.')
      case 'INTEGRITY':
        return fail(id, 'INTERNAL', 'Stored TraceRivet data is inconsistent. Contact the TraceRivet administrator.')
      case 'STORAGE':
        return fail(id, 'INTERNAL', 'TraceRivet storage is temporarily unavailable. Try again.')
    }
  }
  if (error instanceof JiraWriteError) {
    if (error.kind === 'forbidden') {
      return fail(id, 'FORBIDDEN', 'You do not have permission to create issues in the selected project.')
    }
    if (error.kind === 'invalid') return fail(id, 'INVALID_INPUT', 'Jira rejected the action fields.')
    if (error.kind === 'rate_limited') {
      return fail(id, 'SOURCE_UNAVAILABLE', 'Jira is rate limited. Try again shortly.')
    }
    return fail(id, 'WRITE_UNKNOWN', 'Check Jira for the created issue before retrying; TraceRivet never retries a create automatically.')
  }
  if (error instanceof JiraError) {
    return error.kind === 'forbidden'
      ? fail(id, 'FORBIDDEN', 'You do not have access to the configured Jira project.')
      : fail(id, 'SOURCE_UNAVAILABLE', 'Jira is temporarily unavailable. Try again.')
  }
  if (error instanceof ConfluenceError) {
    return error.kind === 'forbidden'
      ? fail(id, 'FORBIDDEN', 'You do not have access to a configured Confluence source.')
      : fail(id, 'SOURCE_UNAVAILABLE', 'Confluence is temporarily unavailable. Try again.')
  }
  return fail(id, 'INTERNAL', 'Try again. If the problem persists, contact the TraceRivet administrator.')
}

function syntheticWarning(datasetVersion: string): string {
  return `Physical manufacturing evidence is synthetic fixture dataset ${datasetVersion}. Jira and Confluence documents are contextual and never establish installation.`
}

function dedupe(values: string[]): string[] {
  return [...new Set(values)]
}

function jiraWarning(error: unknown): string {
  if (error instanceof JiraError) {
    if (error.kind === 'forbidden') return 'Jira access is not available for the configured project.'
    if (error.kind === 'not_found' || error.kind === 'invalid') return 'Configured Jira records are unavailable.'
    if (error.kind === 'rate_limited') return 'Jira is rate limited. Try again shortly.'
  }
  return 'Jira is temporarily unavailable.'
}

function setupJiraFailure(error: unknown, id: string): Reply<never> {
  if (error instanceof JiraError) {
    if (error.kind === 'forbidden') {
      return fail(id, 'FORBIDDEN', 'You do not have access to the selected Jira project.')
    }
    if (error.kind === 'not_found' || error.kind === 'invalid') {
      return fail(id, 'INVALID_INPUT', 'Check the Jira project key.')
    }
    if (error.kind === 'rate_limited') return fail(id, 'SOURCE_UNAVAILABLE', 'Jira is rate limited. Try again shortly.')
  }
  return fail(id, 'SOURCE_UNAVAILABLE', 'Jira is temporarily unavailable. Try again.')
}

function setupEvidenceFailure(issue: EvidenceIssue, id: string, subject: 'defect' | 'page'): Reply<never> {
  const product = subject === 'defect' ? 'Jira' : 'Confluence'
  switch (issue.reason) {
    case 'forbidden':
      return fail(
        id,
        'FORBIDDEN',
        subject === 'defect'
          ? 'You do not have access to the configured Jira issue.'
          : 'Choose a Confluence page you can view, or omit it.'
      )
    case 'rate_limited':
      return fail(id, 'SOURCE_UNAVAILABLE', `${product} is rate limited. Try again shortly.`)
    case 'unavailable':
      return fail(id, 'SOURCE_UNAVAILABLE', `${product} is temporarily unavailable. Try again.`)
    case 'not_found':
      return fail(id, 'INVALID_INPUT', subject === 'defect' ? 'Check the Jira issue key.' : 'Check the Confluence page ID.')
    case 'identity':
      return fail(
        id,
        'INVALID_INPUT',
        subject === 'defect'
          ? 'The Jira issue does not belong to the selected project.'
          : 'Choose a Confluence page that references the investigated part.'
      )
    case 'dataset':
      return fail(id, 'INVALID_INPUT', 'Choose records for the configured dataset version.')
    case 'ambiguous':
      return fail(id, 'INVALID_INPUT', 'Configured records must have distinct TraceRivet record IDs.')
    default:
      return fail(id, 'INVALID_INPUT', 'The configured record does not contain valid TraceRivet evidence fields.')
  }
}

function setupStoreFailure(error: unknown, id: string): Reply<never> {
  if (error instanceof StoreError && error.code === 'CONFLICT') {
    return fail(id, 'INVALID_INPUT', 'This installation is already configured with different settings. Use the existing configuration.')
  }
  if (error instanceof AppError) return failureFor(error, id)
  return fail(id, 'INTERNAL', 'TraceRivet could not complete setup. Try again or contact the administrator.')
}
