import {z} from 'zod'

// Rovo action payloads are model-generated. Every field is strict and bounded;
// unknown fields are rejected rather than ignored. `context` is accepted only
// because Forge may attach app context to the payload, and it is never used for
// identity or authorization.
const investigationId = z.string().regex(/^INV-[a-f0-9]{16}$/)
const revision = z.number().int().min(1).max(1000)
const identifier = z
  .string()
  .min(1)
  .max(64)
  .regex(/^[A-Za-z0-9][A-Za-z0-9._:-]*$/)
const appContext = z.unknown().optional()

export const explainScopeInput = z.strictObject({
  investigationId,
  revision: revision.optional(),
  context: appContext,
})

export const explainBatchInput = z.strictObject({
  investigationId,
  revision,
  batchId: identifier,
  context: appContext,
})

export const compareOutcomesInput = z.strictObject({
  investigationId,
  revision,
  gapId: identifier,
  outcomeId: identifier.optional(),
  context: appContext,
})

export type ExplainScopeInput = z.infer<typeof explainScopeInput>
export type ExplainBatchInput = z.infer<typeof explainBatchInput>
export type CompareOutcomesInput = z.infer<typeof compareOutcomesInput>
