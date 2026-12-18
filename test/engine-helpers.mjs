import assert from 'node:assert/strict'

export const q = {supplierId: 'S1', partId: 'BC-BOLT', lotId: '4471', datasetVersion: 'v1'}

export const STATES = ['C', 'U', 'X']

export function flat(counts) {
  return STATES.flatMap((state) => [counts[state].shipped, counts[state].warehouse])
}

export function assertInvariants(result, size = 2400) {
  assert.equal(result.units.size, size)
  let total = 0
  for (const state of STATES) {
    const inState = [...result.units.values()].filter((unit) => unit.state === state).length
    const counts = result.counts[state]
    assert.equal(counts.shipped + counts.warehouse + counts.unknown, inState, state)
    total += inState
  }
  assert.equal(total, size)
}

export function physicalSource(row, overrides = {}) {
  return {
    id: row.id,
    kind: 'physical',
    mode: 'fixture',
    sourceId: row.id,
    version: '1',
    partId: row.partId,
    lotId: row.lotId,
    claim: 'Consumption record',
    status: 'verified',
    ...overrides,
  }
}

export function normalize(result) {
  return {
    counts: result.counts,
    units: [...result.units.values()]
      .map((unit) => ({
        ...unit,
        positions: unit.positions.map((position) => ({
          ...position,
          activeRecordIds: [...position.activeRecordIds].sort(),
          supersededRecordIds: [...position.supersededRecordIds].sort(),
          sourceIds: [...position.sourceIds].sort(),
          reasons: [...position.reasons].sort(),
          conflicts: [...position.conflicts].sort(),
        })),
        reasons: [...unit.reasons].sort(),
        conflicts: [...unit.conflicts].sort(),
      }))
      .sort((left, right) => left.unitId.localeCompare(right.unitId)),
    batches: [...result.batches]
      .map((batch) => ({
        ...batch,
        destinations: [...batch.destinations].sort(
          (left, right) => left.destinationId.localeCompare(right.destinationId) || left.id.localeCompare(right.id)
        ),
      }))
      .sort((left, right) => left.batchId.localeCompare(right.batchId)),
    gaps: [...result.gaps]
      .map((gap) => ({
        ...gap,
        unitIds: [...gap.unitIds].sort(),
        options: [...gap.options].sort(),
      }))
      .sort((left, right) => left.gapId.localeCompare(right.gapId)),
  }
}

export function reordered(dataset) {
  return {
    ...dataset,
    register: [...dataset.register]
      .reverse()
      .map((row) => ({...row, requiredPositions: [...row.requiredPositions].reverse()})),
    records: [...dataset.records].reverse(),
    candidates: [...dataset.candidates].reverse(),
    events: [...dataset.events].reverse(),
    sources: [...dataset.sources].reverse(),
  }
}
