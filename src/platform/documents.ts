// Structured evidence fields embedded in Jira descriptions and Confluence
// pages. Only exact "Label: value" lines are recognized; prose, authorship and
// timestamps never become approval metadata.

export type DocumentKind = 'defect' | 'sop' | 'deviation' | 'change'

export type DocumentProblem =
  | 'missing-field'
  | 'malformed-field'
  | 'conflicting-field'
  | 'invalid-date'
  | 'invalid-window'

export class DocumentError extends Error {
  readonly problem: DocumentProblem
  readonly field: string

  constructor(problem: DocumentProblem, field: string) {
    super(`${problem}:${field}`)
    this.name = 'DocumentError'
    this.problem = problem
    this.field = field
  }
}

export type StructuredDocument = {
  recordId: string
  datasetVersion: string
  kind: DocumentKind | null
  partId: string
  supplierId: string | null
  lotId: string | null
  assemblyId: string | null
  batchId: string | null
  status: string
  claim: string
  approval: {by: string; at: string} | null
  effective: [string, string] | null
  approvalDowngraded: boolean
}

type Fields = {
  recordId: string
  datasetVersion: string
  kind: string
  partId: string
  supplierId: string
  lotId: string
  assemblyId: string
  batchId: string
  status: string
  approverId: string
  approvedAt: string
  effectiveFrom: string
  effectiveUntil: string
  claim: string
}

const FIELD_BY_LABEL: Record<string, keyof Fields> = {
  'record id': 'recordId',
  'dataset version': 'datasetVersion',
  kind: 'kind',
  'part id': 'partId',
  'supplier id': 'supplierId',
  'lot id': 'lotId',
  'assembly id': 'assemblyId',
  'batch id': 'batchId',
  status: 'status',
  'approver id': 'approverId',
  'approved at': 'approvedAt',
  'effective from': 'effectiveFrom',
  'effective until': 'effectiveUntil',
  claim: 'claim',
}

const KINDS = new Set<DocumentKind>(['defect', 'sop', 'deviation', 'change'])
const CONTROL = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/
const IDENTIFIER = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,63}$/
const RECORD_ID = /^[A-Z]{2,4}-\d{1,4}(?:-[A-Z0-9]{1,8})?$/
const DATASET_VERSION = /^v\d{1,4}$/
const STATUS = /^[a-z][a-z-]{0,31}$/
const INSTANT = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(?:\.(\d{1,3}))?Z$/
const MAX_VALUE = 256
const MAX_CLAIM = 2000

export function parseStructuredDocument(text: string): StructuredDocument {
  const values: Partial<Record<keyof Fields, string>> = {}
  for (const line of text.split(/\r?\n/)) {
    const match = /^\s*(?:[-*]\s+)?([A-Za-z][A-Za-z ]{0,40}?)\s*:\s*(.*?)\s*$/.exec(line)
    if (!match) continue
    const field = FIELD_BY_LABEL[match[1].toLowerCase().replace(/\s+/g, ' ')]
    if (!field) continue
    const value = match[2]
    if (value.length > (field === 'claim' ? MAX_CLAIM : MAX_VALUE) || CONTROL.test(value)) {
      throw new DocumentError('malformed-field', field)
    }
    const existing = values[field]
    if (existing !== undefined && existing !== value) throw new DocumentError('conflicting-field', field)
    values[field] = value
  }

  const recordId = required(values, 'recordId')
  if (!RECORD_ID.test(recordId)) throw new DocumentError('malformed-field', 'recordId')
  const datasetVersion = required(values, 'datasetVersion')
  if (!DATASET_VERSION.test(datasetVersion)) throw new DocumentError('malformed-field', 'datasetVersion')
  const partId = identifier(required(values, 'partId'), 'partId')
  const claim = required(values, 'claim')
  if (claim.length > MAX_CLAIM) throw new DocumentError('malformed-field', 'claim')

  let kind: DocumentKind | null = null
  const rawKind = optional(values, 'kind')
  if (rawKind !== null) {
    const normalized = rawKind.toLowerCase()
    if (!KINDS.has(normalized as DocumentKind)) throw new DocumentError('malformed-field', 'kind')
    kind = normalized as DocumentKind
  }

  let status = required(values, 'status').toLowerCase()
  if (!STATUS.test(status)) throw new DocumentError('malformed-field', 'status')

  let approval: StructuredDocument['approval'] = null
  let approvalDowngraded = false
  const approverRaw = optional(values, 'approverId')
  const approvedAt = optional(values, 'approvedAt')
  if (approverRaw !== null && approvedAt !== null) {
    instant(approvedAt, 'approvedAt')
    approval = {by: approverIdentity(approverRaw), at: approvedAt}
  }
  if (status === 'approved') {
    if (!approval) {
      status = 'recorded'
      approvalDowngraded = true
    }
  } else {
    approval = null
  }

  let effective: StructuredDocument['effective'] = null
  const effectiveFrom = optional(values, 'effectiveFrom')
  const effectiveUntil = optional(values, 'effectiveUntil')
  if (effectiveFrom !== null || effectiveUntil !== null) {
    if (effectiveFrom === null || effectiveUntil === null) throw new DocumentError('invalid-window', 'effective')
    const from = instant(effectiveFrom, 'effectiveFrom')
    const until = instant(effectiveUntil, 'effectiveUntil')
    if (from >= until) throw new DocumentError('invalid-window', 'effective')
    effective = [effectiveFrom, effectiveUntil]
  }

  return {
    recordId,
    datasetVersion,
    kind,
    partId,
    supplierId: optionalIdentifier(values, 'supplierId'),
    lotId: optionalIdentifier(values, 'lotId'),
    assemblyId: optionalIdentifier(values, 'assemblyId'),
    batchId: optionalIdentifier(values, 'batchId'),
    status,
    claim,
    approval,
    effective,
    approvalDowngraded,
  }
}

function required(values: Partial<Record<keyof Fields, string>>, field: keyof Fields): string {
  const value = optional(values, field)
  if (value === null) throw new DocumentError('missing-field', field)
  return value
}

function optional(values: Partial<Record<keyof Fields, string>>, field: keyof Fields): string | null {
  const value = values[field]?.trim()
  return value ? value : null
}

function optionalIdentifier(values: Partial<Record<keyof Fields, string>>, field: keyof Fields): string | null {
  const value = optional(values, field)
  return value === null ? null : identifier(value, field)
}

function identifier(value: string, field: string): string {
  if (!IDENTIFIER.test(value)) throw new DocumentError('malformed-field', field)
  return value
}

// The demo page carries an explicit parenthetical descriptor after the
// approver id, for example "QA-01 (fictional fixture identity)". The leading
// token is the identity; the annotation is not part of it.
function approverIdentity(value: string): string {
  const match = /^([A-Za-z0-9][A-Za-z0-9._:-]{0,63})(?:\s+\([^()\r\n]{1,128}\))?$/.exec(value)
  if (!match) throw new DocumentError('malformed-field', 'approverId')
  return match[1]
}

function instant(value: string, field: string): number {
  const match = INSTANT.exec(value)
  if (!match) throw new DocumentError('invalid-date', field)
  const year = Number(match[1])
  const month = Number(match[2])
  const day = Number(match[3])
  const hour = Number(match[4])
  const minute = Number(match[5])
  const second = Number(match[6])
  const fraction = match[7] ? Number(match[7].padEnd(3, '0')) : 0
  const ms = Date.UTC(year, month - 1, day, hour, minute, second, fraction)
  const date = new Date(ms)
  if (
    date.getUTCFullYear() !== year ||
    date.getUTCMonth() !== month - 1 ||
    date.getUTCDate() !== day ||
    date.getUTCHours() !== hour ||
    date.getUTCMinutes() !== minute ||
    date.getUTCSeconds() !== second
  ) {
    throw new DocumentError('invalid-date', field)
  }
  return ms
}
