import test from 'node:test'
import assert from 'node:assert/strict'
import {classify} from '../src/engine/classify.ts'
import {createRevisionSnapshot} from '../src/engine/snapshot.ts'
import {
  investigate,
  investigateRevision,
  projectHistory,
} from '../src/engine/investigate.ts'
import {rankGaps} from '../src/engine/rank.ts'
import {overlappingGapSpecs, q, syntheticGapDataset} from './engine-helpers.mjs'

const meta = {
  investigationId: 'inv-overlap',
  revision: 1,
  parent: null,
  at: '2026-12-18T04:30:00Z',
  reviewerId: 'reviewer-1',
  reason: 'Baseline',
}
const query = {...q, datasetVersion: 'v1'}

test('F-19 overlapping gaps at distinct positions are valid through every read path', () => {
  const dataset = syntheticGapDataset(overlappingGapSpecs)
  const snapshot = investigate(dataset, query, meta)
  assert.ok(snapshot.gaps.length > 1)
  assert.ok(snapshot.gaps.some((gap) => gap.impact === 90))
  assert.ok(snapshot.gaps.some((gap) => gap.impact === 45))

  const classification = classify(dataset, query)
  const revision = createRevisionSnapshot(dataset, classification, meta)
  const p90 = revision.gaps.find((gap) => gap.position === 'p90')
  const p45 = revision.gaps.find((gap) => gap.position === 'p45')
  const overlap = p90.unitIds.filter((id) => new Set(p45.unitIds).has(id))
  assert.equal(overlap.length, 45)

  assert.equal(investigateRevision(revision).gaps.length, revision.gaps.length)
  assert.equal(
    projectHistory([revision], {investigationId: meta.investigationId}, dataset).revisions.length,
    1
  )

  const roundTripped = JSON.parse(JSON.stringify(revision))
  assert.equal(
    projectHistory([roundTripped], {investigationId: meta.investigationId}, dataset).revisions.length,
    1
  )
})

test('F-19 independent ranking of overlapping gaps still yields 90 and 45', () => {
  const ranking = rankGaps(syntheticGapDataset(overlappingGapSpecs), query)
  const byPosition = Object.fromEntries(ranking.ranked.map((gap) => [gap.position, gap]))
  assert.equal(byPosition.p90.impact, 90)
  assert.equal(byPosition.p45.impact, 45)
  assert.equal(byPosition.p90.shipped, 60)
  assert.equal(byPosition.p45.shipped, 15)
})

test('F-19 duplicate units within one gap and equivalent subjects are rejected', () => {
  const dataset = syntheticGapDataset(overlappingGapSpecs)
  const classification = classify(dataset, query)
  const revision = createRevisionSnapshot(dataset, classification, meta)

  const duplicateUnit = JSON.parse(JSON.stringify(revision))
  duplicateUnit.gaps[0].unitIds = [
    ...duplicateUnit.gaps[0].unitIds,
    duplicateUnit.gaps[0].unitIds[0],
  ]
  assert.throws(
    () => projectHistory([duplicateUnit], {investigationId: meta.investigationId}),
    /INVALID_INPUT/
  )

  const equivalent = JSON.parse(JSON.stringify(revision))
  equivalent.gaps.push({
    ...equivalent.gaps[0],
    gapId: 'EC-DUP',
    subjectId: 'gap:duplicate',
  })
  assert.throws(
    () => projectHistory([equivalent], {investigationId: meta.investigationId}),
    /INVALID_INPUT/
  )
})
