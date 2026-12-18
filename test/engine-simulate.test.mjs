import test from 'node:test'
import assert from 'node:assert/strict'
import {fixture} from '../src/engine/fixture.ts'
import {classify} from '../src/engine/classify.ts'
import {
  admissibleCandidates,
  assertWhitelistedCandidate,
  simulate,
} from '../src/engine/simulate.ts'
import {assertInvariants, flat, normalize, q} from './engine-helpers.mjs'

const boltGap = (dataset = fixture()) => classify(dataset, q).gaps.find((gap) => gap.position === 'bolt')

function unitRange(first, last) {
  return Array.from({length: last - first + 1}, (_, index) => `U${String(first + index).padStart(4, '0')}`)
}

function precautionary(counts) {
  let total = 0
  for (const state of ['C', 'U']) {
    for (const location of ['shipped', 'warehouse', 'unknown']) total += counts[state][location]
  }
  return total
}

test('both explicit outcomes recompute through F10 with exact changed IDs', () => {
  const baseline = classify(fixture(), q)
  for (const [outcome, expected] of [
    ['REC-103-A', [580, 420, 0, 0, 900, 500]],
    ['REC-103-B', [520, 320, 0, 0, 960, 600]],
  ]) {
    const result = simulate(fixture(), q, boltGap(), outcome)
    assert.equal(result.simulation, true)
    assert.deepEqual(result.before, baseline.counts)
    assert.deepEqual(flat(result.after), expected)
    assert.deepEqual(result.changedIds, unitRange(841, 1000))
    assert.equal(new Set(result.changedIds).size, 160)
  }
})

test('simulation preserves the dataset and saved classification', () => {
  const dataset = fixture()
  const before = structuredClone(dataset)
  const baseline = classify(dataset, q)
  const saved = structuredClone(baseline)
  const gap = boltGap(dataset)
  const first = simulate(dataset, q, gap, 'REC-103-A')
  const second = simulate(dataset, q, gap, 'REC-103-A')
  assert.deepEqual(first, second)
  assert.deepEqual(dataset, before)
  assert.deepEqual(normalize(classify(dataset, q)), normalize(saved))
})

test('candidate ordering does not change simulation', () => {
  const first = simulate(fixture(), q, boltGap(), 'REC-103-B')
  const dataset = fixture()
  dataset.candidates.reverse()
  const second = simulate(dataset, q, boltGap(dataset), 'REC-103-B')
  assert.deepEqual(first, second)
})

test('forged, unrelated and non-candidate identifiers are rejected', () => {
  const dataset = fixture()
  const gap = boltGap(dataset)
  for (const id of ['NOPE', 'PR-102']) {
    assert.throws(() => simulate(dataset, q, gap, id), /INVALID_INPUT/, id)
  }
  dataset.candidates.push({...dataset.candidates[0], id: 'UNRELATED', supersedesId: undefined})
  assert.throws(() => simulate(dataset, q, gap, 'UNRELATED'), /INVALID_INPUT/)
})

test('wrong supplier, part, assembly, position and range are rejected', () => {
  const mutations = [
    (dataset) => {
      dataset.candidates.find((row) => row.id === 'REC-103-B').supplierId = 'S2'
    },
    (dataset) => {
      dataset.candidates.find((row) => row.id === 'REC-103-B').partId = 'BC-BOLT-2'
    },
    (dataset) => {
      dataset.candidates.find((row) => row.id === 'REC-103-B').assemblyId = 'A-102'
    },
    (dataset) => {
      dataset.candidates.find((row) => row.id === 'REC-103-B').position = 'washer'
    },
    (dataset) => {
      dataset.candidates.find((row) => row.id === 'REC-103-B').last = 999
    },
  ]
  for (const mutate of mutations) {
    const dataset = fixture()
    mutate(dataset)
    assert.throws(() => simulate(dataset, q, boltGap(dataset), 'REC-103-B'), /INVALID_INPUT/)
  }
})

test('invalid supersession and conflicting overlays are rejected', () => {
  const noLineage = fixture()
  delete noLineage.candidates.find((row) => row.id === 'REC-103-B').supersedesId
  assert.throws(() => simulate(noLineage, q, boltGap(noLineage), 'REC-103-B'), /INVALID_INPUT/)

  const dataset = fixture()
  assert.throws(
    () => simulate(dataset, q, boltGap(dataset), 'REC-103-B', {activeRecordIds: ['REC-103-A']}),
    /INVALID_INPUT/
  )
})

test('unavailable evidence is not offered', () => {
  const dataset = fixture()
  dataset.sources = dataset.sources.filter((source) => source.id !== 'REC-103-B')
  const gap = boltGap(dataset)
  assert.deepEqual(gap.options, ['REC-103-A'])
  assert.throws(() => simulate(dataset, q, gap, 'REC-103-B'), /INVALID_INPUT/)
})

test('admissible candidates and whitelist agree with the canonical gap', () => {
  const dataset = fixture()
  const gap = boltGap(dataset)
  assert.deepEqual(
    admissibleCandidates(dataset, q, gap).map((row) => row.id),
    ['REC-103-A', 'REC-103-B']
  )
  assert.equal(assertWhitelistedCandidate(dataset, q, gap, 'REC-103-A').id, 'REC-103-A')
  assert.throws(() => assertWhitelistedCandidate(dataset, q, gap, 'NOPE'), /INVALID_INPUT/)
})

test('a changed classification can leave the precautionary scope unchanged', () => {
  const baseline = classify(fixture(), q)
  const result = simulate(fixture(), q, boltGap(), 'REC-103-A')
  assert.equal(precautionary(baseline.counts), 1000)
  assert.equal(precautionary(result.after), 1000)
  assert.equal(result.changedIds.length, 160)
})

test('outcomes producing identical classifications yield an empty diff', () => {
  const dataset = fixture()
  dataset.register[1].requiredPositions = ['bolt', 'washer']
  const baseline = classify(dataset, q)
  const gap = baseline.gaps.find((item) => item.position === 'bolt')
  const result = simulate(dataset, q, gap, 'REC-103-B')
  assert.deepEqual(result.before, result.after)
  assert.deepEqual(result.changedIds, [])
  assertInvariants(baseline)
})
