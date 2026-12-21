import {z} from 'zod'

// Strict resolver-boundary schemas. Every object rejects unknown fields and
// every free-text field is bounded before it reaches an adapter or storage.

const CONTROL = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/
const noControl = (value: string): boolean => !CONTROL.test(value)
const token = (max: number) => z.string().min(1).max(max).regex(/^[A-Za-z0-9][A-Za-z0-9._:-]*$/)
const datasetVersion = z.string().regex(/^v\d{1,4}$/)
const projectKey = z.string().regex(/^[A-Z][A-Z0-9_]{0,31}$/)
const issueKey = z.string().regex(/^[A-Z][A-Z0-9_]{0,31}-\d{1,10}$/)
const pageId = z.string().regex(/^\d{1,20}$/)
const boundedText = (max: number) =>
  z.string().min(1).max(max).refine(noControl, {message: 'contains unsupported characters'})
const revision = z.number().int().min(1).max(1_000_000)
const lotId = z
  .string()
  .min(1)
  .max(64)
  .refine((value) => value.trim().length > 0, {message: 'must not be blank'})
  .refine(noControl, {message: 'contains unsupported characters'})
const reason = z
  .string()
  .min(1)
  .max(500)
  .refine((value) => value.trim().length > 0, {message: 'must not be blank'})
  .refine((value) => !/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/.test(value), {
    message: 'contains unsupported characters',
  })

const ref = z.strictObject({investigationId: token(128), revision})
const pageRefs = z.strictObject({
  sop: pageId.optional(),
  deviation: pageId.optional(),
  change: pageId.optional(),
})

export const configInput = z.strictObject({
  projectKey,
  issueTypeId: token(64),
  defectKey: issueKey,
  pageRefs,
  datasetVersion,
})

const emptyInput = z.union([z.undefined(), z.null(), z.strictObject({})]).transform(() => null)

const action = z.strictObject({
  ref,
  subject: z.strictObject({kind: z.enum(['batch', 'gap']), id: token(64)}),
  type: z.enum(['evidence', 'containment']),
  projectKey,
})

export const apiSchemas = {
  status: emptyInput,
  setupDemo: configInput,
  investigate: z.strictObject({
    supplierId: token(64),
    partId: token(64),
    lotId,
    datasetVersion,
  }),
  explain: z.strictObject({ref, batchId: token(64)}),
  simulate: z.strictObject({ref, gapId: token(64), outcomeId: token(64)}),
  previewAction: action,
  createAction: z.strictObject({
    ...action.shape,
    previewId: token(256),
    confirmed: z.literal(true),
  }),
  commitEvidence: z.strictObject({
    investigationId: token(128),
    expectedRevision: revision,
    recordId: token(64),
    reason,
    confirmed: z.literal(true),
  }),
  history: z.strictObject({investigationId: token(128), revision: revision.optional()}),
}

export function summarizeInput(error: z.ZodError): string {
  const fields = [...new Set(error.issues.map((issue) => issue.path.join('.') || 'input'))].slice(0, 3)
  return fields.join(', ')
}

export type ParseInput =
  | {success: true; data: unknown}
  | {success: false; fields: string}

export function parseInput(schema: z.ZodType, payload: unknown): ParseInput {
  const parsed = schema.safeParse(payload)
  return parsed.success ? {success: true, data: parsed.data} : {success: false, fields: summarizeInput(parsed.error)}
}

// Stored records. Both are create-only and bounded well below Forge's KVS
// value limit; the platform store enforces a 128 KiB internal budget.
const iso = z.string().regex(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/)
const digest = z.string().regex(/^[a-f0-9]{64}$/)
const installationId = z.string().min(1).max(64).regex(/^[A-Za-z0-9-]+$/)
const span = {
  first: z.number().int().min(1).max(2400),
  last: z.number().int().min(1).max(2400),
}
const range = <T extends z.ZodRawShape>(shape: T) =>
  z
    .strictObject({...span, ...shape})
    .refine((value) => (value as {first: number; last: number}).first <= (value as {first: number; last: number}).last, {
      message: 'invalid range',
    })

const registerRange = range({
  batchId: token(64),
  assemblyId: token(64),
  plant: token(64),
  partId: token(64),
  builtAt: z.string().min(1).max(40),
  requiredPositions: z.array(token(64)).min(1).max(10),
})
const recordRange = range({
  id: token(64),
  assemblyId: token(64),
  supplierId: token(64),
  partId: token(64),
  lotId: lotId,
  position: token(64),
  verification: z.enum(['verified', 'provisional']),
  supersedesId: token(64).optional(),
})
const eventRange = range({
  eventId: token(64),
  observedAt: z.string().min(1).max(40),
  state: z.enum(['shipped', 'warehouse', 'unknown']),
  destinationId: boundedText(128),
})

export const configRecordSchema = z.strictObject({
  schemaVersion: z.literal(1),
  kind: z.literal('config'),
  installationId,
  createdAt: iso,
  mapping: configInput,
  mappingDigest: digest,
  // Server-owned reviewer policy. Absent means the legacy allowlist-only
  // policy; the frontend mapping schema never accepts these fields.
  reviewerPolicy: z.literal('jira-admin').optional(),
  reviewerPolicyDigest: digest.optional(),
})

export const dataRecordSchema = z.strictObject({
  schemaVersion: z.literal(1),
  kind: z.literal('data'),
  installationId,
  createdAt: iso,
  datasetVersion,
  fixtureVersion: datasetVersion,
  sourceMode: z.literal('fixture'),
  expectedUnits: z.number().int().min(1).max(2400),
  datasetDigest: digest,
  ranges: z.strictObject({
    register: z.array(registerRange).max(2400),
    records: z.array(recordRange).max(2400),
    candidates: z.array(recordRange).max(2400),
    events: z.array(eventRange).max(2400),
  }),
  sourceVersions: z
    .record(z.string().min(1).max(128), z.string().min(1).max(64))
    .refine((value) => Object.keys(value).length <= 200, {message: 'too many source versions'}),
})

// A revision record wraps the engine's immutable snapshot with installation
// identity, dataset pinning and the server-computed F11 ranking. The snapshot
// itself is validated by the engine, not duplicated here as a Zod shape.
export const revisionRecordSchema = z.strictObject({
  schemaVersion: z.literal(1),
  kind: z.literal('revision'),
  installationId,
  datasetDigest: digest,
  investigationId: token(128),
  revision: z.number().int().min(1).max(64),
  ranking: z
    .array(
      z.strictObject({
        gapId: token(64),
        impact: z.number().int().min(0).max(2400).nullable(),
        shipped: z.number().int().min(0).max(2400).nullable(),
      })
    )
    .max(10_000),
  snapshot: z.unknown(),
  integrity: digest,
})

const actionIdentity = z.string().regex(/^ACT-[a-f0-9]{16}$/)
const correlationId = z.string().regex(/^recalliq-[a-f0-9]{16}$/)
const previewToken = z.string().regex(/^[a-f0-9]{48}$/)
const claimId = z.string().regex(/^[a-f0-9]{32}$/)
const adfBlock = z.strictObject({
  kind: z.enum(['heading', 'paragraph', 'bullet']),
  text: boundedText(2000),
})
const labels = z.array(token(255)).min(1).max(10)

// Immutable preview, reservation and result records. Each carries installation
// identity, canonical action identity and an integrity checksum; none is ever
// overwritten.
export const previewRecordSchema = z.strictObject({
  schemaVersion: z.literal(1),
  kind: z.literal('preview'),
  installationId,
  token: previewToken,
  accountId: z.string().min(1).max(128),
  action,
  investigationId: token(128),
  revision,
  projectId: token(64),
  projectKey,
  issueTypeId: token(64),
  issueTypeName: z.string().min(1).max(256),
  actionIdentity,
  correlationId,
  summary: boundedText(255),
  blocks: z.array(adfBlock).min(1).max(200),
  description: z.unknown(),
  bodyText: boundedText(20000),
  labels,
  createdAt: iso,
  expiresAt: iso,
  reconcileOnly: z.boolean(),
  integrity: digest,
})

export const actionReservationSchema = z.strictObject({
  schemaVersion: z.literal(1),
  kind: z.literal('action'),
  installationId,
  actionIdentity,
  correlationId,
  action,
  investigationId: token(128),
  revision,
  projectId: token(64),
  projectKey,
  issueTypeId: token(64),
  issueTypeName: z.string().min(1).max(256),
  summary: boundedText(255),
  descriptionDigest: digest,
  labels,
  claimId,
  accountId: z.string().min(1).max(128),
  at: iso,
  integrity: digest,
})

export const actionResultSchema = z.strictObject({
  schemaVersion: z.literal(1),
  kind: z.literal('result'),
  installationId,
  actionIdentity,
  correlationId,
  issueId: token(64),
  issueKey,
  issueTypeId: token(64),
  projectId: token(64),
  projectKey,
  summary: boundedText(255),
  labels,
  status: z.enum(['created', 'verified']),
  at: iso,
  integrity: digest,
})

export type ConfigRecord = z.infer<typeof configRecordSchema>
export type DataRecord = z.infer<typeof dataRecordSchema>
export type PreviewRecord = z.infer<typeof previewRecordSchema> & {description: unknown}
export type ActionReservation = z.infer<typeof actionReservationSchema>
export type ActionResult = z.infer<typeof actionResultSchema>
