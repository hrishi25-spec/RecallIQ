import type {JiraEndpoint} from './endpoints'
import {
  idOf,
  isConsentRequired,
  isRecord,
  requestWithRetry,
  textOf,
  type EndpointRequest,
  type HttpResponse,
} from './http'

// Typed Jira read adapter. All calls are made as the invoking user through the
// Forge product proxy; this file never talks to the network directly.
export type JiraErrorKind = 'forbidden' | 'not_found' | 'invalid' | 'rate_limited' | 'unavailable'

export class JiraError extends Error {
  readonly kind: JiraErrorKind

  constructor(kind: JiraErrorKind) {
    super(kind)
    this.name = 'JiraError'
    this.kind = kind
  }
}

export type JiraRequest = EndpointRequest<JiraEndpoint>
export type JiraProject = {id: string; key: string; name: string}
export type JiraPermissionResult = {create: boolean}
export type JiraIssueType = {id: string; name: string; subtask: boolean}
export type JiraIssue = {
  id: string
  key: string
  summary: string
  issueTypeId: string
  projectKey: string
}
export type JiraPermissionChecker = (projectId: string) => Promise<boolean>

export type JiraAdapter = {
  getProject(projectKey: string): Promise<JiraProject>
  getPermissions(projectId: string): Promise<JiraPermissionResult>
  findIssueType(projectKey: string, issueTypeId: string): Promise<JiraIssueType | null>
  getIssue(issueKey: string): Promise<JiraIssue>
}

export type JiraAdapterOptions = {
  canCreate: JiraPermissionChecker
  sleep?: (ms: number) => Promise<void>
  maxRetryAfterMs?: number
}

export function createJiraAdapter(request: JiraRequest, options: JiraAdapterOptions): JiraAdapter {
  const sleep = options.sleep ?? ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)))
  const maxRetryAfterMs = options.maxRetryAfterMs ?? 2000
  const send = (endpoint: JiraEndpoint): Promise<HttpResponse> =>
    sendRead(request, endpoint, sleep, maxRetryAfterMs)

  return {
    async getProject(projectKey) {
      const response = await send({kind: 'project', projectKey})
      if (!isRecord(response.body)) throw new JiraError('unavailable')
      const id = idOf(response.body.id)
      const key = textOf(response.body.key, 64)
      if (!id || !key) throw new JiraError('unavailable')
      return {id, key, name: textOf(response.body.name, 256) ?? key}
    },

    async getPermissions(projectId) {
      try {
        return {create: (await options.canCreate(projectId)) === true}
      } catch (error) {
        if (isConsentRequired(error)) throw error
        throw new JiraError('unavailable')
      }
    },

    async findIssueType(projectKey, issueTypeId) {
      let startAt = 0
      for (let page = 0; page < 10; page++) {
        const response = await send({kind: 'issueTypes', projectKey, startAt})
        const parsed = issueTypesPage(response.body)
        if (!parsed) throw new JiraError('unavailable')
        const match = parsed.items.find((item) => item.id === issueTypeId)
        if (match) return match
        if (parsed.isLast || parsed.items.length === 0) return null
        startAt += parsed.pageSize
      }
      return null
    },

    async getIssue(issueKey) {
      const response = await send({kind: 'issue', issueKey})
      const body = response.body
      if (!isRecord(body) || !isRecord(body.fields)) throw new JiraError('unavailable')
      const fields = body.fields
      const issueType = isRecord(fields.issuetype) ? idOf(fields.issuetype.id) : null
      const projectKey = isRecord(fields.project) ? textOf(fields.project.key, 64) : null
      if (!issueType || !projectKey) throw new JiraError('unavailable')
      const key = textOf(body.key, 64) ?? issueKey
      return {
        id: idOf(body.id) ?? key,
        key,
        summary: typeof fields.summary === 'string' ? fields.summary.slice(0, 512) : '',
        issueTypeId: issueType,
        projectKey,
      }
    },
  }
}

async function sendRead(
  request: JiraRequest,
  endpoint: JiraEndpoint,
  sleep: (ms: number) => Promise<void>,
  maxRetryAfterMs: number
): Promise<HttpResponse> {
  let response: HttpResponse
  try {
    response = await requestWithRetry(request, endpoint, sleep, maxRetryAfterMs)
  } catch (error) {
    if (isConsentRequired(error)) throw error
    throw new JiraError('unavailable')
  }
  if (response.status === 401 || response.status === 403) throw new JiraError('forbidden')
  if (response.status === 404) throw new JiraError('not_found')
  if (response.status === 400) throw new JiraError('invalid')
  if (response.status === 429) throw new JiraError('rate_limited')
  if (!response.ok) throw new JiraError('unavailable')
  return response
}

function issueTypesPage(body: unknown): {items: JiraIssueType[]; pageSize: number; isLast: boolean} | null {
  if (!isRecord(body)) return null
  const raw = Array.isArray(body.issueTypes) ? body.issueTypes : Array.isArray(body.values) ? body.values : null
  if (!raw) return null
  const items = raw
    .map((item) => {
      if (!isRecord(item)) return null
      const id = idOf(item.id)
      if (!id) return null
      return {id, name: textOf(item.name, 256) ?? '', subtask: item.subtask === true}
    })
    .filter((item): item is JiraIssueType => item !== null)
  const total = typeof body.total === 'number' ? body.total : null
  const startAt = typeof body.startAt === 'number' ? body.startAt : 0
  const isLast =
    typeof body.isLast === 'boolean' ? body.isLast : total === null ? true : startAt + raw.length >= total
  return {items, pageSize: raw.length, isLast}
}
