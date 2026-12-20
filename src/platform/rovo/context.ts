// Rovo action functions receive (payload, context). Only the second argument is
// trusted, and only its principal identity is forwarded. Installation identity
// still comes from the established getAppContext() provider inside the
// resolver dependencies. Payload-supplied context is ignored entirely.
export type RovoFunctionContext = {
  principal?: {accountId?: string}
  installContext?: string
  workspaceId?: string
  installation?: {
    ari?: {installationId?: string}
    contexts?: {cloudId?: string; workspaceId?: string}[]
  }
}

export function resolverContext(context: unknown): Record<string, unknown> {
  if (!context || typeof context !== 'object' || Array.isArray(context)) return {}
  const value = context as RovoFunctionContext
  const accountId =
    typeof value.principal?.accountId === 'string' ? value.principal.accountId : undefined
  const cloudId = value.installation?.contexts?.find(
    (item) => typeof item?.cloudId === 'string'
  )?.cloudId
  return {
    ...(accountId ? {accountId, accountType: 'licensed'} : {}),
    ...(cloudId ? {cloudId} : {}),
  }
}
