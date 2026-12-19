import test from 'node:test'
import assert from 'node:assert/strict'
import {fixture} from '../src/engine/fixture.ts'
import {classify} from '../src/engine/classify.ts'
import {rankGaps} from '../src/engine/rank.ts'
import {admissibleCandidates, assertWhitelistedCandidate, simulate} from '../src/engine/simulate.ts'
import {normalize, physicalSource, q} from './engine-helpers.mjs'

function splitB202() {
  const dataset = fixture()
  const index = dataset.register.findIndex((row) => row.batchId === 'B-202')
  const row = dataset.register[index]
  dataset.register.splice(
    index,
    1,
    {...row, last: 900},
    {...row, first: 901, batchId: 'B-204'}
  )
  return dataset
}

const boltGap = (dataset, batchId) =>
  classify(dataset, q).gaps.find((gap) => gap.batchId === batchId && gap.position === 'bolt')

test('F-10 the exact 60/100 split does not leak a 160-unit resolution into either gap', () => {
  const dataset = splitB202()
  const first = boltGap(dataset, 'B-202')
  const second = boltGap(dataset, 'B-204')
  assert.equal(first.unitIds.length, 60)
  assert.equal(second.unitIds.length, 100)
  assert.deepEqual(first.options, [])
  assert.deepEqual(second.options, [])
  assert.throws(() => simulate(dataset, q, first, 'REC-103-B'), /INVALID_INPUT/)

  const ranking = rankGaps(dataset, q)
  assert.equal(ranking.ranked.length, 0)
  assert.equal(ranking.unmodelled.filter((gap) => gap.position === 'bolt').length, 2)
})

test('F-10 a cross-batch candidate is unavailable to each batch-specific gap', () => {
  const dataset = splitB202()
  const gap = boltGap(dataset, 'B-202')
  assert.deepEqual(admissibleCandidates(dataset, q, gap), [])
  assert.throws(() => assertWhitelistedCandidate(dataset, q, gap, 'REC-103-B'), /INVALID_INPUT/)
})

test('F-10 a candidate extending beyond the gap scope is unavailable', () => {
  const dataset = splitB202()
  const candidate = {
    ...dataset.candidates[1],
    id: 'REC-EXT',
    first: 841,
    last: 950,
  }
  dataset.candidates.push(candidate)
  dataset.sources.push(physicalSource(candidate))
  assert.deepEqual(boltGap(dataset, 'B-202').options, [])
  assert.deepEqual(boltGap(dataset, 'B-204').options, [])
})

test('F-10 a candidate exactly matching one batch gap is admissible there only', () => {
  const dataset = splitB202()
  for (const [source, id] of [
    [dataset.candidates[0], 'REC-103-A-60'],
    [dataset.candidates[1], 'REC-103-B-60'],
  ]) {
    const candidate = {...source, id, first: 841, last: 900}
    dataset.candidates.push(candidate)
    dataset.sources.push(physicalSource(candidate))
  }

  const first = boltGap(dataset, 'B-202')
  const second = boltGap(dataset, 'B-204')
  assert.deepEqual(first.options, ['REC-103-A-60', 'REC-103-B-60'])
  assert.deepEqual(second.options, [])

  const result = simulate(dataset, q, first, 'REC-103-B-60')
  assert.equal(result.changedIds.length, 60)
  assert.equal(result.changedIds[0], 'U0841')
  assert.equal(result.changedIds[59], 'U0900')

  const ranking = rankGaps(dataset, q)
  assert.equal(ranking.ranked.length, 1)
  assert.equal(ranking.ranked[0].batchId, 'B-202')
  assert.equal(ranking.ranked[0].impact, 60)
  assert.equal(ranking.ranked[0].shipped, 60)
})

test('F-10 results are deterministic under register reordering', () => {
  const first = splitB202()
  const second = splitB202()
  second.register.reverse()
  assert.deepEqual(normalize(classify(first, q)), normalize(classify(second, q)))
  assert.deepEqual(
    rankGaps(first, q).unmodelled.map((gap) => [gap.subjectId, gap.impact, gap.shipped]),
    rankGaps(second, q).unmodelled.map((gap) => [gap.subjectId, gap.impact, gap.shipped])
  )
})

test('F-10 one evidence resolution is never represented by two gaps', () => {
  const dataset = splitB202()
  const candidate = {
    ...dataset.candidates[1],
    id: 'REC-103-B-60',
    first: 841,
    last: 900,
  }
  dataset.candidates.push(candidate)
  dataset.sources.push(physicalSource(candidate))

  const gaps = classify(dataset, q).gaps
  const offered = gaps.flatMap((gap) => gap.options)
  assert.equal(new Set(offered).size, offered.length)

  const rankedOutcomes = rankGaps(dataset, q).ranked.flatMap((gap) =>
    gap.outcomes.map((outcome) => outcome.outcomeId)
  )
  assert.equal(new Set(rankedOutcomes).size, rankedOutcomes.length)
})
