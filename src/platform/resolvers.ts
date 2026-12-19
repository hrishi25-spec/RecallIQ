import type {API, Config, Dataset, Diff, Edge, Gap, Lot, Reply, Snapshot, Source, Status} from '../shared/contracts'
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
import {isReviewer, readTrustedContext, requireReviewer, type TrustedContext} from './auth'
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
import {JiraError, type JiraAdapter} from './jira'
import {AppError, fail, failureFor, newRequestId, ok} from './reply'
import {apiSchemas, configInput, parseInput, summarizeInput, type ConfigRecord, type DataRecord} from './schemas'
import {
  gapsWithRanking,
  investigationId,
  MAX_REVISIONS,
  PlatformStore,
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
  installationId: () => string | undefined
  newRequestId?: () => string
  now?: () => string
}

const NOT_READY = ['previewAction', 'createAction'] as const satisfies readonly Exclude<
  keyof API,
  'status' | 'setupDemo' | 'investigate' | 'explain' | 'simulate' | 'commitEvidence' | 'history'
>[]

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
    if (!context) return fail(id, 'FORBIDDEN', 'Open RecallIQ from Jira and sign in with an Atlassian account.')
    try {
      return await run(context, id)
    } catch (error) {
      if (isConsentRequired(error)) throw error
      return platformFailure(error, id)
    }
  }

  async function status(context: TrustedContext, id: string, payload: unknown): Promise<Reply<Status>> {
    const parsed = parseInput(apiSchemas.status, payload)
    if (!parsed.success) return fail(id, 'INVALID_INPUT', `Correct the request: ${parsed.fields}.`)

    const reviewer = isReviewer(context, deps.reviewers)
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
      warnings.push('Stored RecallIQ configuration is unavailable. Contact the RecallIQ administrator.')
    }

    const datasetVersion = data?.datasetVersion ?? config?.mapping.datasetVersion ?? 'v1'
    const ready = stored && config !== null && data !== null && config.mapping.datasetVersion === data.datasetVersion
    let jira: Status['jira'] = 'unavailable'
    let confluence: Status['confluence'] = 'unavailable'
    let canCreate = false

    if (stored && config && !data) {
      warnings.push('Stored demo data is missing or inconsistent. Contact the RecallIQ administrator; published configuration is not replaced automatically.')
    }
    if (stored && !config && data) warnings.push('Setup is incomplete. Run setup again.')
    if (stored && config && data && config.mapping.datasetVersion !== data.datasetVersion) {
      warnings.push('Stored configuration is inconsistent. Contact the RecallIQ administrator; it is not replaced automatically.')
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

    return ok(id, {ready, reviewer, canCreate, jira, confluence, datasetVersion}, dedupe(warnings))
  }

  async function setupDemo(context: TrustedContext, id: string, payload: unknown): Promise<Reply<Status>> {
    requireReviewer(context, deps.reviewers)
    const parsed = configInput.safeParse(payload)
    if (!parsed.success) return fail(id, 'INVALID_INPUT', `Correct the request: ${summarizeInput(parsed.error)}.`)
    const mapping = parsed.data
    if (mapping.datasetVersion !== DEMO_SEED.datasetVersion) {
      return fail(id, 'INVALID_INPUT', 'Choose the dataset version provided by this RecallIQ build.')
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
      try {
        await store.initialize(mapping, DEMO_SEED)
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
      return fail(id, 'INVALID_INPUT', 'Choose a standard issue type. Subtasks are not supported for RecallIQ actions.')
    }

    // Metadata alone is not ingestion: the configured bodies must parse into
    // valid RecallIQ evidence for this part, project and dataset version.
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
      result = await store.initialize(mapping, DEMO_SEED)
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
  }> {
    const store = deps.store(context.installationId)
    const config = await store.readConfig()
    if (!config) throw new AppError('NOT_READY', 'Complete RecallIQ setup first.')
    const project = await requireProject(config)
    const data = await store.readData()
    if (!data) {
      throw new AppError('INTERNAL', 'Stored RecallIQ data is missing. Contact the RecallIQ administrator.')
    }
    if (config.mapping.datasetVersion !== data.datasetVersion) {
      throw new AppError('INTERNAL', 'Stored RecallIQ configuration is inconsistent. Contact the RecallIQ administrator.')
    }
    return {store, config, data, dataset: hydrateDataset(data), projectId: project.id}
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
      throw new AppError('INTERNAL', 'Stored RecallIQ investigation data is inconsistent. Contact the RecallIQ administrator.')
    }
    try {
      validateRevisionSnapshot(stored.snapshot)
      validateRevisionSources(dataset, stored.snapshot)
    } catch (error) {
      if (error instanceof EngineError) {
        throw new AppError('INTERNAL', 'Stored RecallIQ investigation data is inconsistent. Contact the RecallIQ administrator.')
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
    requireReviewer(context, deps.reviewers)
    const parsed = parseInput(apiSchemas.commitEvidence, payload)
    if (!parsed.success) return fail(id, 'INVALID_INPUT', `Correct the request: ${parsed.fields}.`)
    const input = parsed.data as API['commitEvidence'][0]
    const {store, config, data, dataset, projectId} = await loaded(context)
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
        'This investigation reached the supported revision limit. Contact the RecallIQ administrator.'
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

  function notReady(name: (typeof NOT_READY)[number], id: string, payload: unknown): Reply<never> {
    const parsed = parseInput(apiSchemas[name], payload)
    if (!parsed.success) return fail(id, 'INVALID_INPUT', `Correct the request: ${parsed.fields}.`)
    return fail(id, 'NOT_READY', 'Complete RecallIQ setup. This feature is not enabled in this build.')
  }

  const handlers: Record<string, ResolverHandler> = {
    status: (request) => guarded(request, (context, id) => status(context, id, request.payload)),
    setupDemo: (request) => guarded(request, (context, id) => setupDemo(context, id, request.payload)),
    investigate: (request) => guarded(request, (context, id) => investigate(context, id, request.payload)),
    explain: (request) => guarded(request, (context, id) => explain(context, id, request.payload)),
    simulate: (request) => guarded(request, (context, id) => simulate(context, id, request.payload)),
    commitEvidence: (request) => guarded(request, (context, id) => commitEvidence(context, id, request.payload)),
    history: (request) => guarded(request, (context, id) => history(context, id, request.payload)),
  }
  for (const name of NOT_READY) {
    handlers[name] = (request) => guarded(request, (_context, id) => Promise.resolve(notReady(name, id, request.payload)))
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
      throw new AppError('INTERNAL', 'Stored RecallIQ investigation data is inconsistent. Contact the RecallIQ administrator.')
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
        return fail(id, 'INCOMPLETE_SCOPE', 'RecallIQ could not establish a complete population. Contact the RecallIQ administrator.')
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
        return fail(id, 'INTERNAL', 'The saved investigation exceeds the supported size. Contact the RecallIQ administrator.')
      case 'INTEGRITY':
        return fail(id, 'INTERNAL', 'Stored RecallIQ data is inconsistent. Contact the RecallIQ administrator.')
      case 'STORAGE':
        return fail(id, 'INTERNAL', 'RecallIQ storage is temporarily unavailable. Try again.')
    }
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
  return fail(id, 'INTERNAL', 'Try again. If the problem persists, contact the RecallIQ administrator.')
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
      return fail(id, 'INVALID_INPUT', 'Configured records must have distinct RecallIQ record IDs.')
    default:
      return fail(id, 'INVALID_INPUT', 'The configured record does not contain valid RecallIQ evidence fields.')
  }
}

function setupStoreFailure(error: unknown, id: string): Reply<never> {
  if (error instanceof StoreError && error.code === 'CONFLICT') {
    return fail(id, 'INVALID_INPUT', 'This installation is already configured with different settings. Use the existing configuration.')
  }
  if (error instanceof AppError) return failureFor(error, id)
  return fail(id, 'INTERNAL', 'RecallIQ could not complete setup. Try again or contact the administrator.')
}
