import type {API, Reply} from '../../../src/shared/contracts'
import type {Client} from './types'

// The bridge is a transport, not an authority. This adapter only checks the
// envelope shape; every count, permission and identifier still comes from the
// resolver reply and is rendered as received.
function isReply(value: unknown): value is Reply<unknown> {
  if (!value || typeof value !== 'object') return false
  const record = value as Record<string, unknown>
  if (typeof record.requestId !== 'string' || !Array.isArray(record.warnings)) return false
  if (record.warnings.some((warning) => typeof warning !== 'string')) return false
  if (record.ok === true) return 'data' in record
  return (
    record.ok === false &&
    typeof record.code === 'string' &&
    typeof record.recovery === 'string' &&
    (!('choices' in record) || Array.isArray(record.choices))
  )
}

function unwrap(value: unknown): unknown {
  // Older bridge wrappers returned {body: <resolver result>}. Accept both
  // shapes without casting away the validation.
  if (value && typeof value === 'object' && 'body' in value) {
    const body = (value as {body: unknown}).body
    if (isReply(body)) return body
  }
  return value
}

export type Invoke = (name: string, input: unknown) => Promise<unknown>

export function createForgeClient(invoke: Invoke): Client {
  return {
    async call<K extends keyof API>(name: K, input: API[K][0]): Promise<Reply<API[K][1]>> {
      const response = unwrap(await invoke(name, input ?? {}))
      if (!isReply(response)) throw new Error('TraceRivet received an invalid bridge response.')
      return response as Reply<API[K][1]>
    },
  }
}
