import test from 'node:test'
import assert from 'node:assert/strict'
import {fixture} from '../src/engine/fixture.ts'
import {classify, partitionLocation} from '../src/engine/classify.ts'
import {expandPopulation} from '../src/engine/population.ts'
import {assertInvariants, flat, normalize, physicalSource, q} from './engine-helpers.mjs'

const run = (dataset = fixture(), options = {}, lotId = '4471') =>
  classify(dataset, {...q, lotId}, options)

test('both supplier lots and both EC-001 outcomes match the reference expectations', () => {
  const scenarios = [
    ['4471', undefined, [520, 320, 60, 100, 900, 500]],
    ['4472', undefined, [900, 500, 60, 100, 520, 320]],
    ['4471', 'REC-103-A', [580, 420, 0, 0, 900, 500]],
    ['4471', 'REC-103-B', [520, 320, 0, 0, 960, 600]],
  ]
  for (const [lotId, active, expected] of scenarios) {
    const result = run(fixture(), active ? {activeRecordIds: [active]} : {}, lotId)
    assert.deepEqual(flat(result.counts), expected, `${lotId} ${active ?? 'baseline'}`)
    assertInvariants(result)
  }
})

test('4472 control warehouse count is derived as 600', () => {
  const result = run(fixture(), {}, '4472')
  assert.deepEqual(result.counts.C, {shipped: 900, warehouse: 500, unknown: 0})
  assert.deepEqual(result.counts.U, {shipped: 60, warehouse: 100, unknown: 0})
  assert.deepEqual(result.counts.X, {shipped: 520, warehouse: 320, unknown: 0})
  assert.equal(result.counts.C.warehouse + result.counts.U.warehouse, 600)
  assertInvariants(result)
})

test('the baseline gap has calculated admissible EC-001 options', () => {
  const result = run()
  assert.equal(result.gaps.length, 1)
  assert.equal(result.gaps[0].gapId, 'EC-001')
  assert.equal(result.gaps[0].batchId, 'B-202')
  assert.equal(result.gaps[0].position, 'bolt')
  assert.deepEqual(result.gaps[0].options, ['REC-103-A', 'REC-103-B'])
  assert.equal(result.gaps[0].unitIds.length, 160)
})

test('T03 duplicate physical path is counted once', () => {
  const dataset = fixture()
  const duplicate = {...dataset.records[0], id: 'PR-102-DUP'}
  dataset.records.push(duplicate)
  dataset.sources.push(physicalSource(duplicate))
  const result = run(dataset)
  assert.deepEqual(result.counts, run().counts)
  assert.equal(result.units.get('U0001').state, 'C')
  assertInvariants(result)
})

test('T03 removing the alternate record downgrades exclusion to potential', () => {
  const dataset = fixture()
  dataset.records = dataset.records.filter((row) => row.id !== 'PR-104')
  dataset.sources = dataset.sources.filter((source) => source.id !== 'PR-104')
  const result = run(dataset)
  assert.equal(result.counts.X.shipped + result.counts.X.warehouse + result.counts.X.unknown, 0)
  for (let n = 1001; n <= 2400; n++) {
    assert.equal(result.units.get(`U${String(n).padStart(4, '0')}`).state, 'U')
  }
  assertInvariants(result)
})

test('T03 conflicting locations become unknown without changing exposure', () => {
  const dataset = fixture()
  dataset.events.push({
    ...dataset.events[0],
    first: 1,
    last: 1,
    eventId: 'EV-CONFLICT',
    state: 'warehouse',
    destinationId: 'WH-02',
  })
  const result = run(dataset)
  const unit = result.units.get('U0001')
  assert.equal(unit.state, 'C')
  assert.equal(unit.location, 'unknown')
  assert.ok(unit.reasons.includes('LOCATION_CONFLICT'))
  assert.equal(result.counts.C.unknown, 1)
  assertInvariants(result)
})

test('missing location event becomes unknown, never inferred from records', () => {
  const dataset = fixture()
  dataset.events[0].first = 2
  const result = run(dataset)
  const unit = result.units.get('U0001')
  assert.equal(unit.state, 'C')
  assert.equal(unit.location, 'unknown')
  assert.ok(unit.reasons.includes('LOCATION_UNKNOWN'))
  assertInvariants(result)
})

test('a verified target remains C when another position is unresolved', () => {
  const dataset = fixture()
  dataset.register[0].requiredPositions = ['bolt', 'washer']
  const result = run(dataset)
  const unit = result.units.get('U0001')
  assert.equal(unit.state, 'C')
  assert.ok(
    unit.positions.some(
      (position) => position.position === 'washer' && position.kind === 'unresolved'
    )
  )
  assertInvariants(result)
})

test('exclusion requires every required position to have complete alternate provenance', () => {
  const dataset = fixture()
  dataset.register[2].requiredPositions = ['bolt', 'washer']
  const result = run(dataset)
  assert.equal(result.units.get('U1001').state, 'U')
  assertInvariants(result)
})

test('multiple consistent verified records still support exclusion', () => {
  const dataset = fixture()
  const duplicate = {...dataset.records[2], id: 'PR-104-DUP'}
  dataset.records.push(duplicate)
  dataset.sources.push(physicalSource(duplicate))
  const result = run(dataset)
  assert.equal(result.units.get('U1001').state, 'X')
  assert.ok(!result.units.get('U1001').reasons.includes('CONFLICTING_PROVENANCE'))
})

test('provisional target remains potential with an explicit reason', () => {
  const unit = run().units.get('U0841')
  assert.equal(unit.state, 'U')
  assert.ok(
    unit.positions.some(
      (position) =>
        position.position === 'bolt' && position.reasons.includes('TARGET_PROVISIONAL')
    )
  )
})

test('missing physical provenance prevents exclusion', () => {
  const dataset = fixture()
  dataset.sources = dataset.sources.filter((source) => source.id !== 'PR-104')
  assert.equal(run(dataset).units.get('U1001').state, 'U')
})

test('approval metadata alone never changes classification', () => {
  const dataset = fixture()
  dataset.sources.find((source) => source.id === 'DEV-042').claim = 'Installed'
  assert.deepEqual(normalize(run(dataset)), normalize(run()))
})

test('target confirmation survives a disagreeing document and is exposed', () => {
  const dataset = fixture()
  const alternate = {
    ...dataset.records[0],
    id: 'PR-102-ALT',
    first: 1,
    last: 1,
    lotId: '4472',
    verification: 'provisional',
  }
  dataset.records.push(alternate)
  dataset.sources.push(physicalSource(alternate, {status: 'provisional'}))
  const unit = run(dataset).units.get('U0001')
  assert.equal(unit.state, 'C')
  assert.ok(unit.reasons.includes('CONFLICTING_PROVENANCE'))
  assert.ok(unit.conflicts.includes('DEV-042'))
  assert.ok(unit.conflicts.includes('PR-102-ALT'))
})

test('candidate overlays are whitelisted, applicable, verified, lineaged and exclusive', () => {
  assert.equal(run(fixture(), {activeRecordIds: ['REC-103-B']}).units.get('U0841').state, 'X')
  assert.throws(() => run(fixture(), {activeRecordIds: ['PR-102']}), /INVALID_INPUT/)
  assert.throws(
    () => run(fixture(), {activeRecordIds: ['REC-103-A', 'REC-103-B']}),
    /INVALID_INPUT/
  )

  const unverified = fixture()
  unverified.sources = unverified.sources.filter((source) => source.id !== 'REC-103-B')
  assert.throws(() => run(unverified, {activeRecordIds: ['REC-103-B']}), /INVALID_INPUT/)

  const noLineage = fixture()
  delete noLineage.candidates.find((row) => row.id === 'REC-103-B').supersedesId
  assert.throws(() => run(noLineage, {activeRecordIds: ['REC-103-B']}), /INVALID_INPUT/)

  const inapplicable = fixture()
  const candidate = inapplicable.candidates.find((row) => row.id === 'REC-103-B')
  candidate.first = 1
  candidate.last = 1
  assert.throws(() => run(inapplicable, {activeRecordIds: ['REC-103-B']}), /INVALID_INPUT/)
})

test('candidate and dataset immutability across overlays', () => {
  const dataset = fixture()
  const before = structuredClone(dataset)
  const ids = ['REC-103-B']
  run(dataset, {activeRecordIds: ids})
  assert.deepEqual(dataset, before)
  assert.deepEqual(ids, ['REC-103-B'])
})

test('revision overlays are investigation-specific and do not leak', () => {
  const dataset = fixture()
  const baseline = run(dataset)
  const first = run(dataset, {activeRecordIds: ['REC-103-A']})
  const second = run(dataset, {activeRecordIds: ['REC-103-B']})
  assert.notDeepEqual(first.counts, second.counts)
  assert.deepEqual(run(dataset).counts, baseline.counts)
})

test('location partitioning keeps shipment identity for single events', () => {
  const unit = expandPopulation(fixture()).get('U0001')
  const result = partitionLocation(fixture(), unit)
  assert.equal(result.location, 'shipped')
  assert.equal(result.destinationId, 'Dealer A')
  assert.deepEqual(result.eventIds, ['SH-301'])
  assert.equal(result.conflict, false)
})
