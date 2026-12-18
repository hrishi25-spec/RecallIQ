import type {API, Reply, Status} from '../shared/contracts'
import {isReviewer, readTrustedContext, requireReviewer, type TrustedContext} from './auth'
import type {ConfluenceAdapter} from './confluence'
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
import {apiSchemas, configInput, parseInput, summarizeInput} from './schemas'
import {PlatformStore, StoreError} from './store'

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
}

const NOT_READY = [
  'investigate',
  'explain',
  'simulate',
  'previewAction',
  'createAction',
  'commitEvidence',
  'history',
] as const satisfies readonly Exclude<keyof API, 'status' | 'setupDemo'>[]

export function createResolvers(deps: ResolverDeps): Record<string, ResolverHandler> {
  const requestId = deps.newRequestId ?? newRequestId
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
      return failureFor(error, id)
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

  function notReady(name: (typeof NOT_READY)[number], id: string, payload: unknown): Reply<never> {
    const parsed = parseInput(apiSchemas[name], payload)
    if (!parsed.success) return fail(id, 'INVALID_INPUT', `Correct the request: ${parsed.fields}.`)
    return fail(id, 'NOT_READY', 'Complete RecallIQ setup. This feature is not enabled in this build.')
  }

  const handlers: Record<string, ResolverHandler> = {
    status: (request) => guarded(request, (context, id) => status(context, id, request.payload)),
    setupDemo: (request) => guarded(request, (context, id) => setupDemo(context, id, request.payload)),
  }
  for (const name of NOT_READY) {
    handlers[name] = (request) => guarded(request, (_context, id) => Promise.resolve(notReady(name, id, request.payload)))
  }
  return handlers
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
