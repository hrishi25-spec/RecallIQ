import test from 'node:test'
import assert from 'node:assert/strict'
import {fixture} from '../src/engine/fixture.ts'
import {rankGaps} from '../src/engine/rank.ts'
import {q, physicalSource} from './engine-helpers.mjs'

const query = {...q, datasetVersion: 'v1'}

function complement(first, last, total) {
  const spans = []
  if (first > 1) spans.push([1, first - 1])
  if (last < total) spans.push([last + 1, total])
  return spans
}

function syntheticGapDataset(specs, total = 135, shipped = 60) {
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

const specs = [
  {position: 'p90', first: 1, last: 90},
  {position: 'p45', first: 46, last: 90},
  {position: 'pA', first: 91, last: 135},
  {position: 'pB', first: 91, last: 135},
  {position: 'pTail', first: 91, last: 135},
  {position: 'pNone', first: 1, last: 10, noCandidates: true},
]

test('EC-001 ranks 160 impacted units with 60 shipped', () => {
  const ranking = rankGaps(fixture(), q)
  assert.equal(ranking.ranked.length, 1)
  const gap = ranking.ranked[0]
  assert.equal(gap.gapId, 'EC-001')
  assert.equal(gap.impact, 160)
  assert.equal(gap.shipped, 60)
  assert.deepEqual(gap.outcomes.map((outcome) => outcome.outcomeId), ['REC-103-A', 'REC-103-B'])
  assert.equal(gap.outcomes.every((outcome) => outcome.changedIds.length === 160), true)
  assert.deepEqual(ranking.unmodelled, [])
})

test('overlapping gaps rank independently, never summed', () => {
  const ranking = rankGaps(syntheticGapDataset(specs), query)
  const byPosition = Object.fromEntries(ranking.ranked.map((gap) => [gap.position, gap]))
  assert.equal(byPosition.p90.impact, 90)
  assert.equal(byPosition.p90.shipped, 60)
  assert.equal(byPosition.p45.impact, 45)
  assert.equal(byPosition.p45.shipped, 15)
  assert.equal(byPosition.pA.impact, 45)
  assert.equal(byPosition.pA.shipped, 0)
})

test('ties sort by shipped impact and then gap ID', () => {
  const ranking = rankGaps(syntheticGapDataset(specs), query)
  const order = ranking.ranked.map((gap) => gap.position)
  assert.equal(order[0], 'p90')
  assert.equal(order[1], 'p45')
  assert.ok(order.indexOf('pA') < order.indexOf('pB'))
  assert.ok(order.indexOf('pB') < order.indexOf('pTail'))
})

test('unmodelled gaps are separate with null impact', () => {
  const ranking = rankGaps(syntheticGapDataset(specs), query)
  assert.deepEqual(ranking.unmodelled.map((gap) => gap.position), ['pNone'])
  for (const gap of ranking.unmodelled) {
    assert.equal(gap.impact, null)
    assert.equal(gap.shipped, null)
  }
})

test('a single-outcome gap is modelled with zero impact', () => {
  const dataset = syntheticGapDataset(specs)
  dataset.sources = dataset.sources.filter((source) => source.id !== 'C-pA-A')
  const ranking = rankGaps(dataset, query)
  const gap = ranking.ranked.find((item) => item.position === 'pA')
  assert.ok(gap)
  assert.equal(gap.impact, 0)
  assert.equal(gap.shipped, 0)
  assert.equal(gap.outcomes.length, 1)
})

test('ranking is independent of candidate order and does not mutate the dataset', () => {
  const dataset = syntheticGapDataset(specs)
  const before = structuredClone(dataset)
  const first = rankGaps(dataset, query)
  dataset.candidates.reverse()
  const second = rankGaps(dataset, query)
  assert.deepEqual(
    first.ranked.map((gap) => [gap.position, gap.impact, gap.shipped]),
    second.ranked.map((gap) => [gap.position, gap.impact, gap.shipped])
  )
  dataset.candidates.reverse()
  assert.deepEqual(dataset, before)
})
