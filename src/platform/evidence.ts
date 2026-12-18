import type {Source} from '../shared/contracts'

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
