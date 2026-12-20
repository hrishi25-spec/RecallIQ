import {randomUUID} from 'node:crypto'
import type {Failure, Lot, Reply} from '../shared/contracts'

// A failure that is safe to describe to the caller. Never carries a stack,
// upstream body or credential.
export class AppError extends Error {
  readonly code: Failure
  readonly recovery: string
  readonly choices?: Lot[]

  constructor(code: Failure, recovery: string, choices?: Lot[]) {
    super(code)
    this.name = 'AppError'
    this.code = code
    this.recovery = recovery
    this.choices = choices
  }
}

export function ok<T>(requestId: string, data: T, warnings: string[] = []): Reply<T> {
  return {requestId, warnings, ok: true, data}
}

export function fail(requestId: string, code: Failure, recovery: string, choices?: Lot[]): Reply<never> {
  return choices
    ? {requestId, warnings: [], ok: false, code, recovery, choices}
    : {requestId, warnings: [], ok: false, code, recovery}
}

export function failureFor(error: unknown, requestId: string): Reply<never> {
  if (error instanceof AppError) return fail(requestId, error.code, error.recovery, error.choices)
  return fail(requestId, 'INTERNAL', 'Try again. If the problem persists, contact the TraceRivet administrator.')
}

export function newRequestId(): string {
  return randomUUID()
}
