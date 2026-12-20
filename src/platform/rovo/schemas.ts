import {z} from 'zod'

// Rovo action payloads are model-generated. Every declared field is strictly
// typed and bounded. Undeclared keys are stripped and never read: the live
// runtime adds metadata such as `orgId` alongside the manifest inputs, and
// `context` carries app context. None of it is trusted for identity or
// authorization.
const investigationId = z.string().regex(/^INV-[a-f0-9]{16}$/)
const revision = z.number().int().min(1).max(1000)
const identifier = z
  .string()
  .min(1)
  .max(64)
  .regex(/^[A-Za-z0-9][A-Za-z0-9._:-]*$/)
const appContext = z.unknown().optional()

export const explainScopeInput = z.object({
  investigationId,
  revision: revision.optional(),
  context: appContext,
})

export const explainBatchInput = z.object({
  investigationId,
  revision,
  batchId: identifier,
  context: appContext,
})

export const compareOutcomesInput = z.object({
  investigationId,
  revision,
  gapId: identifier,
  outcomeId: identifier.optional(),
  context: appContext,
})

export type ExplainScopeInput = z.infer<typeof explainScopeInput>
export type ExplainBatchInput = z.infer<typeof explainBatchInput>
export type CompareOutcomesInput = z.infer<typeof compareOutcomesInput>
