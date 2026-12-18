import {createHash} from 'node:crypto'
import type {JiraEndpoint} from './endpoints'
import {
  idOf,
  isConsentRequired,
  isRecord,
  requestWithRetry,
  textOf,
  type EndpointRequest,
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

export type JiraRequest = EndpointRequest<JiraEndpoint>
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
