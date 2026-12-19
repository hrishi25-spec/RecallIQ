import type {Batch, Counts, Dataset, Location, Lot, RecordRow, State} from '../shared/contracts.ts'
import {EngineError} from './errors.ts'
import {buildGraph, trace, unitNode, type PhysicalGraph} from './graph.ts'
import {expandPopulation} from './population.ts'
import type {
  Classification,
  GapModel,
  PositionFinding,
  ReasonCode,
  Unit,
  UnitClassification,
  UnitId,
} from './types.ts'
import {
  candidateAppliesToUnit,
  evidenceStatus,
  resolveActiveRows,
  validateDataset,
  validateQuery,
} from './validate.ts'

export const RULE_VERSION = 'v1'

export type PreparedDataset = {
  dataset: Dataset
  population: ReadonlyMap<UnitId, Unit>
  graph: PhysicalGraph
}

export type ClassifyOptions = {
  // Committed evidence for this investigation revision only.
  activeRecordIds?: readonly string[]
  maxGraphNodes?: number
}

const STATES: readonly State[] = ['C', 'U', 'X']
const LOCATIONS: readonly Location[] = ['shipped', 'warehouse', 'unknown']

function emptyCounts(): Counts {
  return Object.fromEntries(
    STATES.map((state) => [state, Object.fromEntries(LOCATIONS.map((location) => [location, 0]))])
  ) as Counts
}

function unitNumber(unitId: UnitId): number {
  const value = Number(unitId.slice(1))
  if (!Number.isSafeInteger(value)) throw new EngineError('INCOMPLETE_SCOPE')
  return value
}

function covers(span: {first: number; last: number}, n: number): boolean {
  return span.first <= n && n <= span.last
}

function uniqueSorted(values: Iterable<string>): string[] {
  return [...new Set(values)].sort()
}

function rowLotId(row: RecordRow): string {
  return row.lotId.trim()
}

function isTarget(row: RecordRow, lot: Lot): boolean {
  return (
    row.supplierId === lot.supplierId &&
    row.partId === lot.partId &&
    rowLotId(row) === lot.lotId
  )
}

export function prepare(dataset: Dataset): PreparedDataset {
  const population = expandPopulation(dataset)
  validateDataset(dataset, population)
  return {dataset, population, graph: buildGraph(dataset, population)}
}

export function classify(
  dataset: Dataset,
  query: Lot,
  options: ClassifyOptions = {}
): Classification {
  return classifyPrepared(prepare(dataset), query, options)
}

function validateActiveOverlay(
  dataset: Dataset,
  population: ReadonlyMap<UnitId, Unit>,
  active: ReadonlySet<string>
): void {
  if (active.size === 0) return
  const byId = new Map(
    [...dataset.records, ...dataset.candidates].map((row) => [row.id, row] as const)
  )
  const units = [...population.values()]
  const selected: RecordRow[] = []

  for (const id of [...active].sort()) {
    const candidate = dataset.candidates.find((row) => row.id === id)
    if (!candidate) throw new EngineError('INVALID_INPUT')
    if (evidenceStatus(dataset, candidate) !== 'verified') throw new EngineError('INVALID_INPUT')
    if (!candidate.supersedesId) throw new EngineError('INVALID_INPUT')
    const predecessor = byId.get(candidate.supersedesId)
    if (!predecessor) throw new EngineError('INVALID_INPUT')
    // A candidate resolves base physical evidence, not another candidate.
    if (dataset.candidates.some((other) => other.id === predecessor.id)) {
      throw new EngineError('INVALID_INPUT')
    }
    let lineage: RecordRow | undefined = predecessor
    const seen = new Set<string>()
    while (lineage?.supersedesId) {
      if (seen.has(lineage.id)) throw new EngineError('INVALID_INPUT')
      seen.add(lineage.id)
      const next = byId.get(lineage.supersedesId)
      if (!next) throw new EngineError('INVALID_INPUT')
      if (
        dataset.candidates.some((other) => other.id === next.id) &&
        (!active.has(next.id) || evidenceStatus(dataset, next) !== 'verified')
      ) {
        throw new EngineError('INVALID_INPUT')
      }
      lineage = next
    }

    const applicable = units.filter((unit) => covers(candidate, unitNumber(unit.unitId)))
    if (applicable.length === 0) throw new EngineError('INVALID_INPUT')
    for (const unit of applicable) {
      if (!candidateAppliesToUnit(candidate, predecessor, unit)) {
        throw new EngineError('INVALID_INPUT')
      }
    }
    selected.push(candidate)
  }

  // An active candidate may not sit inside another active candidate's lineage.
  for (const candidate of selected) {
    const seen = new Set<string>()
    let cursor: RecordRow | undefined = candidate.supersedesId
      ? byId.get(candidate.supersedesId)
      : undefined
    while (cursor) {
      if (seen.has(cursor.id)) throw new EngineError('INVALID_INPUT')
      seen.add(cursor.id)
      if (active.has(cursor.id)) throw new EngineError('INVALID_INPUT')
      cursor = cursor.supersedesId ? byId.get(cursor.supersedesId) : undefined
    }
  }

  // Two active alternatives for the same predecessor are mutually exclusive.
  for (let i = 0; i < selected.length; i++) {
    for (let j = i + 1; j < selected.length; j++) {
      const left = selected[i]
      const right = selected[j]
      if (
        left.supersedesId === right.supersedesId &&
        left.position === right.position &&
        left.assemblyId === right.assemblyId &&
        Math.max(left.first, right.first) <= Math.min(left.last, right.last)
      ) {
        throw new EngineError('INVALID_INPUT')
      }
    }
  }
}

function contextualConflicts(
  dataset: Dataset,
  unit: Unit,
  targetLotId: string,
  activeLotIds: ReadonlySet<string>
): string[] {
  return uniqueSorted(
    dataset.sources
      .filter(
        (source) =>
          source.kind !== 'physical' &&
          source.partId === unit.partId &&
          typeof source.lotId === 'string' &&
          source.lotId.trim() !== targetLotId &&
          activeLotIds.has(source.lotId.trim())
      )
      .map((source) => source.id)
  )
}

function classifyPosition(
  dataset: Dataset,
  allById: ReadonlyMap<string, RecordRow>,
  activeCandidates: readonly RecordRow[],
  unit: Unit,
  position: string,
  lot: Lot,
  cycle: boolean,
  incomplete: boolean
): PositionFinding {
  const {
    rows,
    active,
    superseded,
    invalidSupersession,
  } = resolveActiveRows(dataset, allById, activeCandidates, unit, position)
  const reasons = new Set<ReasonCode>()
  const conflicts: string[] = []
  if (invalidSupersession) reasons.add('INVALID_SUPERSESSION')
  if (cycle) reasons.add('CYCLE')
  if (incomplete) reasons.add('INCOMPLETE_TRAVERSAL')

  const evidence = new Map(active.map((row) => [row.id, evidenceStatus(dataset, row)] as const))
  const verified = active.filter((row) => evidence.get(row.id) === 'verified')
  const unverified = active.filter((row) => evidence.get(row.id) !== 'verified')
  const targetVerified = verified.filter((row) => isTarget(row, lot))
  const alternateVerified = verified.filter((row) => !isTarget(row, lot))
  const sourceIds = uniqueSorted(
    active.flatMap((row) => {
      const linked = dataset.sources.filter(
        (source) =>
          source.kind === 'physical' &&
          (source.id === row.id || source.sourceId === row.id)
      )
      return linked.map((source) => source.id)
    })
  )
  const activeLotIds = new Set(active.map(rowLotId))

  let kind: PositionFinding['kind'] = 'unresolved'
  let lotId: string | null = null

  if (targetVerified.length > 0) {
    kind = 'target'
    lotId = lot.lotId
    reasons.add('TARGET_VERIFIED')
    for (const row of active) {
      if (!isTarget(row, lot)) conflicts.push(row.id)
    }
    conflicts.push(...contextualConflicts(dataset, unit, lot.lotId, activeLotIds))
    if (conflicts.length > 0) reasons.add('CONFLICTING_PROVENANCE')
  } else if (active.length === 0) {
    reasons.add(rows.length === 0 ? 'MISSING_POSITION' : 'MISSING_PROVENANCE')
  } else {
    for (const row of unverified) {
      if (isTarget(row, lot)) reasons.add('TARGET_PROVISIONAL')
      else reasons.add('UNVERIFIED_ALTERNATE')
      if (evidence.get(row.id) === 'missing') reasons.add('MISSING_PROVENANCE')
      if (evidence.get(row.id) === 'conflict') reasons.add('CONFLICTING_PROVENANCE')
    }
    const lots = new Set(active.map((row) => `${row.supplierId}|${row.partId}|${rowLotId(row)}`))
    if (lots.size > 1) {
      reasons.add('CONFLICTING_PROVENANCE')
      conflicts.push(...active.map((row) => row.id))
    } else if (unverified.length === 0 && alternateVerified.length > 0) {
      kind = 'alternate'
      lotId = rowLotId(alternateVerified[0])
    } else {
      reasons.add('INCOMPLETE_ALTERNATE')
    }
  }

  if (kind === 'alternate' && (cycle || incomplete)) {
    kind = 'unresolved'
    lotId = null
    reasons.add('INCOMPLETE_ALTERNATE')
  }

  return {
    position,
    kind,
    lotId,
    activeRecordIds: active.map((row) => row.id),
    supersededRecordIds: superseded,
    sourceIds,
    reasons: [...reasons].sort(),
    conflicts: uniqueSorted(conflicts),
  }
}

export function partitionLocation(
  dataset: Dataset,
  unit: Unit
): {location: Location; destinationId: string | null; eventIds: string[]; conflict: boolean} {
  const n = unitNumber(unit.unitId)
  const events = dataset.events
    .filter((event) => covers(event, n))
    .sort((left, right) => left.eventId.localeCompare(right.eventId))
  if (events.length === 0) {
    return {location: 'unknown', destinationId: null, eventIds: [], conflict: false}
  }
  const keys = new Set(events.map((event) => `${event.state}|${event.destinationId}`))
  if (keys.size > 1) {
    return {
      location: 'unknown',
      destinationId: null,
      eventIds: uniqueSorted(events.map((event) => event.eventId)),
      conflict: true,
    }
  }
  const first = events[0]
  return {
    location: first.state,
    destinationId: first.destinationId,
    eventIds: uniqueSorted(events.map((event) => event.eventId)),
    conflict: false,
  }
}

function aggregateBatches(units: ReadonlyMap<UnitId, UnitClassification>): Batch[] {
  const byBatch = new Map<
    string,
    {counts: Counts; destinations: Map<string, Batch['destinations'][number]>}
  >()
  const ordered = [...units.values()].sort((left, right) =>
    unitNumber(left.unitId) - unitNumber(right.unitId)
  )
  for (const unit of ordered) {
    const entry = byBatch.get(unit.batchId) ?? {counts: emptyCounts(), destinations: new Map()}
    entry.counts[unit.state][unit.location]++
    const destinationId = unit.destinationId ?? 'unknown'
    const eventId = unit.eventId ?? 'unknown'
    const key = [eventId, destinationId, unit.state, unit.location].join('|')
    const destination = entry.destinations.get(key) ?? {
      id: eventId,
      destinationId,
      state: unit.state,
      location: unit.location,
      units: 0,
    }
    destination.units++
    entry.destinations.set(key, destination)
    byBatch.set(unit.batchId, entry)
  }
  return [...byBatch.entries()]
    .sort(([left], [right]) => left.localeCompare(right))
    .map(([batchId, entry]) => ({
      batchId,
      counts: entry.counts,
      destinations: [...entry.destinations.values()].sort(
        (left, right) =>
          left.destinationId.localeCompare(right.destinationId) ||
          left.location.localeCompare(right.location) ||
          left.state.localeCompare(right.state) ||
          left.id.localeCompare(right.id)
      ),
    }))
}

function gapOptions(
  dataset: Dataset,
  population: ReadonlyMap<UnitId, Unit>,
  units: readonly UnitClassification[],
  position: string
): string[] {
  const byId = new Map(dataset.records.map((row) => [row.id, row] as const))
  const gapUnits = units
    .map((unit) => unit.unitId)
    .sort((left, right) => unitNumber(left) - unitNumber(right))
  const sameScope = (scope: readonly UnitId[]): boolean =>
    scope.length === gapUnits.length &&
    scope.every((id, index) => id === gapUnits[index])

  return dataset.candidates
    .filter((candidate) => {
      if (candidate.position !== position) return false
      if (!candidate.supersedesId) return false
      const predecessor = byId.get(candidate.supersedesId)
      if (!predecessor) return false
      // A candidate is eligible only when the gap represents its complete
      // applicable affected scope. A shared record spanning several batches
      // is never applied silently to one batch-specific gap.
      const scope = [...population.values()]
        .filter((unit) => candidateAppliesToUnit(candidate, predecessor, unit))
        .map((unit) => unit.unitId)
        .sort((left, right) => unitNumber(left) - unitNumber(right))
      if (!sameScope(scope)) return false
      return evidenceStatus(dataset, candidate) === 'verified'
    })
    .map((candidate) => candidate.id)
    .sort()
}

function buildGaps(
  dataset: Dataset,
  population: ReadonlyMap<UnitId, Unit>,
  units: ReadonlyMap<UnitId, UnitClassification>
): GapModel[] {
  const groups = new Map<string, {batchId: string; position: string; unitIds: Set<string>}>()
  for (const unit of units.values()) {
    for (const finding of unit.positions) {
      if (finding.kind !== 'unresolved') continue
      const key = `${unit.batchId}\u0000${finding.position}`
      const group = groups.get(key) ?? {
        batchId: unit.batchId,
        position: finding.position,
        unitIds: new Set<string>(),
      }
      group.unitIds.add(unit.unitId)
      groups.set(key, group)
    }
  }
  return [...groups.values()]
    .sort(
      (left, right) =>
        left.batchId.localeCompare(right.batchId) || left.position.localeCompare(right.position)
    )
    .map((group, index) => {
      const unitIds = [...group.unitIds].sort(
        (left, right) => unitNumber(left) - unitNumber(right)
      )
      const members = unitIds.map((id) => units.get(id)!)
      return {
        gapId: `EC-${String(index + 1).padStart(3, '0')}`,
        subjectId: `gap:${JSON.stringify([group.batchId, group.position, unitIds])}`,
        batchId: group.batchId,
        question: `Which ${group.position} lot was installed?`,
        team: 'Manufacturing engineering',
        required: 'Verified consumption record',
        options: gapOptions(dataset, population, members, group.position),
        position: group.position,
        unitIds,
      }
    })
}

function assertCounts(
  counts: Counts,
  units: ReadonlyMap<UnitId, UnitClassification>,
  populationSize: number
): void {
  if (units.size !== populationSize) throw new EngineError('INCOMPLETE_SCOPE')
  let total = 0
  for (const state of STATES) {
    const expected = [...units.values()].filter((unit) => unit.state === state).length
    const actual =
      counts[state].shipped + counts[state].warehouse + counts[state].unknown
    if (actual !== expected) throw new EngineError('INCOMPLETE_SCOPE')
    total += actual
  }
  if (total !== populationSize) throw new EngineError('INCOMPLETE_SCOPE')
}

export function classifyPrepared(
  prepared: PreparedDataset,
  query: Lot,
  options: ClassifyOptions = {}
): Classification {
  const {dataset, population, graph: baseGraph} = prepared
  const {lot} = validateQuery(dataset, query)
  const activeIds = [...new Set(options.activeRecordIds ?? [])].sort()
  const activeSet = new Set(activeIds)
  validateActiveOverlay(dataset, population, activeSet)
  const graph = activeSet.size
    ? buildGraph(dataset, population, {activeRecordIds: activeIds})
    : baseGraph
  const activeCandidates = dataset.candidates.filter((row) => activeSet.has(row.id))
  const allById = new Map(
    [...dataset.records, ...dataset.candidates].map((row) => [row.id, row] as const)
  )
  const units = new Map<UnitId, UnitClassification>()
  const counts = emptyCounts()
  const maxGraphNodes = options.maxGraphNodes ?? 10_000

  const orderedUnits = [...population.values()].sort(
    (left, right) => unitNumber(left.unitId) - unitNumber(right.unitId)
  )
  for (const unit of orderedUnits) {
    const backward = trace(graph, unitNode(unit.unitId), 'backward', {
      unit,
      maxNodes: maxGraphNodes,
    })
    const cycle = backward.cycles.length > 0
    const incomplete = !backward.complete
    const positions = unit.requiredPositions.map((position) =>
      classifyPosition(dataset, allById, activeCandidates, unit, position, lot, cycle, incomplete)
    )
    const state: State =
      positions.some((finding) => finding.kind === 'target')
        ? 'C'
        : positions.every((finding) => finding.kind === 'alternate')
          ? 'X'
          : 'U'
    const location = partitionLocation(dataset, unit)
    const reasons = new Set<ReasonCode>()
    for (const finding of positions) for (const reason of finding.reasons) reasons.add(reason)
    if (location.conflict) reasons.add('LOCATION_CONFLICT')
    if (location.location === 'unknown' && !location.conflict) reasons.add('LOCATION_UNKNOWN')
    const conflicts = uniqueSorted(positions.flatMap((finding) => finding.conflicts))
    units.set(unit.unitId, {
      unitId: unit.unitId,
      batchId: unit.batchId,
      assemblyId: unit.assemblyId,
      partId: unit.partId,
      requiredPositions: unit.requiredPositions,
      state,
      location: location.location,
      destinationId: location.destinationId,
      eventId: location.eventIds.length === 1 ? location.eventIds[0] : null,
      positions,
      reasons: [...reasons].sort(),
      conflicts,
    })
    counts[state][location.location]++
  }

  assertCounts(counts, units, population.size)
  return {
    ruleVersion: RULE_VERSION,
    query: lot,
    counts,
    units,
    batches: aggregateBatches(units),
    gaps: buildGaps(dataset, population, units),
  }
}
