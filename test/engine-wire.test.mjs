import test from 'node:test'
import assert from 'node:assert/strict'
import {fixture} from '../src/engine/fixture.ts'
import {classify} from '../src/engine/classify.ts'
import {
  applyVerifiedEvidence,
  createRevisionSnapshot,
} from '../src/engine/snapshot.ts'
import {
  commitEvidence,
  explain,
  investigate,
  investigateRevision,
  investigationSourceVersions,
  simulateRevision,
} from '../src/engine/investigate.ts'
import {q, reordered} from './engine-helpers.mjs'

const meta = {
  investigationId: 'demo-1',
  revision: 1,
  parent: null,
  at: '2026-12-18T04:30:00Z',
  reviewerId: null,
  reason: 'Baseline',
}
const ref = {investigationId: 'demo-1', revision: 1}
const trusted = {reviewerId: 'reviewer-1', at: '2026-12-18T05:00:00Z'}

function baseline(dataset = fixture(), lot = q) {
  const classification = classify(dataset, lot)
  const revision = createRevisionSnapshot(dataset, classification, {
    ...meta,
    sourceVersions: investigationSourceVersions(dataset, classification.query),
  })
  return {dataset, lot, classification, revision}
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

test('wire investigation matches 4471 baseline and EC-001', () => {
  const snapshot = investigate(fixture(), q, meta)
  assert.deepEqual(snapshot.counts.C, {shipped: 520, warehouse: 320, unknown: 0})
  assert.deepEqual(snapshot.counts.U, {shipped: 60, warehouse: 100, unknown: 0})
  assert.deepEqual(snapshot.counts.X, {shipped: 900, warehouse: 500, unknown: 0})
  assert.equal(snapshot.gaps.length, 1)
  assert.equal(snapshot.gaps[0].gapId, 'EC-001')
  assert.equal(snapshot.gaps[0].impact, 160)
  assert.equal(snapshot.gaps[0].shipped, 60)
})

test('wire investigation matches 4472 control including warehouse 600', () => {
  const snapshot = investigate(fixture(), {...q, lotId: '4472'}, meta)
  assert.deepEqual(snapshot.counts.C, {shipped: 900, warehouse: 500, unknown: 0})
  assert.deepEqual(snapshot.counts.U, {shipped: 60, warehouse: 100, unknown: 0})
  assert.deepEqual(snapshot.counts.X, {shipped: 520, warehouse: 320, unknown: 0})
  assert.equal(snapshot.counts.C.warehouse + snapshot.counts.U.warehouse, 600)
})

test('wire simulation preserves both EC-001 outcomes and precautionary scope', () => {
  const {dataset, revision} = baseline()
  for (const [outcome, expected, scope] of [
    ['REC-103-A', [580, 420, 0, 0, 900, 500], 1000],
    ['REC-103-B', [520, 320, 0, 0, 960, 600], 840],
  ]) {
    const result = simulateRevision(dataset, revision, {ref, gapId: 'EC-001', outcomeId: outcome})
    assert.equal(result.simulation, true)
    assert.deepEqual(result.changedIds, unitRange(841, 1000))
    assert.equal(new Set(result.changedIds).size, 160)
    const flat = ['C', 'U', 'X'].flatMap((state) => [result.after[state].shipped, result.after[state].warehouse])
    assert.deepEqual(flat, expected)
    assert.equal(precautionary(result.after), scope)
  }
})

test('B-202 explanation returns provenance and excludes BC-BOLT-2', () => {
  const {dataset, revision} = baseline()
  const result = explain(dataset, revision, {ref, batchId: 'B-202'})
  const sourceIds = result.sources.map((source) => source.id)
  assert.ok(sourceIds.includes('PR-103'))
  assert.ok(sourceIds.includes('DEV-042'))
  assert.ok(!sourceIds.includes('NEG-01'))
  assert.deepEqual(result.candidates.map((candidate) => candidate.id), ['REC-103-A', 'REC-103-B'])
  assert.ok(result.edges.length > 0)
  assert.ok(result.reasons.includes('TARGET_PROVISIONAL'))
})

test('unknown batches and stale revision references are rejected', () => {
  const {dataset, revision} = baseline()
  assert.throws(() => explain(dataset, revision, {ref, batchId: 'B-999'}), /INVALID_INPUT/)
  assert.throws(
    () => simulateRevision(dataset, revision, {ref: {...ref, revision: 2}, gapId: 'EC-001', outcomeId: 'REC-103-B'}),
    (error) => error.code === 'STALE_REVISION'
  )
  assert.throws(
    () => explain(dataset, revision, {ref: {...ref, investigationId: 'other'}, batchId: 'B-202'}),
    /INVALID_INPUT/
  )
})

test('forged or unrelated wire simulation combinations are rejected', () => {
  const {dataset, revision} = baseline()
  assert.throws(
    () => simulateRevision(dataset, revision, {ref, gapId: 'EC-999', outcomeId: 'REC-103-B'}),
    /INVALID_INPUT/
  )
  assert.throws(
    () => simulateRevision(dataset, revision, {ref, gapId: 'EC-001', outcomeId: 'PR-102'}),
    /INVALID_INPUT/
  )
  assert.throws(
    () =>
      simulateRevision(dataset, revision, {
        ref: {...ref, investigationId: 'other'},
        gapId: 'EC-001',
        outcomeId: 'REC-103-B',
      }),
    /INVALID_INPUT/
  )
})

test('unknown lots and leading-zero identities follow exact matching', () => {
  assert.throws(() => investigate(fixture(), {...q, lotId: '9999'}, meta), /UNKNOWN_LOT/)
  assert.throws(() => investigate(fixture(), {...q, lotId: '04471'}, meta), /UNKNOWN_LOT/)
  const snapshot = investigate(fixture(), {...q, lotId: ' 4471 '}, meta)
  assert.equal(snapshot.lot.lotId, '4471')
})

test('historical revision reopening stays on saved classifications', () => {
  const {dataset, classification, revision} = baseline()
  const subject = classification.gaps.find((gap) => gap.position === 'bolt').subjectId
  const second = applyVerifiedEvidence(dataset, revision, {
    investigationId: revision.investigationId,
    expectedRevision: 1,
    subjectId: subject,
    candidateId: 'REC-103-B',
    reason: 'Verified consumption record',
    confirmed: true,
    ...trusted,
  }).snapshot
  const reopened = investigateRevision(revision)
  assert.deepEqual(reopened.counts, revision.counts)
  assert.deepEqual(reopened.batches, revision.batches)
  assert.deepEqual(reopened.sourceVersions, revision.sourceVersions)
  assert.equal(reopened.gaps[0].impact, null)
  assert.equal(investigateRevision(second).revision, 2)
  assert.deepEqual(investigateRevision(second).counts.U, {shipped: 0, warehouse: 0, unknown: 0})
})

test('commitEvidence wire projection maps recordId to its canonical subject', () => {
  const {dataset} = baseline()
  const result = commitEvidence(
    dataset,
    baseline().revision,
    {
      investigationId: 'demo-1',
      expectedRevision: 1,
      recordId: 'REC-103-B',
      reason: 'Verified consumption record',
      confirmed: true,
    },
    trusted
  )
  assert.equal(result.snapshot.revision, 2)
  assert.deepEqual(result.diff.changedIds, unitRange(841, 1000))
  assert.throws(
    () =>
      commitEvidence(
        dataset,
        baseline().revision,
        {
          investigationId: 'demo-1',
          expectedRevision: 2,
          recordId: 'REC-103-B',
          reason: 'Verified consumption record',
          confirmed: true,
        },
        trusted
      ),
    (error) => error.code === 'STALE_REVISION'
  )
})

test('cross-batch candidate restrictions survive the wire adapter', () => {
  const dataset = fixture()
  const index = dataset.register.findIndex((row) => row.batchId === 'B-202')
  const row = dataset.register[index]
  dataset.register.splice(index, 1, {...row, last: 900}, {...row, first: 901, batchId: 'B-204'})
  const {classification, revision} = baseline(dataset)
  const gap = classification.gaps.find((item) => item.batchId === 'B-202' && item.position === 'bolt')
  assert.throws(
    () => simulateRevision(dataset, revision, {ref, gapId: gap.gapId, outcomeId: 'REC-103-B'}),
    /INVALID_INPUT/
  )
})

test('missing source coverage is honest and unmodelled gaps keep null impact', () => {
  const dataset = fixture()
  dataset.sources = dataset.sources.filter((source) => source.id !== 'PR-104')
  const snapshot = investigate(dataset, q, meta)
  const gap = snapshot.gaps.find((item) => item.batchId === 'B-203')
  assert.ok(gap)
  assert.equal(gap.impact, null)
  assert.equal(gap.shipped, null)
})

test('wire output is plain JSON, round-trips and leaks no internal fields', () => {
  const snapshot = investigate(fixture(), q, meta)
  assert.deepEqual(JSON.parse(JSON.stringify(snapshot)), snapshot)
  const serialized = JSON.stringify(snapshot)
  for (const field of [
    'subjectId',
    'position',
    'unitIds',
    'overlay',
    'expectedUnits',
    'activeRecordIds',
    'supersededRecordIds',
  ]) {
    assert.equal(serialized.includes(`"${field}"`), false, field)
  }
  assert.deepEqual(Object.keys(snapshot.gaps[0]).sort(), [
    'batchId',
    'gapId',
    'impact',
    'options',
    'question',
    'required',
    'shipped',
    'team',
  ])
})

test('wire output is deterministic under record reordering', () => {
  assert.deepEqual(investigate(fixture(), q, meta), investigate(reordered(fixture()), q, meta))
})

test('wire projections do not share mutable references', () => {
  const first = investigate(fixture(), q, meta)
  const second = investigate(fixture(), q, meta)
  assert.notEqual(first.counts, second.counts)
  assert.notEqual(first.batches, second.batches)
  assert.notEqual(first.gaps, second.gaps)
  first.counts.C.shipped = 0
  assert.equal(second.counts.C.shipped, 520)
})
