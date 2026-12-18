import test from 'node:test'
import assert from 'node:assert/strict'
import {fixture} from '../src/engine/fixture.ts'
import {classify} from '../src/engine/classify.ts'
import {
  applyVerifiedEvidence,
  createRevisionSnapshot,
  decodeUnitStates,
  diffRevisions,
  encodeUnitStates,
} from '../src/engine/snapshot.ts'
import {q} from './engine-helpers.mjs'

const meta = {
  investigationId: 'inv-4471',
  revision: 1,
  parent: null,
  at: '2026-12-18T04:30:00Z',
  reviewerId: 'reviewer-1',
  reason: 'Baseline',
}

function measure(run) {
  run()
  const timings = []
  for (let index = 0; index < 10; index++) {
    const start = performance.now()
    run()
    timings.push(performance.now() - start)
  }
  const sorted = [...timings].sort((left, right) => left - right)
  return {timings, median: (sorted[4] + sorted[5]) / 2, maximum: sorted[sorted.length - 1]}
}

function report(label, result) {
  console.log(`${label} timings (ms):`, result.timings.map((value) => value.toFixed(2)).join(', '))
  console.log(`${label} median (ms):`, result.median.toFixed(2), 'maximum (ms):', result.maximum.toFixed(2))
}

test('ten warm snapshot creation measurements', () => {
  const dataset = fixture()
  const classification = classify(dataset, q)
  const result = measure(() => createRevisionSnapshot(dataset, classification, meta))
  report('snapshot creation', result)
  assert.equal(result.timings.length, 10)
  assert.ok(result.median < 1000)
  assert.ok(result.maximum < 5000)
})

test('ten warm interval encoding and decoding measurements', () => {
  const classification = classify(fixture(), q)
  const result = measure(() =>
    decodeUnitStates(encodeUnitStates(classification.units), {expectedUnits: 2400})
  )
  report('interval encode/decode', result)
  assert.equal(result.timings.length, 10)
  assert.ok(result.median < 1000)
  assert.ok(result.maximum < 5000)
})

test('ten warm revision comparison measurements', () => {
  const dataset = fixture()
  const classification = classify(dataset, q)
  const first = createRevisionSnapshot(dataset, classification, meta)
  const gap = classification.gaps.find((item) => item.position === 'bolt')
  const second = applyVerifiedEvidence(dataset, first, {
    investigationId: first.investigationId,
    expectedRevision: 1,
    subjectId: gap.subjectId,
    candidateId: 'REC-103-B',
    reason: 'Verified consumption record',
    confirmed: true,
    reviewerId: 'reviewer-1',
    at: '2026-12-18T05:00:00Z',
  }).snapshot
  const result = measure(() => diffRevisions(first, second))
  report('revision comparison', result)
  assert.equal(result.timings.length, 10)
  assert.ok(result.median < 1000)
  assert.ok(result.maximum < 5000)
})

test('ten warm verified revision transition measurements', () => {
  const dataset = fixture()
  const classification = classify(dataset, q)
  const first = createRevisionSnapshot(dataset, classification, meta)
  const gap = classification.gaps.find((item) => item.position === 'bolt')
  const request = {
    investigationId: first.investigationId,
    expectedRevision: 1,
    subjectId: gap.subjectId,
    candidateId: 'REC-103-B',
    reason: 'Verified consumption record',
    confirmed: true,
    reviewerId: 'reviewer-1',
    at: '2026-12-18T05:00:00Z',
  }
  const result = measure(() => applyVerifiedEvidence(dataset, first, request))
  report('verified revision transition', result)
  assert.equal(result.timings.length, 10)
  assert.ok(result.median < 1000)
  assert.ok(result.maximum < 5000)
})
