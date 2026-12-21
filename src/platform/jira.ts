import {createHash} from 'node:crypto'
import type {JiraEndpoint} from './endpoints'
import {
  idOf,
  isConsentRequired,
  isRecord,
  requestWithRetry,
  textOf,
  type ExtractedText,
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

export type JiraRequestOptions = {method?: 'GET' | 'POST'; body?: unknown}
export type JiraRequest = (endpoint: JiraEndpoint, options?: JiraRequestOptions) => Promise<HttpResponse>
export type JiraProject = {id: string; key: string; name: string}
export type JiraPermissionResult = {create: boolean}
export type JiraIssueType = {id: string; name: string; subtask: boolean}
export type JiraIssue = {
  id: string
  key: string
  summary: string
  issueTypeId: string
  projectId: string | null
  projectKey: string
  description: string
  descriptionComplete: boolean
  updated: string | null
  version: string
  labels: string[]
}
export type JiraPermissionChecker = (projectId: string) => Promise<boolean>

export type JiraCreateInput = {
  projectId: string
  projectKey: string
  issueTypeId: string
  summary: string
  description: unknown
  labels: string[]
}
export type JiraCreatedIssue = {id: string; key: string}
export type JiraSearchIssue = {
  id: string
  key: string
  summary: string
  issueTypeId: string
  projectId: string | null
  projectKey: string
  labels: string[]
}
export type JiraSearchPage = {
  issues: JiraSearchIssue[]
  nextPageToken: string | null
  isLast: boolean
}

export type JiraWriteErrorKind = 'forbidden' | 'invalid' | 'rate_limited' | 'unknown'

// A write outcome that is never retried. `unknown` means the request may have
// reached Jira even though no usable response came back.
export class JiraWriteError extends Error {
  readonly kind: JiraWriteErrorKind

  constructor(kind: JiraWriteErrorKind) {
    super(kind)
    this.name = 'JiraWriteError'
    this.kind = kind
  }
}

export type JiraAdapter = {
  getProject(projectKey: string): Promise<JiraProject>
  getPermissions(projectId: string): Promise<JiraPermissionResult>
  // Global Jira permission of the invoking user. Optional so existing test
  // adapters that never exercise the administrator path stay valid; callers
  // must treat an absent implementation as unavailable and fail closed.
  isJiraAdmin?: () => Promise<boolean>
  findIssueType(projectKey: string, issueTypeId: string): Promise<JiraIssueType | null>
  getIssue(issueKey: string): Promise<JiraIssue>
  createIssue(input: JiraCreateInput): Promise<JiraCreatedIssue>
  searchIssues(input: {
    jql: string
    fields: string[]
    maxResults: number
    nextPageToken?: string
  }): Promise<JiraSearchPage>
}

export type JiraAdapterOptions = {
  canCreate: JiraPermissionChecker
  sleep?: (ms: number) => Promise<void>
  maxRetryAfterMs?: number
}

export function createJiraAdapter(request: JiraRequest, options: JiraAdapterOptions): JiraAdapter {
  const sleep = options.sleep ?? ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)))
  const maxRetryAfterMs = options.maxRetryAfterMs ?? 2000
  const send = (endpoint: JiraEndpoint, options?: JiraRequestOptions): Promise<HttpResponse> =>
    sendRead(request, endpoint, options, sleep, maxRetryAfterMs)

  return {
    async getProject(projectKey) {
      const response = await send({kind: 'project', projectKey})
      if (!isRecord(response.body)) throw new JiraError('unavailable')
      const id = idOf(response.body.id)
      const key = textOf(response.body.key, 64)
      if (!id || !key) throw new JiraError('unavailable')
      if (key !== projectKey) throw new JiraError('invalid')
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

    // Reads the current user's global Jira permissions. Only an explicit
    // GLOBAL ADMINISTER entry with a boolean grant counts; any other shape is
    // malformed and fails closed.
    async isJiraAdmin() {
      const response = await send({kind: 'myPermissions'})
      const permissions = isRecord(response.body) && isRecord(response.body.permissions)
        ? response.body.permissions
        : null
      const administer = permissions ? permissions.ADMINISTER : null
      if (
        !isRecord(administer) ||
        administer.key !== 'ADMINISTER' ||
        administer.type !== 'GLOBAL' ||
        typeof administer.havePermission !== 'boolean'
      ) {
        throw new JiraError('unavailable')
      }
      return administer.havePermission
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
      const key = textOf(body.key, 64)
      // The product must confirm it returned the record we asked for. A
      // missing key is a malformed response; a different key is an identity
      // failure, not a usable document.
      if (!key) throw new JiraError('unavailable')
      if (key !== issueKey) throw new JiraError('invalid')
      const issueType = isRecord(fields.issuetype) ? idOf(fields.issuetype.id) : null
      const project = isRecord(fields.project) ? fields.project : null
      const projectKey = project ? textOf(project.key, 64) : null
      if (!issueType || !projectKey) throw new JiraError('unavailable')
      const description = adfToText(fields.description)
      const content = {
        id: idOf(body.id) ?? key,
        key,
        summary: typeof fields.summary === 'string' ? fields.summary.slice(0, 512) : '',
        issueTypeId: issueType,
        projectId: project ? idOf(project.id) : null,
        projectKey,
        description: description.text,
        descriptionComplete: description.complete,
        labels: labelsOf(fields.labels),
      }
      const updated = validTimestamp(fields.updated)
      return {
        ...content,
        updated,
        version: updated ?? createHash('sha256').update(JSON.stringify(content)).digest('hex'),
      }
    },

    // Issue creation is deliberately single-shot: no retry policy applies even
    // to a transport error, because the request may already have reached Jira.
    async createIssue(input) {
      if (
        !input ||
        !PROJECT_KEY.test(input.projectKey) ||
        !IDENTIFIER.test(input.projectId) ||
        !IDENTIFIER.test(input.issueTypeId) ||
        typeof input.summary !== 'string' ||
        input.summary.length === 0 ||
        input.summary.length > 255 ||
        !Array.isArray(input.labels) ||
        input.labels.length > 20 ||
        input.labels.some((label) => !LABEL.test(label)) ||
        !isRecord(input.description) ||
        input.description.type !== 'doc'
      ) {
        throw new JiraWriteError('invalid')
      }
      let response: HttpResponse
      try {
        response = await request(
          {kind: 'createIssue'},
          {
            method: 'POST',
            body: {
              fields: {
                project: {id: input.projectId},
                issuetype: {id: input.issueTypeId},
                summary: input.summary,
                description: input.description,
                labels: [...input.labels],
              },
            },
          }
        )
      } catch (error) {
        if (isConsentRequired(error)) throw error
        throw new JiraWriteError('unknown')
      }
      if (response.status === 400 || response.status === 404) throw new JiraWriteError('invalid')
      if (response.status === 401 || response.status === 403) throw new JiraWriteError('forbidden')
      if (response.status === 429) throw new JiraWriteError('rate_limited')
      if (!response.ok || response.status !== 201) throw new JiraWriteError('unknown')
      if (!isRecord(response.body)) throw new JiraWriteError('unknown')
      const createdId = idOf(response.body.id)
      const createdKey = textOf(response.body.key, 64)
      if (!createdId || !createdKey || !ISSUE_KEY.test(createdKey) || !createdKey.startsWith(input.projectKey + '-')) throw new JiraWriteError('unknown')
      return {id: createdId, key: createdKey}
    },

    async searchIssues(input) {
      if (
        !input ||
        typeof input.jql !== 'string' ||
        input.jql.length === 0 ||
        input.jql.length > 2000 ||
        CONTROL.test(input.jql) ||
        !Array.isArray(input.fields) ||
        input.fields.length === 0 ||
        input.fields.length > 10 ||
        input.fields.some((field) => !FIELD.test(field)) ||
        !Number.isSafeInteger(input.maxResults) ||
        input.maxResults < 1 ||
        input.maxResults > 100 ||
        (input.nextPageToken !== undefined &&
          (typeof input.nextPageToken !== 'string' ||
            input.nextPageToken.length === 0 ||
            input.nextPageToken.length > 1024 ||
            CONTROL.test(input.nextPageToken)))
      ) {
        throw new JiraError('invalid')
      }
      const response = await send({kind: 'searchJql'}, {
        method: 'POST',
        body: {
          jql: input.jql,
          fields: [...input.fields],
          maxResults: input.maxResults,
          ...(input.nextPageToken ? {nextPageToken: input.nextPageToken} : {}),
        },
      })
      if (!isRecord(response.body) || !Array.isArray(response.body.issues)) {
        throw new JiraError('unavailable')
      }
      const raw = response.body.issues
      if (raw.length > input.maxResults) throw new JiraError('unavailable')
      const issues = raw.map(searchIssue)
      if (issues.some((issue) => issue === null)) throw new JiraError('unavailable')
      // Only an explicit final page establishes completeness. Malformed or
      // contradictory continuation metadata must not certify a unique result.
      const token = response.body.nextPageToken
      if (token !== undefined && token !== null &&
          (typeof token !== 'string' || token.length === 0 || token.length > 1024 || CONTROL.test(token))) {
        throw new JiraError('unavailable')
      }
      const nextPageToken = typeof token === 'string' ? token : null
      if (typeof response.body.isLast !== 'boolean' ||
          (response.body.isLast && nextPageToken !== null) ||
          (!response.body.isLast && nextPageToken === null)) {
        throw new JiraError('unavailable')
      }
      return {
        issues: issues as JiraSearchIssue[],
        nextPageToken,
        isLast: response.body.isLast,
      }
    },
  }
}

const ISSUE_KEY = /^[A-Z][A-Z0-9_]{0,31}-\d{1,10}$/
const PROJECT_KEY = /^[A-Z][A-Z0-9_]{0,31}$/
const IDENTIFIER = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,63}$/
const LABEL = /^[A-Za-z0-9][A-Za-z0-9._-]{0,254}$/
const FIELD = /^[A-Za-z][A-Za-z0-9_.-]{0,63}$/
const CONTROL = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/

function searchIssue(value: unknown): JiraSearchIssue | null {
  if (!isRecord(value) || !isRecord(value.fields)) return null
  const fields = value.fields
  const project = isRecord(fields.project) ? fields.project : null
  const issueType = isRecord(fields.issuetype) ? fields.issuetype : null
  const id = idOf(value.id)
  const key = textOf(value.key, 64)
  const projectId = project ? idOf(project.id) : null
  const projectKey = project ? textOf(project.key, 64) : null
  const issueTypeId = issueType ? idOf(issueType.id) : null
  const summary = textOf(fields.summary, 512) ?? ''
  const labels = Array.isArray(fields.labels)
    ? fields.labels.filter((label): label is string => typeof label === 'string' && LABEL.test(label)).slice(0, 50)
    : []
  if (!id || !key || !ISSUE_KEY.test(key) || !projectKey || !issueTypeId) return null
  return {id, key, summary, issueTypeId, projectId, projectKey, labels}
}

async function sendRead(
  request: JiraRequest,
  endpoint: JiraEndpoint,
  options: JiraRequestOptions | undefined,
  sleep: (ms: number) => Promise<void>,
  maxRetryAfterMs: number
): Promise<HttpResponse> {
  let response: HttpResponse
  try {
    response = await requestWithRetry((value) => request(value, options), endpoint, sleep, maxRetryAfterMs)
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

const ISO_TIMESTAMP = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?(?:Z|[+-]\d{2}:?\d{2})$/

function validTimestamp(value: unknown): string | null {
  const text = textOf(value, 64)
  return text && ISO_TIMESTAMP.test(text) && !Number.isNaN(Date.parse(text)) ? text : null
}

function labelsOf(value: unknown): string[] {
  if (!Array.isArray(value)) return []
  const labels: string[] = []
  for (const item of value.slice(0, 50)) {
    const label = textOf(item, 255)
    if (label && !labels.includes(label)) labels.push(label)
  }
  return labels
}

// Block nodes that end a line. Inline nodes contribute only their text.
const ADF_CLOSE: Record<string, string> = {
  blockquote: '\n',
  codeBlock: '\n',
  expand: '\n',
  heading: '\n',
  panel: '\n',
  paragraph: '\n',
  rule: '\n',
  table: '\n',
  tableRow: '\n',
  taskItem: '\n',
}
const ADF_MAX_NODES = 20000
const ADF_CONTAINERS = new Set([
  'doc', 'bulletList', 'orderedList', 'listItem', 'taskList', 'tableCell', 'tableHeader',
  'nestedExpand', ...Object.keys(ADF_CLOSE),
])
const ADF_DECORATIVE_CONTAINERS = new Set(['mediaSingle', 'mediaGroup'])

// Bounded plain-text projection of Atlassian Document Format. It walks an
// explicit stack so hostile nesting cannot overflow the call stack, ignores
// every node it does not understand (media, mentions, cards) and never
// interprets text as markup.
export function adfToText(document: unknown, maxLength = 20000): ExtractedText {
  const limit = Number.isSafeInteger(maxLength) && maxLength > 0 ? Math.min(maxLength, 200_000) : 0
  if (limit === 0) return {text: '', complete: false}
  if (typeof document === 'string') {
    const inputLimit = limit * 8
    const chars = Array.from(normalizeAdfText(document.slice(0, inputLimit)))
    return {
      text: chars.slice(0, limit).join(''),
      complete: document.length <= inputLimit && chars.length <= limit,
    }
  }
  if (!isRecord(document) || document.type !== 'doc') return {text: '', complete: false}

  const parts: string[] = []
  let length = 0
  let nodes = 0
  let truncated = false
  const append = (value: string): void => {
    if (value.length === 0) return
    if (length >= limit) {
      truncated = true
      return
    }
    if (value.length > limit - length) truncated = true
    const piece = value.slice(0, limit - length)
    parts.push(piece)
    length += piece.length
  }
  // One child is visited at a time, so stack size follows document depth, not
  // the width of any single content array.
  type Frame =
    | {kind: 'node'; node: unknown}
    | {kind: 'close'; text: string}
    | {kind: 'children'; children: unknown[]; index: number}
  const stack: Frame[] = [{kind: 'node', node: document}]
  while (stack.length > 0) {
    const frame = stack.pop()
    if (!frame) break
    if (frame.kind === 'close') {
      append(frame.text)
      continue
    }
    if (frame.kind === 'children') {
      if (frame.index < frame.children.length) {
        stack.push({kind: 'children', children: frame.children, index: frame.index + 1})
        stack.push({kind: 'node', node: frame.children[frame.index]})
      }
      continue
    }
    if (nodes++ >= ADF_MAX_NODES) {
      truncated = true
      break
    }
    const node = frame.node
    if (!isRecord(node)) {
      truncated = true
      continue
    }
    const type = typeof node.type === 'string' ? node.type : ''
    if (type === 'text') {
      if (typeof node.text === 'string' && !Array.isArray(node.content)) append(node.text)
      else truncated = true
      continue
    }
    if (type === 'hardBreak') {
      append('\n')
      continue
    }
    if (!ADF_CONTAINERS.has(type)) {
      // Unsupported leaf metadata is intentionally ignored. Unexpected child
      // content must not contribute structured evidence or hide contradictions.
      if (!ADF_DECORATIVE_CONTAINERS.has(type) && Array.isArray(node.content) && node.content.length > 0) {
        truncated = true
      }
      continue
    }
    if (type === 'listItem') append('- ')
    const close = ADF_CLOSE[type]
    if (close) stack.push({kind: 'close', text: close})
    const children = Array.isArray(node.content) ? node.content : []
    if (children.length > 0) stack.push({kind: 'children', children, index: 0})
  }
  const chars = Array.from(normalizeAdfText(parts.join('')))
  if (chars.length > limit) truncated = true
  return {text: chars.slice(0, limit).join(''), complete: !truncated}
}

function normalizeAdfText(value: string): string {
  return value
    .replace(/\r\n?/g, '\n')
    .split('\n')
    .map((line) => line.replace(/[ \t]+/g, ' ').trim())
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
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
