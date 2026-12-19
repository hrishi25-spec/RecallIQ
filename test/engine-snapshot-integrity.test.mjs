import test from 'node:test'
import assert from 'node:assert/strict'
import {fixture} from '../src/engine/fixture.ts'
import {classify} from '../src/engine/classify.ts'
import {
  applyVerifiedEvidence,
  createRevisionSnapshot,
  diffRevisions,
  sourceVersionsOf,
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

const roundTrip = (value) => JSON.parse(JSON.stringify(value))

function revision1(dataset = fixture(), overrides = {}) {
  const classification = classify(dataset, q)
  const snapshot = createRevisionSnapshot(dataset, classification, {...meta, ...overrides})
  return {dataset, classification, snapshot}
}

function request(previous, subjectId, candidateId = 'REC-103-B') {
  return {
    investigationId: previous.investigationId,
    expectedRevision: previous.revision,
    subjectId,
    candidateId,
    reason: 'Verified consumption record',
    confirmed: true,
    reviewerId: 'reviewer-1',
    at: '2026-12-18T05:00:00Z',
  }
}

function commit(dataset, previous, subjectId, candidateId = 'REC-103-B') {
  return applyVerifiedEvidence(dataset, previous, request(previous, subjectId, candidateId))
}

function boltSubject(classification) {
  return classification.gaps.find((gap) => gap.position === 'bolt').subjectId
}

function reverseKeys(value) {
  if (Array.isArray(value)) return value.map(reverseKeys)
  if (value && typeof value === 'object') {
    return Object.fromEntries(
      Object.entries(value)
        .reverse()
        .map(([key, item]) => [key, reverseKeys(item)])
    )
  }
  return value
}

test('F-12 JSON round-trip rejects invalid parent ancestry', () => {
  const {dataset, classification, snapshot} = revision1()
  const tampered = roundTrip(snapshot)
  tampered.parent = 42
  assert.throws(
    () => commit(dataset, tampered, boltSubject(classification)),
    /INVALID_INPUT/
  )
})

test('F-12 rejects invalid revision metadata after reopening', () => {
  const {snapshot} = revision1()
  for (const mutate of [
    (value) => {
      value.parent = 1
    },
    (value) => {
      value.revision = 0
    },
    (value) => {
      value.revision = 1.5
    },
    (value) => {
      value.reviewerId = ''
    },
    (value) => {
      value.reason = '   '
    },
    (value) => {
      value.at = '2026-12-18 04:30:00'
    },
  ]) {
    const tampered = roundTrip(snapshot)
    mutate(tampered)
    assert.throws(() => diffRevisions(snapshot, tampered), /INVALID_INPUT/)
  }
})

test('F-12 revision 2 validates parent and reviewer metadata', () => {
  const {dataset, classification, snapshot} = revision1()
  const second = commit(dataset, snapshot, boltSubject(classification)).snapshot
  for (const mutate of [
    (value) => {
      value.parent = 42
    },
    (value) => {
      value.reviewerId = null
    },
  ]) {
    const tampered = roundTrip(second)
    mutate(tampered)
    assert.throws(() => diffRevisions(snapshot, tampered), /INVALID_INPUT/)
  }
})

test('F-12 creation rejects malformed revision metadata and keeps a null baseline reviewer', () => {
  const {dataset, classification} = revision1()
  for (const bad of [
    {...meta, parent: 42},
    {...meta, revision: 0},
    {...meta, at: 'yesterday'},
    {...meta, reason: '   '},
    {...meta, reviewerId: ''},
  ]) {
    assert.throws(() => createRevisionSnapshot(dataset, classification, bad), /INVALID_INPUT/)
  }
  const baseline = createRevisionSnapshot(dataset, classification, {...meta, reviewerId: null})
  assert.equal(baseline.reviewerId, null)
})

test('F-12 a valid JSON round-trip still transitions revision 1 to revision 2', () => {
  const {dataset, classification, snapshot} = revision1()
  const result = commit(dataset, roundTrip(snapshot), boltSubject(classification))
  assert.equal(result.snapshot.revision, 2)
  assert.deepEqual(result.diff.changedIds.slice(0, 1), ['U0841'])
  assert.deepEqual(result.diff.changedIds.slice(-1), ['U1000'])
})

test('F-13 fabricated source identities are rejected', () => {
  const {dataset, classification, snapshot} = revision1()
  const tampered = roundTrip(snapshot)
  tampered.sourceVersions.FAKE = '1'
  assert.throws(
    () => commit(dataset, tampered, boltSubject(classification)),
    /INVALID_INPUT/
  )
})

test('F-13 missing required physical versions are rejected', () => {
  const {dataset, classification, snapshot} = revision1()
  const tampered = roundTrip(snapshot)
  delete tampered.sourceVersions['PR-102']
  assert.throws(
    () => commit(dataset, tampered, boltSubject(classification)),
    /INVALID_INPUT/
  )
})

test('F-13 unexpected physical evidence version drift is rejected', () => {
  const {dataset, classification, snapshot} = revision1()
  dataset.sources.find((source) => source.id === 'REC-103-B').version = '2'
  assert.throws(
    () => commit(dataset, snapshot, boltSubject(classification)),
    /INVALID_INPUT/
  )
})

test('F-13 valid unchanged evidence transitions and records new evidence', () => {
  const dataset = fixture()
  const classification = classify(dataset, q)
  const versions = sourceVersionsOf(dataset)
  delete versions['REC-103-B']
  const snapshot = createRevisionSnapshot(dataset, classification, {
    ...meta,
    sourceVersions: versions,
  })
  const result = commit(dataset, snapshot, boltSubject(classification))
  assert.equal(result.snapshot.revision, 2)
  assert.equal(result.snapshot.sourceVersions['REC-103-B'], '1')
})

test('F-13 contextual version updates do not overwrite recorded history', () => {
  const {dataset, classification, snapshot} = revision1()
  dataset.sources.find((source) => source.id === 'DEV-042').version = '2'
  const result = commit(dataset, snapshot, boltSubject(classification))
  assert.equal(result.snapshot.sourceVersions['DEV-042'], '1')
})

test('F-14 corrupted batch and gap summaries are rejected', () => {
  const {dataset, classification, snapshot} = revision1()
  const subject = boltSubject(classification)
  const mutations = [
    (value) => {
      value.batches = []
    },
    (value) => {
      value.gaps = []
    },
    (value) => {
      value.batches[0].counts.C.shipped += 1
    },
    (value) => {
      value.batches.push(value.batches[0])
    },
    (value) => {
      value.gaps[0].options = ['FAKE']
    },
    (value) => {
      value.gaps[0].unitIds = value.gaps[0].unitIds.slice(0, 1)
    },
  ]
  for (const mutate of mutations) {
    const tampered = roundTrip(snapshot)
    mutate(tampered)
    assert.throws(() => commit(dataset, tampered, subject), /INVALID_INPUT/)
  }
})

test('F-14 semantic summary comparison ignores object key ordering', () => {
  const {dataset, classification, snapshot} = revision1()
  const reordered = reverseKeys(roundTrip(snapshot))
  const result = commit(dataset, reordered, boltSubject(classification))
  assert.equal(result.snapshot.revision, 2)
})

test('F-15 incompatible batch identity is rejected before diffing', () => {
  const {snapshot} = revision1()
  const tampered = roundTrip(snapshot)
  tampered.units[0].batchId = 'B-999'
  assert.throws(() => diffRevisions(snapshot, tampered), /INVALID_INPUT/)
})

test('F-15 incompatible populations are rejected', () => {
  const {snapshot} = revision1()
  assert.throws(() => diffRevisions(snapshot, {...snapshot, expectedUnits: 2401}), /INVALID_INPUT/)
})

test('F-15 valid revision comparisons still distinguish exposure and location', () => {
  const {dataset, classification, snapshot} = revision1()
  const second = commit(dataset, snapshot, boltSubject(classification)).snapshot
  assert.deepEqual(diffRevisions(snapshot, second).changedIds, [
    ...Array.from({length: 160}, (_, index) => `U${String(841 + index).padStart(4, '0')}`),
  ])
  assert.deepEqual(diffRevisions(snapshot, second).changedIds.filter((id, index, all) => all.indexOf(id) !== index), [])
})
