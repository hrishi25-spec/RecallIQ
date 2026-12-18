import type {API, Reply, Status} from '../shared/contracts'
import {isReviewer, readTrustedContext, requireReviewer, type TrustedContext} from './auth'
import {ConfluenceError, type ConfluenceAdapter} from './confluence'
import {DEMO_SEED} from './demo'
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
      try {
        const project = await deps.jira.getProject(config.mapping.projectKey)
        const permission = await deps.jira.getPermissions(project.id)
        canCreate = permission.create
        jira = 'live'
      } catch (error) {
        if (isConsentRequired(error)) throw error
        warnings.push(jiraWarning(error))
      }
      if (jira === 'live') {
        try {
          await deps.jira.getIssue(config.mapping.defectKey)
        } catch (error) {
          if (isConsentRequired(error)) throw error
          jira = 'unavailable'
          canCreate = false
          warnings.push(jiraWarning(error))
        }
      }

      const pages = Object.values(config.mapping.pageRefs).filter((value): value is string => typeof value === 'string')
      if (pages.length > 0) {
        let accessible = 0
        for (const page of pages) {
          try {
            await deps.confluence.getPageMeta(page)
            accessible++
          } catch (error) {
            if (isConsentRequired(error)) throw error
            // A page may have become restricted; never echo its title or id.
          }
        }
        confluence = accessible === pages.length ? 'live' : accessible > 0 ? 'partial' : 'unavailable'
        if (accessible < pages.length) warnings.push('One or more configured Confluence pages are not accessible.')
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

    let project
    try {
      project = await deps.jira.getProject(mapping.projectKey)
    } catch (error) {
      if (isConsentRequired(error)) throw error
      return setupJiraFailure(error, id, 'project')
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
      return setupJiraFailure(error, id, 'project')
    }
    if (!issueType) {
      return fail(id, 'INVALID_INPUT', 'Choose an issue type available in the selected Jira project.')
    }
    if (issueType.subtask) {
      return fail(id, 'INVALID_INPUT', 'Choose a standard issue type. Subtasks are not supported for RecallIQ actions.')
    }

    try {
      await deps.jira.getIssue(mapping.defectKey)
    } catch (error) {
      if (isConsentRequired(error)) throw error
      return setupJiraFailure(error, id, 'issue')
    }

    const pages = Object.values(mapping.pageRefs).filter((value): value is string => typeof value === 'string')
    for (const page of pages) {
      try {
        await deps.confluence.getPageMeta(page)
      } catch (error) {
        if (isConsentRequired(error)) throw error
        return setupConfluenceFailure(error, id)
      }
    }

    let result
    try {
      result = await deps.store(context.installationId).initialize(mapping, DEMO_SEED)
    } catch (error) {
      return setupStoreFailure(error, id)
    }

    const warnings =
      result.state === 'existing'
        ? ['Existing configuration was preserved.']
        : result.state === 'resumed'
          ? ['Interrupted setup was completed.']
          : []
    return ok(
      id,
      {
        ready: true,
        reviewer: true,
        canCreate: permission.create,
        jira: 'live',
        confluence: pages.length > 0 ? 'live' : 'unavailable',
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

function setupJiraFailure(error: unknown, id: string, subject: 'project' | 'issue'): Reply<never> {
  if (error instanceof JiraError) {
    if (error.kind === 'forbidden') {
      return fail(
        id,
        'FORBIDDEN',
        subject === 'project'
          ? 'You do not have access to the selected Jira project.'
          : 'You do not have access to the configured Jira issue.'
      )
    }
    if (error.kind === 'not_found' || error.kind === 'invalid') {
      return fail(id, 'INVALID_INPUT', subject === 'project' ? 'Check the Jira project key.' : 'Check the Jira issue key.')
    }
    if (error.kind === 'rate_limited') return fail(id, 'SOURCE_UNAVAILABLE', 'Jira is rate limited. Try again shortly.')
  }
  return fail(id, 'SOURCE_UNAVAILABLE', 'Jira is temporarily unavailable. Try again.')
}

function setupConfluenceFailure(error: unknown, id: string): Reply<never> {
  if (error instanceof ConfluenceError) {
    if (error.kind === 'forbidden') return fail(id, 'FORBIDDEN', 'Choose a Confluence page you can view, or omit it.')
    if (error.kind === 'not_found' || error.kind === 'invalid') {
      return fail(id, 'INVALID_INPUT', 'Check the Confluence page ID.')
    }
    if (error.kind === 'rate_limited') return fail(id, 'SOURCE_UNAVAILABLE', 'Confluence is rate limited. Try again shortly.')
  }
  return fail(id, 'SOURCE_UNAVAILABLE', 'Confluence is temporarily unavailable. Try again.')
}

function setupStoreFailure(error: unknown, id: string): Reply<never> {
  if (error instanceof StoreError && error.code === 'CONFLICT') {
    return fail(id, 'INVALID_INPUT', 'This installation is already configured with different settings. Use the existing configuration.')
  }
  if (error instanceof AppError) return failureFor(error, id)
  return fail(id, 'INTERNAL', 'RecallIQ could not complete setup. Try again or contact the administrator.')
}
