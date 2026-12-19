import type {Batch, Counts, Dataset, Diff, Location, Lot, State} from '../shared/contracts.ts'
import {
  classifyPrepared,
  prepare,
  RULE_VERSION,
} from './classify.ts'
import {EngineError, StaleRevisionError} from './errors.ts'
import {unitId} from './population.ts'
import type {Classification, GapModel, UnitClassification, UnitId} from './types.ts'
import {linkedPhysicalSources} from './validate.ts'

export type DecodedUnitState = {
  batchId: string
  state: State
  location: Location
}

export type CompactUnitState = {
  first: number
  last: number
  batchId: string
  state: State
  location: Location
}

export type RevisionMeta = {
  investigationId: string
  revision: number
  parent: number | null
  at: string
  reviewerId: string | null
  reason: string
  sourceVersions?: Readonly<Record<string, string>>
}

// Engine-local immutable persisted representation. It is deliberately separate
// from the frozen shared Snapshot wire contract.
export type RevisionSnapshot = {
  readonly investigationId: string
  readonly revision: number
  readonly parent: number | null
  readonly lot: Lot
  readonly datasetVersion: string
  readonly expectedUnits: number
  readonly ruleVersion: string
  readonly sourceVersions: Readonly<Record<string, string>>
  readonly reviewerId: string | null
  readonly at: string
  readonly reason: string
  readonly counts: Counts
  readonly batches: readonly Batch[]
  readonly gaps: readonly GapModel[]
  readonly units: readonly CompactUnitState[]
  readonly activeRecordIds: readonly string[]
  readonly supersededRecordIds: readonly string[]
  readonly overlay: readonly string[]
}

export type VerifiedEvidenceRequest = {
  investigationId: string
  expectedRevision: number
  subjectId: string
  candidateId: string
  reason: string
  confirmed: true
  reviewerId: string
  at: string
}

export type VerifiedEvidenceResult = {
  snapshot: RevisionSnapshot
  diff: Diff
  previous: RevisionSnapshot
}

const STATES: readonly State[] = ['C', 'U', 'X']
const LOCATIONS: readonly Location[] = ['shipped', 'warehouse', 'unknown']

function emptyCounts(): Counts {
  return Object.fromEntries(
    STATES.map((state) => [state, Object.fromEntries(LOCATIONS.map((location) => [location, 0]))])
  ) as Counts
}

function cloneCounts(counts: Counts): Counts {
  const copy = emptyCounts()
  for (const state of STATES) for (const location of LOCATIONS) copy[state][location] = counts[state][location]
  return copy
}

function parseUnit(id: UnitId): number {
  const match = /^U(\d+)$/.exec(id)
  if (!match) throw new EngineError('INCOMPLETE_SCOPE')
  const value = Number(match[1])
  if (!Number.isSafeInteger(value) || value < 1 || unitId(value) !== id) {
    throw new EngineError('INCOMPLETE_SCOPE')
  }
  return value
}

function sortUnitIds(ids: Iterable<UnitId>): UnitId[] {
  return [...new Set(ids)].sort((left, right) => parseUnit(left) - parseUnit(right))
}

function sameAttributes(left: CompactUnitState, right: CompactUnitState): boolean {
  return (
    left.batchId === right.batchId &&
    left.state === right.state &&
    left.location === right.location
  )
}

function validState(state: unknown): state is State {
  return state === 'C' || state === 'U' || state === 'X'
}

function validLocation(location: unknown): location is Location {
  return location === 'shipped' || location === 'warehouse' || location === 'unknown'
}

function validTimestamp(value: unknown): value is string {
  return (
    typeof value === 'string' &&
    /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{3})?Z$/.test(value) &&
    Number.isFinite(Date.parse(value))
  )
}

function assertRevisionMetadata(record: {
  investigationId: string
  revision: number
  parent: number | null
  at: string
  reviewerId: string | null
  reason: string
}): string {
  if (
    typeof record.investigationId !== 'string' ||
    !record.investigationId ||
    !Number.isSafeInteger(record.revision) ||
    record.revision < 1 ||
    (record.revision === 1 ? record.parent !== null : record.parent !== record.revision - 1) ||
    !validTimestamp(record.at) ||
    (record.reviewerId !== null &&
      (typeof record.reviewerId !== 'string' || !record.reviewerId)) ||
    (record.revision > 1 && record.reviewerId === null) ||
    typeof record.reason !== 'string'
  ) {
    throw new EngineError('INVALID_INPUT')
  }
  const reason = record.reason.trim()
  if (!reason || reason.length > 500) throw new EngineError('INVALID_INPUT')
  return reason
}

function assertLot(lot: Lot, datasetVersion: string): void {
  if (
    !lot ||
    typeof lot.supplierId !== 'string' ||
    !lot.supplierId ||
    typeof lot.partId !== 'string' ||
    !lot.partId ||
    typeof lot.lotId !== 'string' ||
    !lot.lotId ||
    lot.lotId !== lot.lotId.trim() ||
    typeof lot.datasetVersion !== 'string' ||
    !lot.datasetVersion ||
    lot.datasetVersion !== datasetVersion
  ) {
    throw new EngineError('INVALID_INPUT')
  }
}

export function encodeUnitStates(
  units: ReadonlyMap<UnitId, Pick<UnitClassification, 'batchId' | 'state' | 'location'>>
): readonly CompactUnitState[] {
  const ordered = [...units.entries()]
    .map(([id, unit]) => ({id, n: parseUnit(id), unit}))
    .sort((left, right) => left.n - right.n)
  const intervals: CompactUnitState[] = []
  for (const {n, unit} of ordered) {
    if (!unit.batchId || !validState(unit.state) || !validLocation(unit.location)) {
      throw new EngineError('INVALID_INPUT')
    }
    const next: CompactUnitState = {
      first: n,
      last: n,
      batchId: unit.batchId,
      state: unit.state,
      location: unit.location,
    }
    const current = intervals[intervals.length - 1]
    if (current && current.last + 1 === n && sameAttributes(current, next)) {
      intervals[intervals.length - 1] = {...current, last: n}
    } else {
      intervals.push(next)
    }
  }
  return Object.freeze(intervals.map((interval) => Object.freeze(interval)))
}

export function decodeUnitStates(
  intervals: readonly CompactUnitState[],
  options: {expectedUnits?: number} = {}
): ReadonlyMap<UnitId, DecodedUnitState> {
  const expected = options.expectedUnits
  if (expected !== undefined && (!Number.isSafeInteger(expected) || expected < 1)) {
    throw new EngineError('INVALID_INPUT')
  }
  const ordered = [...intervals].sort((left, right) => left.first - right.first || left.last - right.last)
  const units = new Map<UnitId, DecodedUnitState>()
  let previousLast = 0
  for (const interval of ordered) {
    if (
      !Number.isSafeInteger(interval.first) ||
      !Number.isSafeInteger(interval.last) ||
      interval.first < 1 ||
      interval.first > interval.last ||
      typeof interval.batchId !== 'string' ||
      !interval.batchId ||
      !validState(interval.state) ||
      !validLocation(interval.location)
    ) {
      throw new EngineError('INVALID_INPUT')
    }
    if (interval.first <= previousLast) throw new EngineError('INVALID_INPUT')
    if (expected !== undefined && interval.last > expected) throw new EngineError('INVALID_INPUT')
    previousLast = interval.last
    for (let n = interval.first; n <= interval.last; n++) {
      const id = unitId(n)
      if (units.has(id)) throw new EngineError('INVALID_INPUT')
      units.set(id, {
        batchId: interval.batchId,
        state: interval.state,
        location: interval.location,
      })
    }
  }
  if (expected !== undefined) {
    if (units.size !== expected) throw new EngineError('INCOMPLETE_SCOPE')
    for (let n = 1; n <= expected; n++) {
      if (!units.has(unitId(n))) throw new EngineError('INCOMPLETE_SCOPE')
    }
  }
  return units
}

export function countsFromUnitStates(
  units: ReadonlyMap<UnitId, Pick<UnitClassification, 'state' | 'location'>>
): Counts {
  const counts = emptyCounts()
  for (const unit of units.values()) counts[unit.state][unit.location]++
  return counts
}

function assertCountsMatch(
  counts: Counts,
  units: ReadonlyMap<UnitId, Pick<UnitClassification, 'state' | 'location'>>
): void {
  const actual = countsFromUnitStates(units)
  for (const state of STATES) {
    for (const location of LOCATIONS) {
      if (counts[state][location] !== actual[state][location]) {
        throw new EngineError('INVALID_INPUT')
      }
    }
  }
}

export function sourceVersionsOf(dataset: Dataset): Record<string, string> {
  const entries = dataset.sources
    .map((source) => [source.id, source.version] as const)
    .sort(([left], [right]) => left.localeCompare(right))
  return Object.fromEntries(entries)
}

function assertRecordedSources(
  dataset: Dataset,
  versions: Readonly<Record<string, string>>
): void {
  const byId = new Map(dataset.sources.map((source) => [source.id, source] as const))
  for (const [id, version] of Object.entries(versions)) {
    const source = byId.get(id)
    if (!source) throw new EngineError('INVALID_INPUT')
    // Physical evidence is pinned. Contextual documents may advance without
    // invalidating a historical classification; their recorded version stays.
    if (source.kind === 'physical' && source.version !== version) {
      throw new EngineError('INVALID_INPUT')
    }
  }
}

function assertSourceIntegrity(dataset: Dataset, snapshot: RevisionSnapshot): void {
  assertRecordedSources(dataset, snapshot.sourceVersions)
  const rows = new Map(
    [...dataset.records, ...dataset.candidates].map((row) => [row.id, row] as const)
  )
  for (const id of [...snapshot.activeRecordIds, ...snapshot.supersededRecordIds]) {
    const row = rows.get(id)
    if (!row) throw new EngineError('INVALID_INPUT')
    for (const source of linkedPhysicalSources(dataset, row)) {
      if (
        !(source.id in snapshot.sourceVersions) ||
        snapshot.sourceVersions[source.id] !== source.version
      ) {
        throw new EngineError('INVALID_INPUT')
      }
    }
  }
}

function nextSourceVersions(
  dataset: Dataset,
  previous: RevisionSnapshot
): Record<string, string> {
  const next: Record<string, string> = {...previous.sourceVersions}
  for (const source of [...dataset.sources].sort((left, right) =>
    left.id.localeCompare(right.id)
  )) {
    // New evidence is recorded once. Existing versions are never overwritten:
    // physical drift was already rejected; contextual history stays frozen.
    if (!(source.id in next)) next[source.id] = source.version
  }
  return sortedVersions(next)
}

function sortedVersions(versions: Readonly<Record<string, string>>): Record<string, string> {
  const entries = Object.entries(versions).sort(([left], [right]) => left.localeCompare(right))
  for (const [id, version] of entries) {
    if (!id || typeof version !== 'string' || !version) throw new EngineError('INVALID_INPUT')
  }
  return Object.fromEntries(entries)
}

function deepFreeze<T>(value: T): T {
  if (value && typeof value === 'object' && !Object.isFrozen(value)) {
    Object.freeze(value)
    for (const key of Object.keys(value as Record<string, unknown>)) {
      deepFreeze((value as Record<string, unknown>)[key])
    }
  }
  return value
}

function lotKey(lot: Lot): string {
  return JSON.stringify([lot.supplierId, lot.partId, lot.lotId.trim(), lot.datasetVersion])
}

function evidenceReferences(
  dataset: Dataset,
  classification: Classification
): {
  active: string[]
  superseded: string[]
  overlay: string[]
} {
  const active = new Set<string>()
  const superseded = new Set<string>()
  for (const unit of classification.units.values()) {
    for (const position of unit.positions) {
      for (const id of position.activeRecordIds) active.add(id)
      for (const id of position.supersededRecordIds) superseded.add(id)
    }
  }
  const candidateIds = new Set(dataset.candidates.map((candidate) => candidate.id))
  const overlay = [...active].filter((id) => candidateIds.has(id)).sort()
  return {
    active: [...active].sort(),
    superseded: [...superseded].sort(),
    overlay,
  }
}

export function createRevisionSnapshot(
  dataset: Dataset,
  classification: Classification,
  meta: RevisionMeta
): RevisionSnapshot {
  const reason = assertRevisionMetadata(meta)
  assertLot(classification.query, classification.query.datasetVersion)
  if (dataset.version !== classification.query.datasetVersion) {
    throw new EngineError('INVALID_INPUT')
  }
  if (classification.ruleVersion !== RULE_VERSION) throw new EngineError('INVALID_INPUT')

  const units = encodeUnitStates(classification.units)
  const decoded = decodeUnitStates(units, {expectedUnits: dataset.expected})
  assertCountsMatch(classification.counts, decoded)
  const references = evidenceReferences(dataset, classification)
  const sourceVersions = sortedVersions(meta.sourceVersions ?? sourceVersionsOf(dataset))
  assertRecordedSources(dataset, sourceVersions)

  const snapshot: RevisionSnapshot = {
    investigationId: meta.investigationId,
    revision: meta.revision,
    parent: meta.parent,
    lot: {...classification.query},
    datasetVersion: classification.query.datasetVersion,
    expectedUnits: dataset.expected,
    ruleVersion: classification.ruleVersion,
    sourceVersions,
    reviewerId: meta.reviewerId,
    at: meta.at,
    reason,
    counts: cloneCounts(classification.counts),
    batches: structuredClone(classification.batches),
    gaps: structuredClone(classification.gaps),
    units,
    activeRecordIds: references.active,
    supersededRecordIds: references.superseded,
    overlay: references.overlay,
  }
  assertSourceIntegrity(dataset, snapshot)
  return deepFreeze(snapshot)
}

function assertSnapshot(snapshot: RevisionSnapshot): ReadonlyMap<UnitId, DecodedUnitState> {
  if (
    !snapshot ||
    !Number.isSafeInteger(snapshot.expectedUnits) ||
    snapshot.expectedUnits < 1 ||
    snapshot.ruleVersion !== RULE_VERSION ||
    typeof snapshot.datasetVersion !== 'string' ||
    !snapshot.datasetVersion
  ) {
    throw new EngineError('INVALID_INPUT')
  }
  assertRevisionMetadata(snapshot)
  assertLot(snapshot.lot, snapshot.datasetVersion)
  sortedVersions(snapshot.sourceVersions)
  const units = decodeUnitStates(snapshot.units, {expectedUnits: snapshot.expectedUnits})
  assertCountsMatch(snapshot.counts, units)
  return units
}

function assertSnapshotSummaries(
  snapshot: RevisionSnapshot,
  units: ReadonlyMap<UnitId, DecodedUnitState>
): void {
  if (!Array.isArray(snapshot.batches) || !Array.isArray(snapshot.gaps)) {
    throw new EngineError('INVALID_INPUT')
  }
  const expectedBatches = new Map<string, {counts: Counts; total: number}>()
  for (const unit of units.values()) {
    const entry = expectedBatches.get(unit.batchId) ?? {counts: emptyCounts(), total: 0}
    entry.counts[unit.state][unit.location]++
    entry.total++
    expectedBatches.set(unit.batchId, entry)
  }

  const seenBatches = new Set<string>()
  for (const batch of snapshot.batches as readonly Batch[]) {
    if (
      !batch ||
      typeof batch.batchId !== 'string' ||
      !batch.batchId ||
      seenBatches.has(batch.batchId) ||
      !Array.isArray(batch.destinations)
    ) {
      throw new EngineError('INVALID_INPUT')
    }
    seenBatches.add(batch.batchId)
    const expected = expectedBatches.get(batch.batchId)
    if (!expected) throw new EngineError('INVALID_INPUT')
    if (canonicalJson(batch.counts) !== canonicalJson(expected.counts)) {
      throw new EngineError('INVALID_INPUT')
    }
    const destinationCounts = emptyCounts()
    let destinationUnits = 0
    for (const destination of batch.destinations) {
      if (
        !destination ||
        typeof destination.id !== 'string' ||
        !destination.id ||
        typeof destination.destinationId !== 'string' ||
        !destination.destinationId ||
        !validState(destination.state) ||
        !validLocation(destination.location) ||
        !Number.isSafeInteger(destination.units) ||
        destination.units < 1
      ) {
        throw new EngineError('INVALID_INPUT')
      }
      destinationCounts[destination.state][destination.location] += destination.units
      destinationUnits += destination.units
    }
    if (
      destinationUnits !== expected.total ||
      canonicalJson(destinationCounts) !== canonicalJson(expected.counts)
    ) {
      throw new EngineError('INVALID_INPUT')
    }
  }
  if (seenBatches.size !== expectedBatches.size) throw new EngineError('INVALID_INPUT')

  const gapIds = new Set<string>()
  const subjectIds = new Set<string>()
  const subjectKeys = new Set<string>()
  const coveredUnits = new Set<UnitId>()
  for (const gap of snapshot.gaps as readonly GapModel[]) {
    if (
      !gap ||
      typeof gap.gapId !== 'string' ||
      !gap.gapId ||
      gapIds.has(gap.gapId) ||
      typeof gap.subjectId !== 'string' ||
      !gap.subjectId ||
      subjectIds.has(gap.subjectId) ||
      typeof gap.batchId !== 'string' ||
      !expectedBatches.has(gap.batchId) ||
      typeof gap.position !== 'string' ||
      !gap.position ||
      typeof gap.question !== 'string' ||
      !gap.question ||
      typeof gap.team !== 'string' ||
      !gap.team ||
      typeof gap.required !== 'string' ||
      !gap.required ||
      !Array.isArray(gap.options) ||
      gap.options.some((option) => typeof option !== 'string' || !option) ||
      new Set(gap.options).size !== gap.options.length ||
      !Array.isArray(gap.unitIds) ||
      gap.unitIds.length === 0
    ) {
      throw new EngineError('INVALID_INPUT')
    }
    gapIds.add(gap.gapId)
    subjectIds.add(gap.subjectId)
    const localUnits = new Set<UnitId>()
    for (const id of gap.unitIds) {
      const unit = units.get(id)
      if (!unit || unit.batchId !== gap.batchId || localUnits.has(id)) {
        throw new EngineError('INVALID_INPUT')
      }
      localUnits.add(id)
      // A unit may legitimately appear in gaps for different positions.
      coveredUnits.add(id)
    }
    const subjectKey = canonicalJson([
      gap.batchId,
      gap.position,
      [...localUnits].sort((left, right) => parseUnit(left) - parseUnit(right)),
    ])
    if (subjectKeys.has(subjectKey)) throw new EngineError('INVALID_INPUT')
    subjectKeys.add(subjectKey)
  }
  for (const [id, unit] of units) {
    if (unit.state === 'U' && !coveredUnits.has(id)) throw new EngineError('INVALID_INPUT')
  }
}

// Structural validation only. Canonical dataset verification is the separate
// dataset-dependent path.
export function validateRevisionSnapshot(
  snapshot: RevisionSnapshot
): ReadonlyMap<UnitId, DecodedUnitState> {
  const units = assertSnapshot(snapshot)
  assertSnapshotSummaries(snapshot, units)
  return units
}

export function validateRevisionSources(dataset: Dataset, snapshot: RevisionSnapshot): void {
  assertSourceIntegrity(dataset, snapshot)
}

export function validateRevisionSummaries(
  snapshot: RevisionSnapshot,
  classification: Classification
): void {
  assertSummaries(snapshot, classification)
}

function compatible(
  before: RevisionSnapshot,
  after: RevisionSnapshot
): {
  beforeUnits: ReadonlyMap<UnitId, DecodedUnitState>
  afterUnits: ReadonlyMap<UnitId, DecodedUnitState>
} {
  if (
    before.investigationId !== after.investigationId ||
    before.datasetVersion !== after.datasetVersion ||
    before.expectedUnits !== after.expectedUnits ||
    before.ruleVersion !== after.ruleVersion ||
    before.ruleVersion !== RULE_VERSION ||
    lotKey(before.lot) !== lotKey(after.lot)
  ) {
    throw new EngineError('INVALID_INPUT')
  }
  const beforeUnits = assertSnapshot(before)
  const afterUnits = assertSnapshot(after)
  if (beforeUnits.size !== afterUnits.size) throw new EngineError('INVALID_INPUT')
  for (const id of beforeUnits.keys()) {
    const saved = afterUnits.get(id)
    if (!saved || saved.batchId !== beforeUnits.get(id)?.batchId) {
      throw new EngineError('INVALID_INPUT')
    }
  }
  return {beforeUnits, afterUnits}
}

export function diffRevisions(before: RevisionSnapshot, after: RevisionSnapshot): Diff {
  const {beforeUnits, afterUnits} = compatible(before, after)
  const changedIds = sortUnitIds(
    [...beforeUnits.keys()].filter(
      (id) => beforeUnits.get(id)?.state !== afterUnits.get(id)?.state
    )
  )
  return {
    before: cloneCounts(before.counts),
    after: cloneCounts(after.counts),
    changedIds,
  }
}

// Location is an independent partition. Diff.changedIds carries exposure-state
// changes only; location-only changes are reported separately here.
export function locationChangedIds(
  before: RevisionSnapshot,
  after: RevisionSnapshot
): UnitId[] {
  const {beforeUnits, afterUnits} = compatible(before, after)
  return sortUnitIds(
    [...beforeUnits.keys()].filter(
      (id) => beforeUnits.get(id)?.location !== afterUnits.get(id)?.location
    )
  )
}

function matchesClassification(
  snapshot: RevisionSnapshot,
  units: ReadonlyMap<UnitId, DecodedUnitState>,
  classification: Classification
): boolean {
  if (classification.units.size !== units.size) return false
  for (const [id, unit] of classification.units) {
    const saved = units.get(id)
    if (
      !saved ||
      saved.batchId !== unit.batchId ||
      saved.state !== unit.state ||
      saved.location !== unit.location
    ) {
      return false
    }
  }
  const savedCounts = countsFromUnitStates(units)
  for (const state of STATES) {
    for (const location of LOCATIONS) {
      if (savedCounts[state][location] !== classification.counts[state][location]) return false
    }
  }
  return true
}

function canonicalJson(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(',')}]`
  if (value && typeof value === 'object') {
    const record = value as Record<string, unknown>
    return `{${Object.keys(record)
      .sort()
      .map((key) => `${JSON.stringify(key)}:${canonicalJson(record[key])}`)
      .join(',')}}`
  }
  return JSON.stringify(value)
}

function canonicalBatches(batches: readonly Batch[]): unknown {
  if (!Array.isArray(batches)) throw new EngineError('INVALID_INPUT')
  return [...batches]
    .sort((left, right) => left.batchId.localeCompare(right.batchId))
    .map((batch) => {
      if (!batch || typeof batch.batchId !== 'string' || !Array.isArray(batch.destinations)) {
        throw new EngineError('INVALID_INPUT')
      }
      return {
        batchId: batch.batchId,
        counts: batch.counts,
        destinations: [...batch.destinations].sort(
          (left, right) =>
            left.destinationId.localeCompare(right.destinationId) ||
            left.location.localeCompare(right.location) ||
            left.state.localeCompare(right.state) ||
            left.id.localeCompare(right.id) ||
            left.units - right.units
        ),
      }
    })
}

function canonicalGaps(gaps: readonly GapModel[]): unknown {
  if (!Array.isArray(gaps)) throw new EngineError('INVALID_INPUT')
  return [...gaps]
    .sort(
      (left, right) =>
        left.subjectId.localeCompare(right.subjectId) || left.gapId.localeCompare(right.gapId)
    )
    .map((gap) => {
      if (
        !gap ||
        typeof gap.subjectId !== 'string' ||
        typeof gap.gapId !== 'string' ||
        !Array.isArray(gap.options) ||
        !Array.isArray(gap.unitIds)
      ) {
        throw new EngineError('INVALID_INPUT')
      }
      return {...gap, options: [...gap.options].sort(), unitIds: sortUnitIds(gap.unitIds)}
    })
}

function assertSummaries(snapshot: RevisionSnapshot, classification: Classification): void {
  if (
    canonicalJson(canonicalBatches(snapshot.batches)) !==
      canonicalJson(canonicalBatches(classification.batches)) ||
    canonicalJson(canonicalGaps(snapshot.gaps)) !==
      canonicalJson(canonicalGaps(classification.gaps))
  ) {
    throw new EngineError('INVALID_INPUT')
  }
}

function mutuallyExclusive(left: {supersedesId?: string; position: string; assemblyId: string; first: number; last: number}, right: {supersedesId?: string; position: string; assemblyId: string; first: number; last: number}): boolean {
  return (
    left.supersedesId === right.supersedesId &&
    left.position === right.position &&
    left.assemblyId === right.assemblyId &&
    Math.max(left.first, right.first) <= Math.min(left.last, right.last)
  )
}

// Related investigations are flagged by the platform by comparing subjectId,
// sourceVersions or evidence IDs. This pure engine never rewrites another
// investigation's saved snapshot.
export function applyVerifiedEvidence(
  dataset: Dataset,
  previous: RevisionSnapshot,
  request: VerifiedEvidenceRequest
): VerifiedEvidenceResult {
  if (request.expectedRevision !== previous.revision) throw new StaleRevisionError()
  if (request.investigationId !== previous.investigationId) throw new EngineError('INVALID_INPUT')
  if (request.confirmed !== true) throw new EngineError('INVALID_INPUT')
  if (
    'activeRecordIds' in request ||
    'simulation' in request ||
    'diff' in request ||
    'counts' in request
  ) {
    throw new EngineError('INVALID_INPUT')
  }
  if (
    typeof request.reason !== 'string' ||
    !request.reason.trim() ||
    request.reason.trim().length > 500 ||
    typeof request.reviewerId !== 'string' ||
    !request.reviewerId ||
    typeof request.at !== 'string' ||
    !request.at ||
    typeof request.subjectId !== 'string' ||
    !request.subjectId ||
    typeof request.candidateId !== 'string' ||
    !request.candidateId
  ) {
    throw new EngineError('INVALID_INPUT')
  }

  const savedUnits = assertSnapshot(previous)
  const prepared = prepare(dataset)
  if (dataset.version !== previous.datasetVersion) throw new EngineError('INVALID_INPUT')
  assertSourceIntegrity(dataset, previous)
  const current = classifyPrepared(prepared, previous.lot, {
    activeRecordIds: previous.overlay,
  })
  if (!matchesClassification(previous, savedUnits, current)) {
    throw new EngineError('INVALID_INPUT')
  }
  assertSummaries(previous, current)
  const currentActive = new Set<string>()
  const currentSuperseded = new Set<string>()
  for (const unit of current.units.values()) {
    for (const position of unit.positions) {
      for (const id of position.activeRecordIds) currentActive.add(id)
      for (const id of position.supersededRecordIds) currentSuperseded.add(id)
    }
  }
  const candidateIds = new Set(dataset.candidates.map((row) => row.id))
  const derivedOverlay = [...currentActive].filter((id) => candidateIds.has(id)).sort()
  const sameIds = (left: readonly string[], right: readonly string[]) =>
    left.length === right.length && left.every((id, index) => id === right[index])
  if (
    !sameIds(derivedOverlay, previous.overlay) ||
    !sameIds([...currentActive].sort(), previous.activeRecordIds) ||
    !sameIds([...currentSuperseded].sort(), previous.supersededRecordIds)
  ) {
    throw new EngineError('INVALID_INPUT')
  }

  const matches = current.gaps.filter((gap) => gap.subjectId === request.subjectId)
  if (matches.length !== 1) throw new EngineError('INVALID_INPUT')
  const gap = matches[0]
  if (!gap.options.includes(request.candidateId)) throw new EngineError('INVALID_INPUT')

  const candidate = dataset.candidates.find((row) => row.id === request.candidateId)
  if (!candidate) throw new EngineError('INVALID_INPUT')
  if (previous.overlay.includes(candidate.id)) throw new EngineError('INVALID_INPUT')
  for (const id of previous.overlay) {
    const active = dataset.candidates.find((row) => row.id === id)
    if (active && mutuallyExclusive(active, candidate)) throw new EngineError('INVALID_INPUT')
  }

  const overlay = [...new Set([...previous.overlay, candidate.id])].sort()
  const next = classifyPrepared(prepared, previous.lot, {activeRecordIds: overlay})
  const snapshot = createRevisionSnapshot(dataset, next, {
    investigationId: previous.investigationId,
    revision: previous.revision + 1,
    parent: previous.revision,
    at: request.at,
    reviewerId: request.reviewerId,
    reason: request.reason,
    sourceVersions: nextSourceVersions(dataset, previous),
  })
  return {snapshot, diff: diffRevisions(previous, snapshot), previous}
}
