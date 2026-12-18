import test from 'node:test'
import assert from 'node:assert/strict'
import {fixture} from '../src/engine/fixture.ts'
import {classify} from '../src/engine/classify.ts'
import {simulate} from '../src/engine/simulate.ts'
import {
  applyVerifiedEvidence,
  createRevisionSnapshot,
  decodeUnitStates,
  diffRevisions,
  encodeUnitStates,
  locationChangedIds,
  sourceVersionsOf,
} from '../src/engine/snapshot.ts'
import {q, reordered} from './engine-helpers.mjs'

const baselineMeta = {
  investigationId: 'inv-4471',
  revision: 1,
  parent: null,
  at: '2026-12-18T04:30:00Z',
  reviewerId: 'reviewer-1',
  reason: 'Baseline',
}

function revision1(dataset = fixture(), lotId = '4471', investigationId = 'inv-4471') {
  const classification = classify(dataset, {...q, lotId})
  const snapshot = createRevisionSnapshot(dataset, classification, {
    ...baselineMeta,
    investigationId,
  })
  return {dataset, classification, snapshot}
}

function commit(dataset, previous, candidateId, subjectId, expectedRevision = previous.revision) {
  return applyVerifiedEvidence(dataset, previous, {
    investigationId: previous.investigationId,
    expectedRevision,
    subjectId,
    candidateId,
    reason: 'Verified consumption record',
    confirmed: true,
    reviewerId: 'reviewer-1',
    at: '2026-12-18T05:00:00Z',
  })
}

function precautionary(counts) {
  let total = 0
  for (const state of ['C', 'U']) {
    for (const location of ['shipped', 'warehouse', 'unknown']) total += counts[state][location]
  }
  return total
}

function unitRange(first, last) {
  return Array.from({length: last - first + 1}, (_, index) => `U${String(first + index).padStart(4, '0')}`)
}

test('T06 creates revision 1 with the documented baseline', () => {
  const {snapshot} = revision1()
  assert.equal(snapshot.revision, 1)
  assert.equal(snapshot.parent, null)
  assert.deepEqual(snapshot.counts.C, {shipped: 520, warehouse: 320, unknown: 0})
  assert.deepEqual(snapshot.counts.U, {shipped: 60, warehouse: 100, unknown: 0})
  assert.deepEqual(snapshot.counts.X, {shipped: 900, warehouse: 500, unknown: 0})
  assert.deepEqual(snapshot.overlay, [])
})

test('T06 previews REC-103-B without mutating the revision or dataset', () => {
  const {dataset, classification, snapshot} = revision1()
  const savedDataset = structuredClone(dataset)
  const savedSnapshot = structuredClone(snapshot)
  const gap = classification.gaps.find((item) => item.position === 'bolt')
  const preview = simulate(dataset, q, gap, 'REC-103-B')
  assert.equal(preview.simulation, true)
  assert.deepEqual(dataset, savedDataset)
  assert.deepEqual(snapshot, savedSnapshot)
})

test('T06 applies verified REC-103-B exactly once into revision 2', () => {
  const {dataset, classification, snapshot} = revision1()
  const gap = classification.gaps.find((item) => item.position === 'bolt')
  const result = commit(dataset, snapshot, 'REC-103-B', gap.subjectId)
  assert.equal(result.snapshot.revision, 2)
  assert.equal(result.snapshot.parent, 1)
  assert.deepEqual(result.snapshot.counts.C, {shipped: 520, warehouse: 320, unknown: 0})
  assert.deepEqual(result.snapshot.counts.U, {shipped: 0, warehouse: 0, unknown: 0})
  assert.deepEqual(result.snapshot.counts.X, {shipped: 960, warehouse: 600, unknown: 0})
  assert.deepEqual(result.diff.changedIds, unitRange(841, 1000))
  assert.deepEqual(result.snapshot.overlay, ['REC-103-B'])
  assert.ok(result.snapshot.activeRecordIds.includes('REC-103-B'))
  assert.ok(result.snapshot.supersededRecordIds.includes('PR-103'))
})

test('T06 reopening revision 1 after revision 2 is unchanged', () => {
  const {dataset, classification, snapshot} = revision1()
  const saved = structuredClone(snapshot)
  const gap = classification.gaps.find((item) => item.position === 'bolt')
  commit(dataset, snapshot, 'REC-103-B', gap.subjectId)
  assert.deepEqual(snapshot, saved)
  assert.equal(snapshot.revision, 1)
})

test('T06 rejects a stale expected revision', () => {
  const {dataset, classification, snapshot} = revision1()
  const gap = classification.gaps.find((item) => item.position === 'bolt')
  const second = commit(dataset, snapshot, 'REC-103-B', gap.subjectId)
  assert.throws(
    () => commit(dataset, second.snapshot, 'REC-103-B', gap.subjectId, 1),
    (error) => error.code === 'STALE_REVISION'
  )
})

test('T06 rejects duplicate and conflicting evidence applications', () => {
  const {dataset, classification, snapshot} = revision1()
  const gap = classification.gaps.find((item) => item.position === 'bolt')
  const second = commit(dataset, snapshot, 'REC-103-B', gap.subjectId)
  assert.throws(() => commit(dataset, second.snapshot, 'REC-103-B', gap.subjectId), /INVALID_INPUT/)
  assert.throws(() => commit(dataset, second.snapshot, 'REC-103-A', gap.subjectId), /INVALID_INPUT/)
})

test('T06 changing DEV-042 approval alone produces zero exposure changes', () => {
  const first = revision1()
  const dataset = fixture()
  dataset.sources.find((source) => source.id === 'DEV-042').approval = {
    by: 'QA-02',
    at: '2026-12-18T09:00:00Z',
  }
  const second = revision1(dataset)
  const diff = diffRevisions(first.snapshot, second.snapshot)
  assert.deepEqual(diff.changedIds, [])
  assert.deepEqual(diff.before, diff.after)
})

test('T06 REC-103-A changes 160 classifications while preserving precautionary scope', () => {
  const {dataset, classification, snapshot} = revision1()
  const gap = classification.gaps.find((item) => item.position === 'bolt')
  const result = commit(dataset, snapshot, 'REC-103-A', gap.subjectId)
  assert.equal(result.diff.changedIds.length, 160)
  assert.deepEqual(result.diff.changedIds, unitRange(841, 1000))
  assert.equal(precautionary(snapshot.counts), 1000)
  assert.equal(precautionary(result.snapshot.counts), 1000)
})

test('T06 snapshot interval encoding round-trips exactly', () => {
  const {classification, snapshot} = revision1()
  const intervals = encodeUnitStates(classification.units)
  const decoded = decodeUnitStates(intervals, {expectedUnits: 2400})
  assert.equal(decoded.size, 2400)
  for (const [id, unit] of classification.units) {
    assert.deepEqual(decoded.get(id), {
      batchId: unit.batchId,
      state: unit.state,
      location: unit.location,
    })
  }
  const saved = decodeUnitStates(snapshot.units, {expectedUnits: snapshot.expectedUnits})
  assert.deepEqual(saved, decoded)
})

test('T06 rejects invalid, overlapping and incomplete intervals', () => {
  const valid = {first: 1, last: 2, batchId: 'B-1', state: 'C', location: 'shipped'}
  for (const intervals of [
    [{...valid, first: 3, last: 2}],
    [valid, {...valid, first: 2, last: 3}],
    [{...valid, batchId: ''}],
    [{...valid, state: 'Z'}],
    [{...valid, location: 'lost'}],
  ]) {
    assert.throws(() => decodeUnitStates(intervals), /INVALID_INPUT/)
  }
  assert.throws(() => decodeUnitStates([{...valid, last: 5}], {expectedUnits: 10}), /INCOMPLETE_SCOPE/)
})

test('T06 snapshot is immutable after source mutation', () => {
  const dataset = fixture()
  const {snapshot} = revision1(dataset)
  const saved = structuredClone(snapshot)
  dataset.records[0].lotId = '9999'
  dataset.sources[0].version = '99'
  dataset.events[0].state = 'warehouse'
  assert.deepEqual(snapshot, saved)
  assert.equal(Object.isFrozen(snapshot), true)
  assert.equal(Object.isFrozen(snapshot.counts), true)
  assert.equal(Object.isFrozen(snapshot.units), true)
})

test('T06 revisions share no mutable references', () => {
  const {dataset, classification, snapshot} = revision1()
  const gap = classification.gaps.find((item) => item.position === 'bolt')
  const second = commit(dataset, snapshot, 'REC-103-B', gap.subjectId).snapshot
  assert.notEqual(second.units, snapshot.units)
  assert.notEqual(second.counts, snapshot.counts)
  assert.notEqual(second.sourceVersions, snapshot.sourceVersions)
  assert.notEqual(second.batches, snapshot.batches)
  assert.notEqual(second.gaps, snapshot.gaps)
  assert.equal(Object.isFrozen(second), true)
})

test('T06 investigation isolation keeps the other investigation unchanged', () => {
  const dataset = fixture()
  const first = revision1(dataset)
  const other = revision1(dataset, '4472', 'inv-4472')
  const savedOther = structuredClone(other.snapshot)
  const gap = first.classification.gaps.find((item) => item.position === 'bolt')
  commit(dataset, first.snapshot, 'REC-103-B', gap.subjectId)
  assert.deepEqual(other.snapshot, savedOther)
  assert.deepEqual(classify(dataset, {...q, lotId: '4472'}).counts, {
    C: {shipped: 900, warehouse: 500, unknown: 0},
    U: {shipped: 60, warehouse: 100, unknown: 0},
    X: {shipped: 520, warehouse: 320, unknown: 0},
  })
})

test('T06 rejects a wrong dataset and incompatible populations', () => {
  const {dataset, classification, snapshot} = revision1()
  const gap = classification.gaps.find((item) => item.position === 'bolt')
  assert.throws(
    () => commit({...dataset, version: 'v2'}, snapshot, 'REC-103-B', gap.subjectId),
    /INVALID_INPUT/
  )
  assert.throws(() => diffRevisions(snapshot, {...snapshot, expectedUnits: 2401}), /INVALID_INPUT/)
  assert.throws(() => diffRevisions(snapshot, {...snapshot, investigationId: 'other'}), /INVALID_INPUT/)
  assert.throws(() => diffRevisions(snapshot, {...snapshot, datasetVersion: 'v2'}), /INVALID_INPUT/)
  assert.throws(() => diffRevisions(snapshot, {...snapshot, ruleVersion: 'v9'}), /INVALID_INPUT/)
})

test('T06 rejects caller-supplied overlay, simulation and totals', () => {
  const {dataset, classification, snapshot} = revision1()
  const gap = classification.gaps.find((item) => item.position === 'bolt')
  const request = {
    investigationId: snapshot.investigationId,
    expectedRevision: snapshot.revision,
    subjectId: gap.subjectId,
    candidateId: 'REC-103-B',
    reason: 'Verified consumption record',
    confirmed: true,
    reviewerId: 'reviewer-1',
    at: '2026-12-18T05:00:00Z',
  }
  for (const extra of [
    {activeRecordIds: ['REC-103-B']},
    {simulation: true},
    {diff: {before: snapshot.counts}},
    {counts: snapshot.counts},
  ]) {
    assert.throws(() => applyVerifiedEvidence(dataset, snapshot, {...request, ...extra}), /INVALID_INPUT/)
  }
})

test('T06 cross-batch candidate cannot be committed through a batch gap', () => {
  const dataset = fixture()
  const index = dataset.register.findIndex((row) => row.batchId === 'B-202')
  const row = dataset.register[index]
  dataset.register.splice(index, 1, {...row, last: 900}, {...row, first: 901, batchId: 'B-204'})
  const classification = classify(dataset, q)
  const snapshot = createRevisionSnapshot(dataset, classification, baselineMeta)
  const gap = classification.gaps.find((item) => item.batchId === 'B-202' && item.position === 'bolt')
  assert.throws(() => commit(dataset, snapshot, 'REC-103-B', gap.subjectId), /INVALID_INPUT/)
})

test('T06 snapshot output is deterministic under record reordering', () => {
  const first = fixture()
  const second = reordered(fixture())
  assert.deepEqual(
    createRevisionSnapshot(first, classify(first, q), baselineMeta),
    createRevisionSnapshot(second, classify(second, q), baselineMeta)
  )
})

test('T06 serialized snapshot stays within the storage budget', () => {
  const {snapshot} = revision1()
  const bytes = new TextEncoder().encode(JSON.stringify(snapshot)).length
  console.log('serialized revision-1 snapshot bytes:', bytes)
  assert.ok(bytes < 128 * 1024, `snapshot ${bytes} bytes`)
})

test('T06 location-only changes are reported separately from exposure diffs', () => {
  const first = revision1()
  const dataset = fixture()
  dataset.events[0].state = 'warehouse'
  const second = revision1(dataset)
  assert.deepEqual(diffRevisions(first.snapshot, second.snapshot).changedIds, [])
  assert.ok(locationChangedIds(first.snapshot, second.snapshot).length > 0)
})

test('T06 source versions are frozen per revision', () => {
  const {dataset, snapshot} = revision1()
  assert.deepEqual(snapshot.sourceVersions, sourceVersionsOf(dataset))
  const saved = structuredClone(snapshot.sourceVersions)
  dataset.sources[0].version = 'changed'
  assert.deepEqual(snapshot.sourceVersions, saved)
})
