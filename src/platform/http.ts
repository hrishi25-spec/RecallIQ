// Transport-neutral HTTP shapes shared by the Jira and Confluence adapters.
// The Forge binding lives in src/index.ts so adapters stay testable.
export type HttpResponse = {
  status: number
  ok: boolean
  headers: Record<string, string>
  body: unknown
}

// Text projected from a document plus whether every input byte was seen.
// Truncated output is never valid evidence, even when it looks well formed.
export type ExtractedText = {text: string; complete: boolean}

export type EndpointRequest<Endpoint> = (endpoint: Endpoint) => Promise<HttpResponse>

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

export function textOf(value: unknown, max = 512): string | null {
  if (typeof value !== 'string') return null
  const text = value.trim()
  return text.length > 0 && text.length <= max ? text : null
}

export function idOf(value: unknown): string | null {
  if (typeof value === 'number' && Number.isFinite(value)) return String(value)
  return textOf(value, 64)
}

export function retryAfterMs(headers: Record<string, string>): number | null {
  const raw = headers['retry-after']
  if (!raw) return null
  const value = raw.trim()
  if (/^\d+$/.test(value)) return Number(value) * 1000
  const at = Date.parse(value)
  return Number.isNaN(at) ? null : Math.max(0, at - Date.now())
}

// Forge signals missing user consent with NeedsAuthenticationError. The
// platform must receive it so its consent flow can continue; it is not an
// ordinary product outage.
export function isConsentRequired(error: unknown): boolean {
  return (
    typeof error === 'object' &&
    error !== null &&
    (error as {name?: unknown}).name === 'NEEDS_AUTHENTICATION_ERR'
  )
}

export async function requestWithRetry<Endpoint>(
  request: EndpointRequest<Endpoint>,
  endpoint: Endpoint,
  sleep: (ms: number) => Promise<void>,
  maxRetryAfterMs: number
): Promise<HttpResponse> {
  let response = await request(endpoint)
  if (response.status !== 429) return response
  const wait = retryAfterMs(response.headers)
  if (wait === null || wait > maxRetryAfterMs) return response
  await sleep(wait)
  response = await request(endpoint)
  return response
}
