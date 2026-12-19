import test from 'node:test'
import assert from 'node:assert/strict'
import {fixture} from '../src/engine/fixture.ts'
import {classify} from '../src/engine/classify.ts'
import {applyVerifiedEvidence, createRevisionSnapshot} from '../src/engine/snapshot.ts'
import {
  explain,
  investigate,
  investigateRevision,
  projectHistory,
  simulateRevision,
} from '../src/engine/investigate.ts'
import {q} from './engine-helpers.mjs'

const meta = {
  investigationId: 'inv-4471',
  revision: 1,
  parent: null,
  at: '2026-12-18T04:30:00Z',
  reviewerId: 'reviewer-1',
  reason: 'Baseline',
}
const ref = {investigationId: 'inv-4471', revision: 1}
const roundTrip = (value) => JSON.parse(JSON.stringify(value))

function baseline() {
  const dataset = fixture()
  const classification = classify(dataset, q)
  const revision = createRevisionSnapshot(dataset, classification, meta)
  return {dataset, classification, revision}
}

function secondRevision() {
  const {dataset, classification, revision} = baseline()
  const gap = classification.gaps.find((item) => item.position === 'bolt')
  return applyVerifiedEvidence(dataset, revision, {
    investigationId: revision.investigationId,
    expectedRevision: revision.revision,
    subjectId: gap.subjectId,
    candidateId: 'REC-103-B',
    reason: 'Verified consumption record',
    confirmed: true,
    reviewerId: 'reviewer-1',
    at: '2026-12-18T05:00:00Z',
  }).snapshot
}

test('F-16 physical evidence drift is rejected by every dataset-backed historical path', () => {
  const {dataset, revision} = baseline()
  const changed = structuredClone(dataset)
  changed.candidates.find((row) => row.id === 'REC-103-B').lotId = '4471'
  const source = changed.sources.find((row) => row.id === 'REC-103-B')
  source.lotId = '4471'
  source.version = '2'

  assert.throws(
    () => simulateRevision(changed, revision, {ref, gapId: 'EC-001', outcomeId: 'REC-103-B'}),
    /INVALID_INPUT/
  )
  assert.throws(() => explain(changed, revision, {ref, batchId: 'B-202'}), /INVALID_INPUT/)
  assert.throws(
    () => projectHistory([revision], {investigationId: 'inv-4471'}, changed),
    /INVALID_INPUT/
  )
})

test('F-16 unchanged physical evidence still simulates correctly', () => {
  const {dataset, revision} = baseline()
  const result = simulateRevision(dataset, revision, {
    ref,
    gapId: 'EC-001',
    outcomeId: 'REC-103-B',
  })
  assert.deepEqual(result.after.U, {shipped: 0, warehouse: 0, unknown: 0})
  assert.deepEqual(result.after.X, {shipped: 960, warehouse: 600, unknown: 0})
})

test('F-16 contextual source updates remain allowed', () => {
  const {dataset, revision} = baseline()
  dataset.sources.find((source) => source.id === 'DEV-042').version = '2'
  const result = simulateRevision(dataset, revision, {
    ref,
    gapId: 'EC-001',
    outcomeId: 'REC-103-B',
  })
  assert.equal(result.changedIds.length, 160)
})

test('F-16 investigation source versions pin candidate physical evidence', () => {
  const snapshot = investigate(fixture(), q, {
    investigationId: 'demo-1',
    revision: 1,
    parent: null,
    at: '2026-12-18T04:30:00Z',
    reviewerId: null,
    reason: 'Baseline',
  })
  assert.equal(snapshot.sourceVersions['REC-103-B'], '1')
  assert.equal(snapshot.sourceVersions['REC-103-A'], '1')
})

test('F-17 history rejects JSON round-trip metadata and summary corruption', () => {
  const {revision} = baseline()
  for (const mutate of [
    (value) => {
      value.at = 'oops'
    },
    (value) => {
      value.batches = []
    },
    (value) => {
      value.gaps = []
    },
  ]) {
    const tampered = roundTrip(revision)
    mutate(tampered)
    assert.throws(
      () => projectHistory([tampered], {investigationId: 'inv-4471'}),
      /INVALID_INPUT/
    )
  }
})

test('F-17 valid history round-trips and preserves resolved empty gaps', () => {
  const {revision} = baseline()
  const second = secondRevision()
  const history = projectHistory([revision, second], {investigationId: 'inv-4471'})
  assert.deepEqual(history.revisions.map((item) => item.revision), [2, 1])
  assert.deepEqual(history.revisions[0].gaps, [])
  assert.equal(history.revisions[1].gaps[0].impact, null)

  const roundTripped = projectHistory([roundTrip(revision)], {investigationId: 'inv-4471'})
  assert.equal(roundTripped.revisions.length, 1)
})

test('F-17 structural-only acceptance is distinguished from canonical history', () => {
  const {dataset, revision} = baseline()
  const tampered = roundTrip(revision)
  tampered.gaps[0].options = ['REC-103-A']
  assert.equal(
    projectHistory([tampered], {investigationId: 'inv-4471'}).revisions.length,
    1
  )
  assert.throws(
    () => projectHistory([tampered], {investigationId: 'inv-4471'}, dataset),
    /INVALID_INPUT/
  )
})

test('F-18 supplied gap projections are allowlisted and stripped', () => {
  const {revision} = baseline()
  const supplied = revision.gaps.map((gap) => ({
    ...gap,
    overlay: ['REC-103-B'],
    expectedUnits: 2400,
    activeRecordIds: ['x'],
  }))
  const wire = investigateRevision(revision, supplied)
  assert.deepEqual(Object.keys(wire.gaps[0]).sort(), [
    'batchId',
    'gapId',
    'impact',
    'options',
    'question',
    'required',
    'shipped',
    'team',
  ])
  const serialized = JSON.stringify(wire)
  for (const field of ['subjectId', 'position', 'unitIds', 'overlay', 'expectedUnits', 'activeRecordIds']) {
    assert.equal(serialized.includes(`"${field}"`), false, field)
  }
})

test('F-18 compatible internal gap fields are accepted and stripped', () => {
  const {revision} = baseline()
  const wire = investigateRevision(revision, revision.gaps)
  assert.equal(wire.gaps.length, 1)
  assert.equal(wire.gaps[0].impact, null)
  assert.equal(wire.gaps[0].shipped, null)
  assert.equal('subjectId' in wire.gaps[0], false)
})

test('F-20 ranking metadata is bounded by the saved revision', () => {
  const {revision} = baseline()
  const canonical = revision.gaps[0]
  for (const gap of [
    {...canonical, impact: 160, shipped: 60},
    {...canonical, impact: 100, shipped: 0},
    {...canonical, impact: 100, shipped: 50},
    {...canonical, impact: 0, shipped: 0},
    {...canonical, impact: null, shipped: null},
  ]) {
    assert.doesNotThrow(() => investigateRevision(revision, [gap]))
  }
  for (const gap of [
    {...canonical, impact: 160, shipped: 0},
    {...canonical, impact: 101, shipped: 0},
    {...canonical, impact: 160, shipped: 59},
    {...canonical, impact: 99999, shipped: 5000},
    {...canonical, impact: 161, shipped: 60},
    {...canonical, impact: 160, shipped: 61},
    {...canonical, impact: 160, shipped: null},
    {...canonical, impact: 2400, shipped: 0},
    {...canonical, impact: -1, shipped: 0},
    {...canonical, impact: 1.5, shipped: 0},
  ]) {
    assert.throws(() => investigateRevision(revision, [gap]), /INVALID_INPUT/)
  }
})

test('F-18 incompatible or malformed gap projections are rejected', () => {
  const {revision} = baseline()
  const canonical = revision.gaps[0]
  const cases = [
    [],
    [{...canonical, gapId: 'EC-999'}],
    [{...canonical}, {...canonical, gapId: 'EC-002'}],
    [{...canonical, options: ['FAKE']}],
    [{...canonical, subjectId: 'fake'}],
    [{...canonical, position: 'washer'}],
    [{...canonical, unitIds: canonical.unitIds.slice(0, 1)}],
    [{...canonical, impact: -1}],
    [{...canonical, impact: 1.5}],
    [{...canonical, impact: 10, shipped: 11}],
    [{...canonical, impact: 10, shipped: null}],
    [{...canonical, impact: null, shipped: 0}],
    [{...canonical, options: [], impact: 160}],
    null,
  ]
  for (const supplied of cases) {
    assert.throws(() => investigateRevision(revision, supplied), /INVALID_INPUT/)
  }
})
