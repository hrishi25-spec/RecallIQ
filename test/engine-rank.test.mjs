import test from 'node:test'
import assert from 'node:assert/strict'
import {fixture} from '../src/engine/fixture.ts'
import {rankGaps} from '../src/engine/rank.ts'
import {q, overlappingGapSpecs as specs, syntheticGapDataset} from './engine-helpers.mjs'

const query = {...q, datasetVersion: 'v1'}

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
