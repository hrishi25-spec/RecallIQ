import {AppError} from './reply'

// Identity always comes from Forge invocation context, never from the resolver
// payload. Installation identity is supplied by the SDK boundary, which reads
// getAppContext().installationAri.installationId for the current invocation.
export type TrustedContext = {
  accountId: string
  accountType?: string
  cloudId?: string
  installationId: string
  environmentId?: string
  environmentType?: string
  siteUrl?: string
}

const ACCOUNT_ID = /^[^\s\u0000-\u001F\u007F]{1,128}$/
const INSTALLATION_ID = /^[A-Za-z0-9-]{1,64}$/

export function readTrustedContext(raw: unknown, installationId: string | undefined): TrustedContext | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null
  if (typeof installationId !== 'string' || !INSTALLATION_ID.test(installationId)) return null
  const value = raw as Record<string, unknown>
  const accountId = typeof value.accountId === 'string' && ACCOUNT_ID.test(value.accountId) ? value.accountId : undefined
  if (!accountId) return null
  if (value.accountType === 'anonymous') return null
  const optional = (key: string, max: number): string | undefined => {
    const item = value[key]
    return typeof item === 'string' && item.length > 0 && item.length <= max ? item : undefined
  }
  return {
    accountId,
    accountType: optional('accountType', 32),
    cloudId: optional('cloudId', 128),
    installationId,
    environmentId: optional('environmentId', 128),
    environmentType: optional('environmentType', 32),
    siteUrl: optional('siteUrl', 512),
  }
}

// Exact opt-in only: a typo, a truthy value or an empty allowlist must never
// enable the Jira administrator fallback.
export function jiraAdminReviewerEnabled(raw: string | undefined): boolean {
  return raw === 'true'
}

// The reviewer allowlist is trusted per-environment configuration. An empty
// allowlist denies everyone; the first visitor is never promoted.
export function reviewerAllowlist(raw: string | undefined): ReadonlySet<string> {
  const result = new Set<string>()
  for (const item of (raw ?? '').split(/[\s,]+/)) {
    if (ACCOUNT_ID.test(item)) result.add(item)
  }
  return result
}

export function isReviewer(context: TrustedContext, allowlist: ReadonlySet<string>): boolean {
  return allowlist.has(context.accountId)
}

export function requireReviewer(context: TrustedContext, allowlist: ReadonlySet<string>): void {
  if (!isReviewer(context, allowlist)) {
    throw new AppError('FORBIDDEN', 'This operation requires a configured TraceRivet reviewer.')
  }
}
