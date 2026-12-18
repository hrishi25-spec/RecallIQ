import type {ConfluenceEndpoint} from './endpoints'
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

// Typed Confluence read adapter. It only reads exact configured page IDs and
// never modifies Confluence content.
export type ConfluenceErrorKind = 'forbidden' | 'not_found' | 'invalid' | 'rate_limited' | 'unavailable'

export class ConfluenceError extends Error {
  readonly kind: ConfluenceErrorKind

  constructor(kind: ConfluenceErrorKind) {
    super(kind)
    this.name = 'ConfluenceError'
    this.kind = kind
  }
}

export type ConfluencePageMeta = {
  id: string
  title: string
  version: number
  updatedAt: string | null
  path: string | null
  spaceId: string | null
}

export type ConfluenceEvidence = ConfluencePageMeta & {
  source: 'confluence'
  mode: 'live'
  evidenceClass: 'contextual'
  representation: string
  text: string
  complete: boolean
}

export type ConfluenceAdapter = {
  getPageMeta(pageId: string): Promise<ConfluencePageMeta>
  getPage(pageId: string): Promise<ConfluenceEvidence>
}

export type ConfluenceRequest = EndpointRequest<ConfluenceEndpoint>

export type ConfluenceAdapterOptions = {
  sleep?: (ms: number) => Promise<void>
  maxRetryAfterMs?: number
  maxTextLength?: number
}

export function createConfluenceAdapter(
  request: ConfluenceRequest,
  options: ConfluenceAdapterOptions = {}
): ConfluenceAdapter {
  const sleep = options.sleep ?? ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)))
  const maxRetryAfterMs = options.maxRetryAfterMs ?? 2000
  const maxTextLength = options.maxTextLength ?? 20000
  const send = (pageId: string, withBody: boolean): Promise<HttpResponse> =>
    sendRead(
      request,
      {kind: withBody ? 'page' : 'pageMeta', pageId: exactPageId(pageId)},
      sleep,
      maxRetryAfterMs
    )

  return {
    async getPageMeta(pageId) {
      const id = exactPageId(pageId)
      const response = await send(id, false)
      const page = parsePage(response.body)
      if (page.id !== id) throw new ConfluenceError('invalid')
      return {
        id: page.id,
        title: page.title,
        version: page.version,
        updatedAt: page.updatedAt,
        path: page.path,
        spaceId: page.spaceId,
      }
    },

    async getPage(pageId) {
      const id = exactPageId(pageId)
      const response = await send(id, true)
      const page = parsePage(response.body)
      if (page.id !== id) throw new ConfluenceError('invalid')
      if (!page.storage) throw new ConfluenceError('unavailable')
      const extracted = storageToText(page.storage.value, maxTextLength)
      return {
        id: page.id,
        title: page.title,
        version: page.version,
        updatedAt: page.updatedAt,
        path: page.path,
        spaceId: page.spaceId,
        source: 'confluence',
        mode: 'live',
        evidenceClass: 'contextual',
        representation: page.storage.representation,
        text: extracted.text,
        complete: extracted.complete,
      }
    },
  }
}

function exactPageId(pageId: string): string {
  if (!/^\d{1,20}$/.test(pageId)) throw new ConfluenceError('invalid')
  return pageId
}

async function sendRead(
  request: ConfluenceRequest,
  endpoint: ConfluenceEndpoint,
  sleep: (ms: number) => Promise<void>,
  maxRetryAfterMs: number
): Promise<HttpResponse> {
  let response: HttpResponse
  try {
    response = await requestWithRetry(request, endpoint, sleep, maxRetryAfterMs)
  } catch (error) {
    if (isConsentRequired(error)) throw error
    throw new ConfluenceError('unavailable')
  }
  if (response.status === 401 || response.status === 403) throw new ConfluenceError('forbidden')
  if (response.status === 404) throw new ConfluenceError('not_found')
  if (response.status === 400) throw new ConfluenceError('invalid')
  if (response.status === 429) throw new ConfluenceError('rate_limited')
  if (!response.ok) throw new ConfluenceError('unavailable')
  return response
}

function parsePage(body: unknown): {
  id: string
  title: string
  version: number
  updatedAt: string | null
  path: string | null
  spaceId: string | null
  storage: {value: string; representation: string} | null
} {
  if (!isRecord(body)) throw new ConfluenceError('unavailable')
  const id = idOf(body.id)
  const title = textOf(body.title, 512) ?? ''
  const versionObject = isRecord(body.version) ? body.version : null
  const version =
    typeof versionObject?.number === 'number' && Number.isSafeInteger(versionObject.number) && versionObject.number >= 1
      ? versionObject.number
      : null
  if (!id || version === null) throw new ConfluenceError('unavailable')
  const updatedAt = versionObject && typeof versionObject.createdAt === 'string' ? versionObject.createdAt.slice(0, 64) : null
  const links = isRecord(body._links) ? body._links : null
  const path = links && typeof links.webui === 'string' ? safeRelativePath(links.webui) : null
  const spaceId = idOf(body.spaceId)
  const storageBody =
    isRecord(body.body) && isRecord(body.body.storage) ? body.body.storage : null
  const storage =
    storageBody &&
    typeof storageBody.value === 'string' &&
    storageBody.value.length <= 2_000_000 &&
    typeof storageBody.representation === 'string'
      ? {value: storageBody.value, representation: storageBody.representation.slice(0, 32)}
      : null
  return {id, title, version, updatedAt, path, spaceId, storage}
}

function safeRelativePath(value: string): string | null {
  if (!/^\/[A-Za-z0-9/_+.%~-]{0,1023}$/.test(value)) return null
  if (value.startsWith('//')) return null
  return value.split('/').includes('..') ? null : value
}

// Converts Confluence storage HTML to plain text. Tags and script/style bodies
// are removed, entities decoded and the result bounded. Callers must render
// the result as text, never as HTML. `complete` is false whenever an input or
// output bound hid part of the document, so truncated text is never evidence.
export function storageToText(storage: string, maxLength = 20000): ExtractedText {
  const limit = Number.isSafeInteger(maxLength) && maxLength > 0 ? maxLength : 0
  const inputLimit = 1_000_000
  const completeInput = storage.length <= inputLimit
  const input = completeInput ? storage : storage.slice(0, inputLimit)
  const withoutBlocks = input
    .replace(/<!--[\s\S]*?-->/g, ' ')
    .replace(/<\s*(script|style)[^>]*>[\s\S]*?<\s*\/\s*\1\s*>/gi, ' ')
  const withBreaks = withoutBlocks
    .replace(/<\s*br\s*\/?\s*>/gi, '\n')
    .replace(/<\s*\/\s*(p|div|li|tr|h[1-6]|table|ul|ol|blockquote|pre)\s*>/gi, '\n')
    .replace(/<\s*li[^>]*>/gi, '- ')
  const stripped = withBreaks.replace(/<[^>]*>/g, ' ')
  const decoded = stripped.replace(/&(#x?[0-9a-f]+|[a-z]+);/gi, (_match, entity: string) => decodeEntity(entity))
  const normalized = decoded
    .replace(/[ \t]+/g, ' ')
    .replace(/ *\n */g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
  if (limit === 0) return {text: '', complete: false}
  const chars = Array.from(normalized)
  return {
    text: chars.slice(0, limit).join(''),
    complete: completeInput && chars.length <= limit,
  }
}

const ENTITIES: Record<string, string> = {
  amp: '&',
  apos: "'",
  gt: '>',
  lt: '<',
  nbsp: ' ',
  quot: '"',
}

function decodeEntity(entity: string): string {
  if (entity.startsWith('#')) {
    const hex = entity[1] === 'x' || entity[1] === 'X'
    const code = Number.parseInt(entity.slice(hex ? 2 : 1), hex ? 16 : 10)
    return Number.isSafeInteger(code) && code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : ' '
  }
  return ENTITIES[entity.toLowerCase()] ?? ' '
}
