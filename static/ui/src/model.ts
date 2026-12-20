import type {Batch, Counts, Diff, Failure, Gap, Snapshot, Source} from '../../../src/shared/contracts'
import type {BatchFilter, ExposureFilter} from './types'

export const STATES = ['C', 'U', 'X'] as const
export const LOCATIONS = ['shipped', 'warehouse', 'unknown'] as const
export const STATE_LABEL: Record<(typeof STATES)[number], string> = {
  C: 'Confirmed',
  U: 'Potential',
  X: 'Excluded',
}
export const STATE_MARK: Record<(typeof STATES)[number], string> = {C: '◆', U: '▲', X: '▬'}
export const LOCATION_LABEL: Record<(typeof LOCATIONS)[number], string> = {
  shipped: 'Shipped',
  warehouse: 'Warehouse',
  unknown: 'Unknown',
}

export function emptyCounts(): Counts {
  return Object.fromEntries(
    STATES.map((state) => [state, Object.fromEntries(LOCATIONS.map((location) => [location, 0]))])
  ) as Counts
}

export function stateTotal(counts: Counts, state: keyof Counts): number {
  return counts[state].shipped + counts[state].warehouse + counts[state].unknown
}

export function locationTotal(counts: Counts, location: keyof Counts['C']): number {
  return STATES.reduce((sum, state) => sum + counts[state][location], 0)
}

export function populationTotal(counts: Counts): number {
  return STATES.reduce((sum, state) => sum + stateTotal(counts, state), 0)
}

export function scopeTotal(counts: Counts): number {
  return stateTotal(counts, 'C') + stateTotal(counts, 'U')
}

export function scopeLocation(counts: Counts, location: keyof Counts['C']): number {
  return counts.C[location] + counts.U[location]
}

export function share(value: number, total: number): string {
  if (!Number.isFinite(value) || !Number.isFinite(total) || total <= 0) return '—'
  return `${((value / total) * 100).toFixed(1)}%`
}

export function formatNumber(value: number): string {
  return Number.isFinite(value) ? value.toLocaleString('en-US') : '—'
}

export function formatDelta(value: number): string {
  if (value === 0) return '0'
  return `${value > 0 ? '+' : '−'}${formatNumber(Math.abs(value))}`
}

export function batchExposure(batch: Batch): ExposureFilter {
  if (stateTotal(batch.counts, 'C') > 0) return 'C'
  if (stateTotal(batch.counts, 'U') > 0) return 'U'
  return 'X'
}

export function filterBatches(batches: readonly Batch[], filter: BatchFilter): Batch[] {
  const query = filter.query.trim().toLowerCase()
  return batches.filter((batch) => {
    if (filter.exposure !== 'all' && batchExposure(batch) !== filter.exposure) return false
    if (filter.location !== 'all' && locationTotal(batch.counts, filter.location) === 0) return false
    if (query && !batch.batchId.toLowerCase().includes(query)) return false
    return true
  })
}

export function gapUnits(gap: Gap): number {
  return gap.impact ?? 0
}

export function rankedGaps(snapshot: Snapshot): Gap[] {
  // The backend already returns gaps in canonical ranking order. Keep it.
  return snapshot.gaps
}

export function findGap(snapshot: Snapshot, gapId: string | null): Gap | null {
  if (!gapId) return null
  return snapshot.gaps.find((gap) => gap.gapId === gapId) ?? null
}

export function findBatch(snapshot: Snapshot, batchId: string | null): Batch | null {
  if (!batchId) return null
  return snapshot.batches.find((batch) => batch.batchId === batchId) ?? null
}

export type SourceGroup = {
  kind: Source['kind']
  label: string
  sources: Source[]
}

const SOURCE_ORDER: {kind: Source['kind']; label: string}[] = [
  {kind: 'defect', label: 'Jira defects'},
  {kind: 'sop', label: 'SOPs'},
  {kind: 'deviation', label: 'Deviations'},
  {kind: 'change', label: 'Change orders'},
  {kind: 'physical', label: 'Physical records'},
]

// Only validated http(s) links without embedded credentials are rendered as
// links. The backend supplies no document body here, so nothing private can be
// copied into the page.
export function safeUrl(value: string | undefined): string | null {
  if (!value) return null
  try {
    const url = new URL(value)
    if (url.protocol !== 'https:' && url.protocol !== 'http:') return null
    if (url.username || url.password) return null
    return url.toString()
  } catch {
    return null
  }
}

export function groupSources(sources: readonly Source[]): SourceGroup[] {
  return SOURCE_ORDER.map(({kind, label}) => ({
    kind,
    label,
    sources: sources.filter((source) => source.kind === kind).sort((left, right) => left.id.localeCompare(right.id)),
  })).filter((group) => group.sources.length > 0)
}

export function parseTraceNode(node: string): {kind: string; values: string[]} {
  const separator = node.indexOf(':')
  if (separator < 0) return {kind: node, values: []}
  const kind = node.slice(0, separator)
  try {
    const parsed = JSON.parse(node.slice(separator + 1))
    if (Array.isArray(parsed)) return {kind, values: parsed.map(String)}
    return {kind, values: [String(parsed)]}
  } catch {
    return {kind, values: [node.slice(separator + 1)]}
  }
}

export function traceNodeLabel(node: string): string {
  const {kind, values} = parseTraceNode(node)
  if (kind === 'unit') return values[0] ?? 'Unit'
  if (kind === 'assembly') return values[0] ?? 'Assembly'
  if (kind === 'lot') return values.join(' / ')
  return values.join(' / ') || kind
}

export type CountDelta = {state: (typeof STATES)[number]; location: (typeof LOCATIONS)[number]; before: number; after: number; delta: number}

export function countDeltas(diff: Diff): CountDelta[] {
  const result: CountDelta[] = []
  for (const state of STATES) {
    for (const location of LOCATIONS) {
      const before = diff.before[state][location]
      const after = diff.after[state][location]
      if (before !== after) result.push({state, location, before, after, delta: after - before})
    }
  }
  return result
}

export function scopeDelta(diff: Diff): number {
  return scopeTotal(diff.after) - scopeTotal(diff.before)
}

// Monotonic request ticket. Only the newest ticket may publish state, so a
// rapid lot, batch or outcome change can never show an older async result.
export function createLatest() {
  let current = 0
  return {
    begin(): number {
      current += 1
      return current
    },
    isCurrent(ticket: number): boolean {
      return ticket === current
    },
  }
}

export const FAILURE_TEXT: Record<Failure, string> = {
  INVALID_INPUT: 'The request was not valid.',
  UNKNOWN_LOT: 'No records match that supplier, part and lot.',
  AMBIGUOUS: 'More than one record matches that lot identifier.',
  INCOMPLETE_SCOPE: 'A complete registered population could not be established.',
  FORBIDDEN: 'You do not have access to this content.',
  STALE_REVISION: 'The investigation changed. Reload the latest revision.',
  SOURCE_UNAVAILABLE: 'A configured source is temporarily unavailable.',
  WRITE_UNKNOWN: 'The write outcome is unknown. Reconcile before retrying.',
  NOT_READY: 'TraceRivet setup is not complete.',
  INTERNAL: 'TraceRivet could not complete the request.',
}

export function clearsResult(code: Failure): boolean {
  return code === 'INVALID_INPUT' || code === 'UNKNOWN_LOT' || code === 'AMBIGUOUS' || code === 'FORBIDDEN'
}

export type StatusPhase = 'loading' | 'ready' | 'failed'

// One predicate for the parent and the action dialog: a pending simulation is
// as write-blocking as a completed one, and unverified status blocks writes.
export function actionWritesBlocked(input: {
  simulation: boolean
  busy: string | null
  statusPhase: StatusPhase
}): boolean {
  return input.simulation || input.busy === 'simulate' || input.statusPhase !== 'ready'
}
