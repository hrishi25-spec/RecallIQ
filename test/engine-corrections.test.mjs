import test from 'node:test'
import assert from 'node:assert/strict'
import {fixture} from '../src/engine/fixture.ts'
import {classify, classifyPrepared, prepare} from '../src/engine/classify.ts'
import {buildGraph, explainUnit, unitNode} from '../src/engine/graph.ts'
import {expandPopulation} from '../src/engine/population.ts'
import {evidenceStatus, validateDataset} from '../src/engine/validate.ts'
import {assertInvariants, physicalSource, q, reordered} from './engine-helpers.mjs'

const run = (dataset = fixture(), options = {}) => classify(dataset, q, options)

test('F-01 a provisional record with a verified source is never verified', () => {
  const dataset = fixture()
  dataset.records[0].verification = 'provisional'
  assert.equal(evidenceStatus(dataset, dataset.records[0]), 'unverified')
  const result = run(dataset)
  assert.equal(result.units.get('U0001').state, 'U')
  assert.ok(
    result.units
      .get('U0001')
      .positions.some((position) => position.reasons.includes('TARGET_PROVISIONAL'))
  )
  assertInvariants(result)
})

test('F-01 a provisional alternate with a verified source cannot support exclusion', () => {
  const dataset = fixture()
  dataset.records[2].verification = 'provisional'
  assert.equal(evidenceStatus(dataset, dataset.records[2]), 'unverified')
  const result = run(dataset)
  assert.equal(result.units.get('U1001').state, 'U')
  assert.ok(
    result.units
      .get('U1001')
      .positions.some((position) => position.reasons.includes('UNVERIFIED_ALTERNATE'))
  )
  assertInvariants(result)
})

test('F-02 a provisional candidate cannot be activated or offered', () => {
  const dataset = fixture()
  dataset.candidates.find((candidate) => candidate.id === 'REC-103-B').verification = 'provisional'
  assert.throws(() => run(dataset, {activeRecordIds: ['REC-103-B']}), /INVALID_INPUT/)
  assert.deepEqual(run(dataset).gaps[0].options, ['REC-103-A'])
})

function withCycle(prepared, unitIds) {
  const backward = new Map(prepared.graph.backward)
  for (const id of unitIds) {
    const n = Number(id.slice(1))
    const unit = unitNode(id)
    const a = `cycle:${id}:a`
    const b = `cycle:${id}:b`
    const edge = (from, to) => ({
      from,
      to,
      kind: 'consumption',
      recordId: `CYCLE-${id}`,
      sourceIds: [],
      position: null,
      span: {first: n, last: n},
      disputed: false,
    })
    backward.set(unit, [...(backward.get(unit) ?? []), edge(a, unit)])
    backward.set(a, [edge(b, a)])
    backward.set(b, [edge(a, b)])
  }
  return {...prepared, graph: {...prepared.graph, backward}}
}

test('F-03 the classifier keeps cycle-affected exclusion potential but preserves target confirmation', () => {
  const prepared = withCycle(prepare(fixture()), ['U0001', 'U1001'])
  const result = classifyPrepared(prepared, q)
  const confirmed = result.units.get('U0001')
  const affected = result.units.get('U1001')
  assert.equal(confirmed.state, 'C')
  assert.ok(confirmed.reasons.includes('CYCLE'))
  assert.equal(affected.state, 'U')
  assert.ok(affected.reasons.includes('CYCLE'))
  assertInvariants(result)
})

test('F-04 truncated traversal blocks exclusion and is exposed', () => {
  const result = classifyPrepared(prepare(fixture()), q, {maxGraphNodes: 1})
  assert.equal(result.units.get('U0001').state, 'C')
  const affected = result.units.get('U1001')
  assert.equal(affected.state, 'U')
  assert.ok(affected.reasons.includes('INCOMPLETE_TRAVERSAL'))
  assert.equal(result.counts.X.shipped + result.counts.X.warehouse + result.counts.X.unknown, 0)
  assertInvariants(result)
})

test('F-05 explanations preserve every corroborating record and source', () => {
  const dataset = fixture()
  const duplicate = {...dataset.records[0], id: 'PR-102-DUP'}
  dataset.records.push(duplicate)
  dataset.sources.push(physicalSource(dataset.records[0], {id: 'PR-102-LAB'}))
  dataset.sources.push(physicalSource(duplicate))
  const population = expandPopulation(dataset)
  const graph = buildGraph(dataset, population)
  const explanation = explainUnit(graph, dataset, population.get('U0001'))
  assert.ok(explanation.activeRecordIds.includes('PR-102'))
  assert.ok(explanation.activeRecordIds.includes('PR-102-DUP'))
  assert.deepEqual(explanation.activeSourceIds, ['PR-102', 'PR-102-DUP', 'PR-102-LAB'])
  assert.equal(new Set(explanation.sources.map((source) => source.id)).size, 3)
})

test('F-05 explanation output is deterministic under reordering', () => {
  const normalize = (explanation) => ({
    records: [...explanation.activeRecordIds].sort(),
    superseded: [...explanation.supersededRecordIds].sort(),
    activeSources: [...explanation.activeSourceIds].sort(),
    historicalSources: [...explanation.historicalSourceIds].sort(),
    sources: explanation.sources.map((source) => source.id).sort(),
    paths: explanation.backward.paths.map((path) => path.nodes.join('>')).sort(),
  })
  const first = fixture()
  const second = reordered(fixture())
  const firstUnits = expandPopulation(first)
  const secondUnits = expandPopulation(second)
  assert.deepEqual(
    normalize(explainUnit(buildGraph(first, firstUnits), first, firstUnits.get('U0841'))),
    normalize(explainUnit(buildGraph(second, secondUnits), second, secondUnits.get('U0841')))
  )
})

test('F-05 superseded evidence is historical, not current provenance', () => {
  const dataset = fixture()
  const population = expandPopulation(dataset)
  const graph = buildGraph(dataset, population, {activeRecordIds: ['REC-103-B']})
  const explanation = explainUnit(graph, dataset, population.get('U0841'), {
    activeRecordIds: ['REC-103-B'],
  })
  assert.ok(explanation.activeRecordIds.includes('REC-103-B'))
  assert.ok(explanation.supersededRecordIds.includes('PR-103'))
  assert.ok(explanation.activeSourceIds.includes('REC-103-B'))
  assert.ok(explanation.historicalSourceIds.includes('PR-103'))
})

test('F-06 an inactive intermediate candidate cannot authorize deeper supersession', () => {
  const dataset = fixture()
  const base = dataset.records[0]
  const intermediate = {
    ...base,
    id: 'C-INT',
    lotId: '4472',
    verification: 'provisional',
    supersedesId: 'PR-102',
  }
  const later = {
    ...base,
    id: 'C-LATE',
    lotId: '4472',
    verification: 'verified',
    supersedesId: 'C-INT',
  }
  dataset.candidates.push(intermediate, later)
  dataset.sources.push(
    physicalSource(intermediate, {status: 'provisional'}),
    physicalSource(later)
  )
  assert.throws(() => run(dataset, {activeRecordIds: ['C-LATE']}), /INVALID_INPUT/)
})

test('F-06 a provisional intermediate cannot be activated as part of the chain', () => {
  const dataset = fixture()
  const base = dataset.records[0]
  const intermediate = {
    ...base,
    id: 'C-INT',
    lotId: '4472',
    verification: 'provisional',
    supersedesId: 'PR-102',
  }
  const later = {
    ...base,
    id: 'C-LATE',
    lotId: '4472',
    verification: 'verified',
    supersedesId: 'C-INT',
  }
  dataset.candidates.push(intermediate, later)
  dataset.sources.push(
    physicalSource(intermediate, {status: 'provisional'}),
    physicalSource(later)
  )
  assert.throws(
    () => run(dataset, {activeRecordIds: ['C-INT', 'C-LATE']}),
    /INVALID_INPUT/
  )
})

test('F-06 invalid span applicability rejects the overlay', () => {
  const dataset = fixture()
  dataset.records[1].last = 900
  assert.throws(() => run(dataset, {activeRecordIds: ['REC-103-B']}), /INVALID_INPUT/)
})

test('F-06 legitimate verified supersession resolves the base record', () => {
  const result = run(fixture(), {activeRecordIds: ['REC-103-B']})
  const finding = result.units
    .get('U0841')
    .positions.find((position) => position.position === 'bolt')
  assert.equal(result.units.get('U0841').state, 'X')
  assert.deepEqual(finding.activeRecordIds, ['REC-103-B'])
  assert.deepEqual(finding.supersededRecordIds, ['PR-103'])
})

test('F-07 gap subject identity is stable while display IDs stay revision-local', () => {
  const baseline = run().gaps.find((gap) => gap.batchId === 'B-202')
  assert.equal(baseline.gapId, 'EC-001')

  const dataset = fixture()
  dataset.register[0].requiredPositions = ['bolt', 'washer']
  const gaps = run(dataset).gaps
  const subject = gaps.find((gap) => gap.batchId === 'B-202')
  assert.equal(subject.gapId, 'EC-002')
  assert.equal(subject.subjectId, baseline.subjectId)
  assert.equal(new Set(gaps.map((gap) => gap.subjectId)).size, gaps.length)
})

function addRecord(dataset, id, first, last, supersedesId) {
  const row = {
    ...dataset.records[0],
    id,
    first,
    last,
    lotId: '4472',
    verification: 'verified',
    supersedesId,
  }
  dataset.records.push(row)
  dataset.sources.push(physicalSource(row))
  return row
}

function preparedWithoutValidation(dataset) {
  const population = expandPopulation(dataset)
  return {dataset, population, graph: buildGraph(dataset, population)}
}

test('F-08 disjoint ranges cannot deactivate target evidence through a non-covering hop', () => {
  const dataset = fixture()
  addRecord(dataset, 'MID', 2, 2, 'PR-102')
  addRecord(dataset, 'LAST', 1, 1, 'MID')
  assert.throws(() => validateDataset(dataset, expandPopulation(dataset)), /INVALID_INPUT/)

  // Defensive classifier check: validation is bypassed on purpose.
  const result = classifyPrepared(preparedWithoutValidation(dataset), q)
  assert.equal(result.units.get('U0001').state, 'C')
})

test('F-08 partially overlapping ranges are structurally invalid', () => {
  const dataset = fixture()
  addRecord(dataset, 'MID', 2, 2, 'PR-102')
  addRecord(dataset, 'LAST', 1, 3, 'MID')
  assert.throws(() => validateDataset(dataset, expandPopulation(dataset)), /INVALID_INPUT/)
})

test('F-08 multi-hop lineage applies only within every hop range', () => {
  const dataset = fixture()
  addRecord(dataset, 'MID', 2, 10, 'PR-102')
  addRecord(dataset, 'LAST', 2, 2, 'MID')
  assert.doesNotThrow(() => validateDataset(dataset, expandPopulation(dataset)))
  const result = run(dataset)
  assert.equal(result.units.get('U0001').state, 'C')
  assert.equal(result.units.get('U0002').state, 'X')
  assert.equal(result.units.get('U0003').state, 'X')
})

test('F-08 legitimate subset-range correction is preserved', () => {
  const dataset = fixture()
  addRecord(dataset, 'MID', 2, 2, 'PR-102')
  assert.doesNotThrow(() => validateDataset(dataset, expandPopulation(dataset)))
  const result = run(dataset)
  assert.equal(result.units.get('U0001').state, 'C')
  assert.equal(result.units.get('U0002').state, 'X')
  assert.equal(result.units.get('U0003').state, 'C')
})

test('F-09 candidate supplier mismatch is neither offered nor activated', () => {
  const dataset = fixture()
  dataset.candidates.find((candidate) => candidate.id === 'REC-103-B').supplierId = 'S2'
  assert.throws(() => run(dataset, {activeRecordIds: ['REC-103-B']}), /INVALID_INPUT/)
  assert.deepEqual(run(dataset).gaps[0].options, ['REC-103-A'])
})

test('F-09 same-supplier alternate-lot substitution remains admissible', () => {
  const dataset = fixture()
  assert.deepEqual(run(dataset).gaps[0].options, ['REC-103-A', 'REC-103-B'])
  const result = run(dataset, {activeRecordIds: ['REC-103-B']})
  assert.equal(result.units.get('U0841').state, 'X')
})
