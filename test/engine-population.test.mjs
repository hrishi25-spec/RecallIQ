import test from 'node:test'
import assert from 'node:assert/strict'
import {fixture} from '../src/engine/fixture.ts'
import {expandPopulation, unitId} from '../src/engine/population.ts'

test('expands 2400 registered units independently of graph reachability', () => {
  const units = expandPopulation(fixture())
  assert.equal(units.size, 2400)
  assert.equal(units.get('U0001').assemblyId, 'A-102')
  assert.equal(units.get('U0841').assemblyId, 'A-103')
  assert.equal(units.get('U2400').assemblyId, 'A-104')
  assert.equal(unitId(1), 'U0001')
  assert.equal(unitId(2400), 'U2400')
})

test('rejects missing, overlapping, duplicate, out-of-range and mismatched register identity', () => {
  const mutations = [
    (dataset) => dataset.register.pop(),
    (dataset) => dataset.register.push({...dataset.register[0]}),
    (dataset) => {
      dataset.register[1].first = dataset.register[0].last
    },
    (dataset) => {
      dataset.register[0].last = 2401
    },
    (dataset) => {
      dataset.expected = 2399
    },
    (dataset) => {
      dataset.register[0].requiredPositions = []
    },
  ]
  for (const mutate of mutations) {
    const dataset = fixture()
    mutate(dataset)
    assert.throws(() => expandPopulation(dataset), /INCOMPLETE_SCOPE/)
  }
})

test('keeps a disconnected registered unit in the population', () => {
  const dataset = fixture()
  dataset.expected = 2401
  dataset.register.push({
    first: 2401,
    last: 2401,
    batchId: 'B-204',
    assemblyId: 'A-105',
    plant: 'P1',
    partId: 'BC-BOLT',
    builtAt: '2026-12-17T09:00:00Z',
    requiredPositions: ['bolt'],
  })
  const units = expandPopulation(dataset)
  assert.equal(units.size, 2401)
  assert.equal(units.get('U2401').assemblyId, 'A-105')
})
