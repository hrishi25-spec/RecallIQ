import Resolver from '@forge/resolver'
import {asUser, authorize, getAppContext, route} from '@forge/api'
import {kvs} from '@forge/kvs'
import {jiraAdminReviewerEnabled, reviewerAllowlist} from './platform/auth'
import {createConfluenceAdapter, ConfluenceError, type ConfluenceRequest} from './platform/confluence'
import {confluenceRoute, jiraRoute, type ConfluenceEndpoint, type JiraEndpoint} from './platform/endpoints'
import type {HttpResponse} from './platform/http'
import {
  createJiraAdapter,
  JiraError,
  type JiraPermissionChecker,
  type JiraRequest,
  type JiraRequestOptions,
} from './platform/jira'
import {createResolvers, type ResolverRequest} from './platform/resolvers'
import {createRovoActions} from './platform/rovo'
import {PlatformStore, type KV} from './platform/store'

// Forge bindings. This is the only module that touches the Forge SDK; the
// platform modules stay dependency-injected and testable.

type ForgeResponse = {
  status: number
  ok: boolean
  headers: {forEach: (callback: (value: string, key: string) => void) => void}
  text: () => Promise<string>
}

async function toHttpResponse(response: ForgeResponse): Promise<HttpResponse> {
  const headers: Record<string, string> = {}
  response.headers.forEach((value, key) => {
    headers[key.toLowerCase()] = value
  })
  const text = await response.text()
  let body: unknown = null
  if (text) {
    try {
      body = JSON.parse(text)
    } catch {
      body = null
    }
  }
  return {status: response.status, ok: response.ok, headers, body}
}

const jiraRequest: JiraRequest = async (endpoint: JiraEndpoint, options: JiraRequestOptions = {}) => {
  let url
  try {
    url = jiraRoute(route, endpoint)
  } catch {
    throw new JiraError('invalid')
  }
  const headers: Record<string, string> = {Accept: 'application/json'}
  const init: {method: string; headers: Record<string, string>; body?: string} = {
    method: options.method ?? 'GET',
    headers,
  }
  if (options.body !== undefined) {
    headers['Content-Type'] = 'application/json'
    init.body = JSON.stringify(options.body)
  }
  return toHttpResponse(await asUser().requestJira(url, init))
}

const confluenceRequest: ConfluenceRequest = async (endpoint: ConfluenceEndpoint) => {
  let url
  try {
    url = confluenceRoute(route, endpoint)
  } catch {
    throw new ConfluenceError('invalid')
  }
  return toHttpResponse(await asUser().requestConfluence(url, {headers: {Accept: 'application/json'}}))
}

const canCreate: JiraPermissionChecker = async (projectId) => {
  // @forge/api returns permission methods at runtime; its declaration narrows
  // the result to a bare record, so the shape is restated here.
  const checks = authorize().onJiraProject(projectId) as unknown as {
    canCreateIssues?: () => Promise<boolean>
  }
  return (await checks.canCreateIssues?.()) === true
}

const kv: KV = {
  get: <T>(key: string) => kvs.get<T>(key),
  set: <T>(key: string, value: T, options?: {keyPolicy?: 'OVERRIDE' | 'FAIL_IF_EXISTS'; ttl?: {value: number; unit: 'SECONDS' | 'MINUTES' | 'HOURS' | 'DAYS'}}) => {
    if (options?.keyPolicy) {
      return kvs.set(key, value, {
        keyPolicy: options.keyPolicy,
        ...(options.ttl ? {ttl: options.ttl} : {}),
      })
    }
    return options?.ttl ? kvs.set(key, value, {ttl: options.ttl}) : kvs.set(key, value)
  },
}

const resolvers = createResolvers({
  store: (installationId) => new PlatformStore(kv, installationId),
  jira: createJiraAdapter(jiraRequest, {canCreate}),
  confluence: createConfluenceAdapter(confluenceRequest),
  reviewers: reviewerAllowlist(process.env.RECALLIQ_REVIEWER_ACCOUNT_IDS),
  allowJiraAdminReviewer: jiraAdminReviewerEnabled(process.env.RECALLIQ_ALLOW_JIRA_ADMIN_REVIEWER),
  installationId: () => {
    try {
      return getAppContext().installationAri.installationId
    } catch {
      return undefined
    }
  },
})

const resolver = new Resolver()
for (const [name, handler] of Object.entries(resolvers)) {
  resolver.define(name, (request) => handler(request as ResolverRequest))
}

export const handler = resolver.getDefinitions()

// Native Rovo action entry points. Rovo functions receive (payload, context),
// unlike resolver requests; the Rovo layer adapts trusted identity and reuses
// the read-only resolver handlers.
const rovoActions = createRovoActions({resolvers})

export const rovoExplainScope = (payload: unknown, context: unknown) =>
  rovoActions.explainScope(payload, context)

export const rovoExplainBatch = (payload: unknown, context: unknown) =>
  rovoActions.explainBatch(payload, context)

export const rovoCompareOutcomes = (payload: unknown, context: unknown) =>
  rovoActions.compareOutcomes(payload, context)
