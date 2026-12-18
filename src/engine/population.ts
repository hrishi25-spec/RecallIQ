import type {Dataset} from '../shared/contracts.ts'
import {EngineError} from './errors.ts'
import type {Unit, UnitId} from './types.ts'

export function unitId(value: number): UnitId {
  return `U${String(value).padStart(4, '0')}`
}

// Expands only the finished-unit register. Graph reachability is irrelevant:
// a registered unit with no genealogy is still part of the population.
export function expandPopulation(dataset: Dataset): ReadonlyMap<UnitId, Unit> {
  const expected = dataset.expected
  if (!Number.isSafeInteger(expected) || expected < 1) throw new EngineError('INCOMPLETE_SCOPE')

  const byNumber = new Map<number, Unit>()
  for (const row of dataset.register) {
    if (
      !Number.isSafeInteger(row.first) ||
      !Number.isSafeInteger(row.last) ||
      row.first < 1 ||
      row.last > expected ||
      row.first > row.last
    ) {
      throw new EngineError('INCOMPLETE_SCOPE')
    }
    if (
      typeof row.batchId !== 'string' ||
      !row.batchId ||
      typeof row.assemblyId !== 'string' ||
      !row.assemblyId ||
      typeof row.plant !== 'string' ||
      !row.plant ||
      typeof row.partId !== 'string' ||
      !row.partId ||
      typeof row.builtAt !== 'string' ||
      !row.builtAt ||
      !Array.isArray(row.requiredPositions) ||
      row.requiredPositions.length === 0 ||
      row.requiredPositions.some((position) => typeof position !== 'string' || !position)
    ) {
      throw new EngineError('INCOMPLETE_SCOPE')
    }
    const positions = [...new Set(row.requiredPositions)].sort()
    for (let n = row.first; n <= row.last; n++) {
      if (byNumber.has(n)) throw new EngineError('INCOMPLETE_SCOPE')
      byNumber.set(n, {
        unitId: unitId(n),
        batchId: row.batchId,
        assemblyId: row.assemblyId,
        plant: row.plant,
        partId: row.partId,
        builtAt: row.builtAt,
        requiredPositions: positions,
      })
    }
  }

  if (byNumber.size !== expected) throw new EngineError('INCOMPLETE_SCOPE')
  const units: [UnitId, Unit][] = []
  for (let n = 1; n <= expected; n++) {
    const unit = byNumber.get(n)
    if (!unit) throw new EngineError('INCOMPLETE_SCOPE')
    units.push([unit.unitId, unit])
  }
  return new Map(units)
}
