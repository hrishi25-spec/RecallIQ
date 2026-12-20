import type {Config, Source} from '../shared/contracts'
import {ConfluenceError, type ConfluenceAdapter} from './confluence'
import {documentaryExpectations} from './demo'
import {DocumentError, parseStructuredDocument, type StructuredDocument} from './documents'
import {isConsentRequired} from './http'
import {JiraError, type JiraAdapter} from './jira'

// Synthetic and live data are independent of whether a record is evidence.
// A physical record can be verified evidence while still being fixture data;
// documentary material is context and never establishes installation.
export type SourceMode = 'live' | 'fixture'
export type EvidenceClass = 'verified' | 'unresolved' | 'contextual'

export function classifySource(source: Pick<Source, 'kind' | 'status'>): EvidenceClass {
  if (source.kind !== 'physical') return 'contextual'
  return source.status === 'verified' ? 'verified' : 'unresolved'
}

export function partIdEquals(left: string, right: string): boolean {
  return left === right
}

// Exact part-token equality. Boundaries include every character supported by
// part identifiers, so BC-BOLT never matches BC-BOLT-2, BC-BOLT.2 or BC-BOLT:2.
export function partTokenMatches(text: string, partId: string): boolean {
  if (!partId) return false
  const escaped = partId.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  return new RegExp(`(^|[^A-Za-z0-9_.:-])${escaped}(?![A-Za-z0-9_.:-])`).test(text)
}

export type EvidenceSlot = 'defect' | 'sop' | 'deviation' | 'change'
export type EvidenceReason =
  | 'forbidden'
  | 'not_found'
  | 'rate_limited'
  | 'unavailable'
  | 'identity'
  | 'document'
  | 'dataset'
  | 'ambiguous'
  | 'anchor'
  | 'truncated'
export type EvidenceIssue = {slot: EvidenceSlot; state: 'unavailable' | 'invalid'; reason: EvidenceReason}
export type DefectIdentity = {key: string; projectId: string | null; projectKey: string}
export type LiveEvidence = {
  sources: Source[]
  issues: EvidenceIssue[]
  warnings: string[]
  jira: 'live' | 'unavailable'
  confluence: 'live' | 'partial' | 'unavailable'
  defect: DefectIdentity | null
}
// The store is read through its validated interface; corrupted records throw
// instead of being treated as an empty installation.
export type StoredConfigReader = {readConfig(): Promise<{mapping: Config} | null>}
export type EvidenceService = {
  retrieve(config: Config): Promise<LiveEvidence>
  retrieveStored(store: StoredConfigReader): Promise<LiveEvidence | null>
}

const PAGE_SLOTS = ['sop', 'deviation', 'change'] as const
const EXPECTATIONS = documentaryExpectations()
const APPROVAL_WARNING =
  'A configured document claims approval without complete approval metadata; it is treated as unapproved.'

class InvalidEvidence extends Error {
  readonly reason: 'identity' | 'document' | 'dataset' | 'anchor' | 'truncated'

  constructor(reason: 'identity' | 'document' | 'dataset' | 'anchor' | 'truncated') {
    super(reason)
    this.name = 'InvalidEvidence'
    this.reason = reason
  }
}

// Reads only the configured records, as the invoking user, and normalizes the
// valid ones into the canonical Source contract. A failed source is reported,
// never replaced with fixture content or another record.
export function createEvidenceService(deps: {jira: JiraAdapter; confluence: ConfluenceAdapter}): EvidenceService {
  async function retrieve(config: Config): Promise<LiveEvidence> {
    const entries: Array<{slot: EvidenceSlot; source: Source}> = []
    const issues: EvidenceIssue[] = []
    const warnings: string[] = []
    let partId: string | null = null
    let defect: DefectIdentity | null = null

    try {
      const issue = await deps.jira.getIssue(config.defectKey)
      if (issue.key !== config.defectKey || issue.projectKey !== config.projectKey) {
        throw new InvalidEvidence('identity')
      }
      defect = {key: issue.key, projectId: issue.projectId, projectKey: issue.projectKey}
      if (!issue.descriptionComplete) throw new InvalidEvidence('truncated')
      const document = parseStructuredDocument(issue.description)
      if (document.kind !== null && document.kind !== 'defect') throw new InvalidEvidence('document')
      if (document.datasetVersion !== config.datasetVersion) throw new InvalidEvidence('dataset')
      validateExpectedDocument('defect', document)
      partId = document.partId
      entries.push({
        slot: 'defect',
        source: toSource('defect', document, issue.key, issue.version),
      })
      if (document.approvalDowngraded) warnings.push(APPROVAL_WARNING)
    } catch (error) {
      if (isConsentRequired(error)) throw error
      issues.push(issueFor(error, 'defect', 'jira'))
    }

    for (const slot of PAGE_SLOTS) {
      const pageId = config.pageRefs[slot]
      if (!pageId) continue
      try {
        const page = await deps.confluence.getPage(pageId)
        if (page.id !== pageId) throw new InvalidEvidence('identity')
        if (!page.complete) throw new InvalidEvidence('truncated')
        const document = parseStructuredDocument(page.text)
        if (document.kind !== slot) throw new InvalidEvidence('document')
        if (document.datasetVersion !== config.datasetVersion) throw new InvalidEvidence('dataset')
        // An approval for another lot stays relevant context, but a record
        // for another part is not evidence about this investigation.
        if (partId === null) throw new InvalidEvidence('anchor')
        if (!partIdEquals(document.partId, partId)) throw new InvalidEvidence('identity')
        validateExpectedDocument(slot, document)
        entries.push({slot, source: toSource(slot, document, page.id, String(page.version))})
        if (document.approvalDowngraded) warnings.push(APPROVAL_WARNING)
      } catch (error) {
        if (isConsentRequired(error)) throw error
        issues.push(issueFor(error, slot, 'confluence'))
      }
    }

    const counts = new Map<string, number>()
    for (const entry of entries) counts.set(entry.source.id, (counts.get(entry.source.id) ?? 0) + 1)
    const sources: Source[] = []
    for (const entry of entries) {
      if ((counts.get(entry.source.id) ?? 0) > 1) {
        issues.push({slot: entry.slot, state: 'invalid', reason: 'ambiguous'})
      } else {
        sources.push(entry.source)
      }
    }

    const uniqueIssues = [
      ...new Map(issues.map((issue) => [`${issue.slot}:${issue.state}:${issue.reason}`, issue])).values(),
    ]
    const configuredPages = PAGE_SLOTS.filter((slot) => config.pageRefs[slot]).length
    const availablePages = sources.filter((source) => source.kind !== 'defect').length
    return {
      sources,
      issues: uniqueIssues,
      warnings: [...new Set([...warnings, ...warningsFor(uniqueIssues)])],
      defect,
      jira: sources.some((source) => source.kind === 'defect') ? 'live' : 'unavailable',
      confluence:
        configuredPages === 0
          ? 'unavailable'
          : availablePages === configuredPages
            ? 'live'
            : availablePages > 0
              ? 'partial'
              : 'unavailable',
    }
  }

  return {
    retrieve,
    async retrieveStored(store) {
      const record = await store.readConfig()
      return record ? retrieve(record.mapping) : null
    },
  }
}

// Logical identities are fixed by fixture v1; manufacturing context is
// derived in demo.ts. A record that claims a known id with another supplier,
// lot, assembly or batch is a conflicting identity, not usable evidence.
function validateExpectedDocument(slot: EvidenceSlot, document: StructuredDocument): void {
  const expected = EXPECTATIONS.get(document.recordId)
  if (!expected || expected.kind !== slot) throw new InvalidEvidence('identity')
  if (!partIdEquals(document.partId, expected.partId)) throw new InvalidEvidence('identity')
  if (expected.supplierId !== null && document.supplierId !== expected.supplierId) throw new InvalidEvidence('identity')
  if (expected.lotId !== null && document.lotId !== expected.lotId) throw new InvalidEvidence('identity')
  if (expected.assemblyId !== null && document.assemblyId !== expected.assemblyId) throw new InvalidEvidence('identity')
  if (expected.batchId !== null && document.batchId !== expected.batchId) throw new InvalidEvidence('identity')
}

// `id` is the logical record id and stays compatible with the frozen Source
// contract. Fixture and live records can share it, so downstream provenance
// keys must include the mode (or the validated sourceId), never the id alone.
// `url` is deliberately omitted: a future UI builds links from trusted site
// context plus the validated sourceId, never from document-supplied text.
function toSource(
  slot: EvidenceSlot,
  document: StructuredDocument,
  sourceId: string,
  version: string
): Source {
  return {
    id: document.recordId,
    kind: slot,
    mode: 'live',
    sourceId,
    version,
    partId: document.partId,
    ...(document.lotId ? {lotId: document.lotId} : {}),
    claim: document.claim,
    status: document.status,
    ...(document.approval ? {approval: {by: document.approval.by, at: document.approval.at}} : {}),
    ...(document.effective ? {effective: [document.effective[0], document.effective[1]]} : {}),
  }
}

function issueFor(error: unknown, slot: EvidenceSlot, product: 'jira' | 'confluence'): EvidenceIssue {
  if (error instanceof InvalidEvidence) return {slot, state: 'invalid', reason: error.reason}
  if (error instanceof DocumentError) return {slot, state: 'invalid', reason: 'document'}
  const kind =
    product === 'jira' && error instanceof JiraError
      ? error.kind
      : product === 'confluence' && error instanceof ConfluenceError
        ? error.kind
        : null
  switch (kind) {
    case 'forbidden':
      return {slot, state: 'unavailable', reason: 'forbidden'}
    case 'not_found':
      return {slot, state: 'unavailable', reason: 'not_found'}
    case 'rate_limited':
      return {slot, state: 'unavailable', reason: 'rate_limited'}
    case 'invalid':
      return {slot, state: 'invalid', reason: 'identity'}
    default:
      return {slot, state: 'unavailable', reason: 'unavailable'}
  }
}

function warningsFor(issues: EvidenceIssue[]): string[] {
  const warnings: string[] = []
  if (issues.some((issue) => issue.slot === 'defect')) {
    warnings.push('The configured Jira defect is unavailable or does not contain valid TraceRivet evidence.')
  }
  if (issues.some((issue) => issue.slot !== 'defect')) {
    warnings.push('One or more configured Confluence records are unavailable or do not contain valid TraceRivet evidence.')
  }
  if (issues.some((issue) => issue.reason === 'dataset')) {
    warnings.push('Configured records must use the configured dataset version.')
  }
  if (issues.some((issue) => issue.reason === 'identity')) {
    warnings.push('Configured records must match the investigated part and their source identity.')
  }
  if (issues.some((issue) => issue.reason === 'ambiguous')) {
    warnings.push('Configured records contain duplicate TraceRivet record IDs.')
  }
  if (issues.some((issue) => issue.reason === 'anchor')) {
    warnings.push('Configured Confluence records could not be matched because the Jira defect is unavailable.')
  }
  if (issues.some((issue) => issue.reason === 'truncated')) {
    warnings.push('One or more configured records exceed safe evidence limits and were not accepted.')
  }
  return warnings
}
