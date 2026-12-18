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

export const overlappingGapSpecs = [
  {position: 'p90', first: 1, last: 90},
  {position: 'p45', first: 46, last: 90},
  {position: 'pA', first: 91, last: 135},
  {position: 'pB', first: 91, last: 135},
  {position: 'pTail', first: 91, last: 135},
  {position: 'pNone', first: 1, last: 10, noCandidates: true},
]

function complement(first, last, total) {
  const spans = []
  if (first > 1) spans.push([1, first - 1])
  if (last < total) spans.push([last + 1, total])
  return spans
}

export function syntheticGapDataset(specs = overlappingGapSpecs, total = 135, shipped = 60) {
  const dataset = {
    version: 'v1',
    expected: total,
    register: [
      {
        first: 1,
        last: total,
        batchId: 'B-1',
        assemblyId: 'A-1',
        plant: 'P1',
        partId: 'BC-BOLT',
        builtAt: '2026-12-17T09:00:00Z',
        requiredPositions: specs.map((spec) => spec.position),
      },
    ],
    events: [
      {
        first: 1,
        last: shipped,
        eventId: 'SH-1',
        observedAt: '2026-12-17T11:00:00Z',
        state: 'shipped',
        destinationId: 'Dealer A',
      },
      {
        first: shipped + 1,
        last: total,
        eventId: 'WH-1',
        observedAt: '2026-12-17T11:00:00Z',
        state: 'warehouse',
        destinationId: 'WH-02',
      },
    ],
    records: [],
    candidates: [],
    sources: [],
  }
  for (const spec of specs) {
    const provisional = {
      first: spec.first,
      last: spec.last,
      id: `PR-${spec.position}`,
      assemblyId: 'A-1',
      supplierId: 'S1',
      partId: 'BC-BOLT',
      lotId: '4471',
      position: spec.position,
      verification: 'provisional',
    }
    dataset.records.push(provisional)
    dataset.sources.push(physicalSource(provisional, {status: 'provisional'}))
    for (const [first, last] of complement(spec.first, spec.last, total)) {
      const alternate = {
        ...provisional,
        id: `ALT-${spec.position}-${first}-${last}`,
        first,
        last,
        lotId: '4472',
        verification: 'verified',
      }
      dataset.records.push(alternate)
      dataset.sources.push(physicalSource(alternate))
    }
    if (spec.noCandidates) continue
    for (const [suffix, lotId] of [
      ['A', '4471'],
      ['B', '4472'],
    ]) {
      const candidate = {
        ...provisional,
        id: `C-${spec.position}-${suffix}`,
        lotId,
        verification: 'verified',
        supersedesId: provisional.id,
      }
      dataset.candidates.push(candidate)
      dataset.sources.push(physicalSource(candidate))
    }
  }
  return dataset
}
