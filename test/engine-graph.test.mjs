import test from 'node:test'
import assert from 'node:assert/strict'
import {fixture} from '../src/engine/fixture.ts'
import {expandPopulation} from '../src/engine/population.ts'
import {assemblyNode, buildGraph, lotNode, trace, unitNode} from '../src/engine/graph.ts'

const lot4471 = lotNode({supplierId: 'S1', partId: 'BC-BOLT', lotId: '4471'})

function reachedUnits(result) {
  return new Set(
    result.paths
      .map((path) => path.nodes.at(-1))
      .filter((node) => node.startsWith('unit:'))
  )
}

function edge(from, to) {
  return {
    from,
    to,
    kind: 'consumption',
    recordId: 'R-1',
    sourceIds: ['S-1'],
    position: null,
    span: {first: 1, last: 1},
    disputed: false,
  }
}

test('forward lot trace reaches exactly its recorded units', () => {
  const graph = buildGraph(fixture(), expandPopulation(fixture()))
  const result = trace(graph, lot4471, 'forward')
  const units = reachedUnits(result)
  assert.equal(units.size, 1000)
  assert.ok(units.has(unitNode('U0001')))
  assert.ok(units.has(unitNode('U1000')))
  assert.ok(!units.has(unitNode('U1001')))
  assert.equal(result.complete, true)
})

test('backward unit trace reaches assembly and component lot', () => {
  const dataset = fixture()
  const population = expandPopulation(dataset)
  const graph = buildGraph(dataset, population)
  const result = trace(graph, unitNode('U0841'), 'backward', {unit: population.get('U0841')})
  const nodes = new Set(result.paths.flatMap((path) => path.nodes))
  assert.ok(nodes.has(assemblyNode('A-103')))
  assert.ok(nodes.has(lot4471))
  assert.equal(result.cycles.length, 0)
})

test('shared assembly does not propagate exposure outside the record span', () => {
  const dataset = fixture()
  dataset.records[0].last = 100
  const graph = buildGraph(dataset, expandPopulation(dataset))
  const units = reachedUnits(trace(graph, lot4471, 'forward'))
  assert.equal(units.size, 260)
  assert.ok(units.has(unitNode('U0100')))
  assert.ok(!units.has(unitNode('U0101')))
  assert.ok(units.has(unitNode('U0841')))
})

test('edge deduplication keeps distinct applicable spans', () => {
  const dataset = fixture()
  dataset.records.push({...dataset.records[0]})
  const graph = buildGraph(dataset, expandPopulation(dataset))
  const result = trace(graph, lot4471, 'forward')
  const spans = new Set(result.paths.map((path) => path.edges[0].span.first))
  assert.equal(result.paths.length, 1000)
  assert.equal(spans.size, 1000)
})

test('explicitly cyclic graph terminates and reports the cycle', () => {
  const graph = {
    forward: new Map([
      ['node:a', [edge('node:a', 'node:b')]],
      ['node:b', [edge('node:b', 'node:a')]],
    ]),
    backward: new Map(),
    info: new Map(),
  }
  const result = trace(graph, 'node:a', 'forward', {maxNodes: 10})
  assert.equal(result.cycles.length, 1)
  assert.equal(result.cycles[0].at, 'node:a')
  assert.equal(result.complete, true)
})

test('shared downstream path is not a cycle', () => {
  const graph = {
    forward: new Map([
      ['node:a', [edge('node:a', 'node:c')]],
      ['node:b', [edge('node:b', 'node:c')]],
    ]),
    backward: new Map(),
    info: new Map(),
  }
  const result = trace(graph, 'node:a', 'forward', {maxNodes: 10})
  assert.equal(result.cycles.length, 0)
  assert.deepEqual(result.visited, ['node:a', 'node:c'])
})

test('traversal limits report incomplete coverage', () => {
  const graph = {
    forward: new Map([
      ['node:a', [edge('node:a', 'node:b')]],
      ['node:b', [edge('node:b', 'node:c')]],
    ]),
    backward: new Map(),
    info: new Map(),
  }
  const result = trace(graph, 'node:a', 'forward', {maxNodes: 2})
  assert.equal(result.truncated, true)
  assert.equal(result.complete, false)
  assert.deepEqual(result.visited, ['node:a', 'node:b'])
})
