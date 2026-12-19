import type {Dataset, Lot, RecordRow, Source} from '../shared/contracts.ts'
import {EngineError} from './errors.ts'
import type {Unit, UnitId} from './types.ts'

export function linkedPhysicalSources(dataset: Dataset, row: RecordRow): Source[] {
  return dataset.sources.filter(
    (source) =>
      source.kind === 'physical' && (source.id === row.id || source.sourceId === row.id)
  )
}

// Multiple corroborating verified sources stay verified. A mix of verified and
// unverified sources is a conflict, never silent confirmation. A provisional
// record never becomes verified, even when its linked source claims success.
export function evidenceStatus(
  dataset: Dataset,
  row: RecordRow
): 'verified' | 'unverified' | 'missing' | 'conflict' {
  const linked = linkedPhysicalSources(dataset, row)
  const exact = linked.filter((source) => source.partId === row.partId && source.lotId === row.lotId)
  if (exact.length === 0) return linked.length > 0 ? 'conflict' : 'missing'
  const verified = exact.filter((source) => source.status === 'verified').length
  if (verified !== exact.length) return verified > 0 ? 'conflict' : 'unverified'
  return row.verification === 'verified' ? 'verified' : 'unverified'
}

export function validateQuery(
  dataset: Dataset,
  query: Lot
): {lot: Lot; matching: readonly RecordRow[]} {
  if (
    typeof query.lotId !== 'string' ||
    typeof query.supplierId !== 'string' ||
    !query.supplierId ||
    typeof query.partId !== 'string' ||
    !query.partId ||
    typeof query.datasetVersion !== 'string' ||
    !query.datasetVersion
  ) {
    throw new EngineError('INVALID_INPUT')
  }
  const lotId = query.lotId.trim()
  if (!lotId) throw new EngineError('INVALID_INPUT')
  if (dataset.version !== query.datasetVersion) throw new EngineError('INVALID_INPUT')

  const matching = dataset.records.filter(
    (row) =>
      row.supplierId === query.supplierId &&
      row.partId === query.partId &&
      row.lotId.trim() === lotId
  )
  if (matching.length === 0) throw new EngineError('UNKNOWN_LOT')
  if (new Set(matching.map((row) => row.lotId)).size > 1) throw new EngineError('AMBIGUOUS')
  return {lot: {...query, lotId}, matching}
}

function assertSpan(
  row: {first: number; last: number},
  expected: number
): void {
  if (
    !Number.isSafeInteger(row.first) ||
    !Number.isSafeInteger(row.last) ||
    row.first < 1 ||
    row.last > expected ||
    row.first > row.last
  ) {
    throw new EngineError('INVALID_INPUT')
  }
}

export function validateDataset(
  dataset: Dataset,
  population: ReadonlyMap<UnitId, Unit>
): void {
  if (typeof dataset.version !== 'string' || !dataset.version) throw new EngineError('INVALID_INPUT')
  if (population.size !== dataset.expected) throw new EngineError('INCOMPLETE_SCOPE')

  const assemblies = new Map<string, {partId: string; positions: Set<string>}>()
  for (const unit of population.values()) {
    const current = assemblies.get(unit.assemblyId)
    if (current) {
      if (current.partId !== unit.partId) throw new EngineError('INCOMPLETE_SCOPE')
      for (const position of unit.requiredPositions) current.positions.add(position)
    } else {
      assemblies.set(unit.assemblyId, {
        partId: unit.partId,
        positions: new Set(unit.requiredPositions),
      })
    }
  }

  const records = [...dataset.records, ...dataset.candidates]
  const byId = new Map<string, RecordRow>()
  for (const row of records) {
    if (typeof row.id !== 'string' || !row.id || byId.has(row.id)) throw new EngineError('INVALID_INPUT')
    assertSpan(row, dataset.expected)
    if (
      typeof row.assemblyId !== 'string' ||
      !row.assemblyId ||
      typeof row.supplierId !== 'string' ||
      !row.supplierId ||
      typeof row.partId !== 'string' ||
      !row.partId ||
      typeof row.lotId !== 'string' ||
      !row.lotId.trim() ||
      typeof row.position !== 'string' ||
      !row.position ||
      (row.verification !== 'verified' && row.verification !== 'provisional')
    ) {
      throw new EngineError('INVALID_INPUT')
    }
    const assembly = assemblies.get(row.assemblyId)
    if (!assembly || assembly.partId !== row.partId || !assembly.positions.has(row.position)) {
      throw new EngineError('INVALID_INPUT')
    }
    for (let n = row.first; n <= row.last; n++) {
      const unit = population.get(`U${String(n).padStart(4, '0')}`)
      if (!unit || unit.assemblyId !== row.assemblyId) throw new EngineError('INVALID_INPUT')
    }
    byId.set(row.id, row)
  }

  for (const row of records) {
    if (row.supersedesId === undefined) continue
    if (row.supersedesId === row.id) throw new EngineError('INVALID_INPUT')
    const predecessor = byId.get(row.supersedesId)
    if (
      !predecessor ||
      predecessor.assemblyId !== row.assemblyId ||
      predecessor.position !== row.position ||
      predecessor.partId !== row.partId ||
      row.first < predecessor.first ||
      row.last > predecessor.last
    ) {
      throw new EngineError('INVALID_INPUT')
    }
  }
  for (const start of records) {
    const seen = new Set<string>()
    let cursor: RecordRow | undefined = start
    while (cursor?.supersedesId) {
      if (seen.has(cursor.id)) throw new EngineError('INVALID_INPUT')
      seen.add(cursor.id)
      cursor = byId.get(cursor.supersedesId)
    }
  }

  const sourceIds = new Set<string>()
  for (const source of dataset.sources) {
    if (
      typeof source.id !== 'string' ||
      !source.id ||
      sourceIds.has(source.id) ||
      typeof source.version !== 'string' ||
      !source.version ||
      typeof source.partId !== 'string' ||
      !source.partId ||
      typeof source.sourceId !== 'string' ||
      !source.sourceId
    ) {
      throw new EngineError('INVALID_INPUT')
    }
    sourceIds.add(source.id)
    if (source.kind !== 'physical') continue
    const row = byId.get(source.sourceId) ?? byId.get(source.id)
    if (!row || source.partId !== row.partId || source.lotId !== row.lotId) {
      throw new EngineError('INVALID_INPUT')
    }
  }

  for (const event of dataset.events) {
    assertSpan(event, dataset.expected)
    if (
      typeof event.eventId !== 'string' ||
      !event.eventId ||
      typeof event.observedAt !== 'string' ||
      !event.observedAt ||
      typeof event.destinationId !== 'string' ||
      !event.destinationId ||
      (event.state !== 'shipped' && event.state !== 'warehouse' && event.state !== 'unknown')
    ) {
      throw new EngineError('INVALID_INPUT')
    }
  }
}

export type ActiveResolution = {
  rows: RecordRow[]
  active: RecordRow[]
  superseded: string[]
  invalidSupersession: boolean
}

// Supersession requires an applicable verified physical successor. Lineage is
// followed only while the predecessor is authorized: an inactive or
// unverified intermediate candidate is never traversed to deactivate earlier
// verified physical evidence.
export function resolveActiveRows(
  dataset: Dataset,
  allById: ReadonlyMap<string, RecordRow>,
  activeCandidates: readonly RecordRow[],
  unit: Unit,
  position: string
): ActiveResolution {
  const n = Number(unit.unitId.slice(1))
  if (!Number.isSafeInteger(n)) throw new EngineError('INCOMPLETE_SCOPE')
  const rows = [...dataset.records, ...activeCandidates].filter(
    (row) =>
      row.assemblyId === unit.assemblyId &&
      row.partId === unit.partId &&
      row.position === position &&
      row.first <= n &&
      n <= row.last
  )
  const superseded = new Set<string>()
  let invalidSupersession = false

  for (const row of rows) {
    if (!row.supersedesId) continue
    if (evidenceStatus(dataset, row) !== 'verified') {
      invalidSupersession = true
      continue
    }
    const seen = new Set<string>()
    let cursor: string | undefined = row.supersedesId
    while (cursor) {
      if (seen.has(cursor)) {
        invalidSupersession = true
        break
      }
      seen.add(cursor)
      const predecessor = allById.get(cursor)
      if (!predecessor) {
        invalidSupersession = true
        break
      }
      // Every lineage hop must be applicable to the classified unit. A
      // predecessor outside this unit range never deactivates its evidence.
      if (
        predecessor.first > n ||
        n > predecessor.last ||
        predecessor.assemblyId !== unit.assemblyId ||
        predecessor.partId !== unit.partId ||
        predecessor.position !== position
      ) {
        invalidSupersession = true
        break
      }
      if (dataset.candidates.some((candidate) => candidate.id === predecessor.id)) {
        const authorized =
          activeCandidates.some((candidate) => candidate.id === predecessor.id) &&
          evidenceStatus(dataset, predecessor) === 'verified'
        if (!authorized) {
          invalidSupersession = true
          break
        }
      }
      superseded.add(predecessor.id)
      // An unverified predecessor is resolved, but its own ancestors are not.
      if (evidenceStatus(dataset, predecessor) !== 'verified') break
      cursor = predecessor.supersedesId
    }
  }

  return {
    rows,
    active: rows
      .filter((row) => !superseded.has(row.id))
      .sort((left, right) => left.id.localeCompare(right.id)),
    superseded: [...superseded].sort(),
    invalidSupersession,
  }
}

// One admissibility rule for gap discovery and overlay activation. Supplier
// identity must match the applicable predecessor: no substitution model is
// defined by contract v1.
export function candidateAppliesToUnit(
  candidate: RecordRow,
  predecessor: RecordRow,
  unit: Pick<Unit, 'unitId' | 'assemblyId' | 'partId' | 'requiredPositions'>
): boolean {
  const n = Number(unit.unitId.slice(1))
  if (!Number.isSafeInteger(n)) throw new EngineError('INCOMPLETE_SCOPE')
  return (
    candidate.first <= n &&
    n <= candidate.last &&
    predecessor.first <= n &&
    n <= predecessor.last &&
    candidate.assemblyId === unit.assemblyId &&
    predecessor.assemblyId === candidate.assemblyId &&
    candidate.partId === unit.partId &&
    predecessor.partId === candidate.partId &&
    candidate.position === predecessor.position &&
    unit.requiredPositions.includes(candidate.position) &&
    candidate.supplierId === predecessor.supplierId
  )
}
