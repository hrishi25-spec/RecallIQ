import type {Failure} from '../shared/contracts.ts'

export type EngineFailure = Extract<
  Failure,
  'INVALID_INPUT' | 'UNKNOWN_LOT' | 'AMBIGUOUS' | 'INCOMPLETE_SCOPE'
>

export class EngineError extends Error {
  readonly code: EngineFailure

  constructor(code: EngineFailure) {
    super(code)
    this.name = 'EngineError'
    this.code = code
  }
}

// Pure expected-revision check only. Atomic persistence belongs to the platform.
export class StaleRevisionError extends Error {
  readonly code = 'STALE_REVISION' as const

  constructor() {
    super('STALE_REVISION')
    this.name = 'StaleRevisionError'
  }
}
