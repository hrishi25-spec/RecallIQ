import test from 'node:test'
import assert from 'node:assert/strict'
import {
  actionWritesBlocked,
  batchExposure,
  countDeltas,
  createLatest,
  filterBatches,
  groupSources,
  locationTotal,
  parseTraceNode,
  populationTotal,
  safeUrl,
  scopeDelta,
  scopeLocation,
  scopeTotal,
  share,
  stateTotal,
  traceNodeLabel,
  clearsResult,
} from '../src/model.ts'
import {baseline4471, diffA, explainB202, snapshot2} from './fixtures.mjs'

test('counts are derived per classification and per location', () => {
  const counts = baseline4471.counts
  assert.equal(stateTotal(counts, 'C'), 840)
  assert.equal(stateTotal(counts, 'U'), 160)
  assert.equal(stateTotal(counts, 'X'), 1400)
  assert.equal(scopeTotal(counts), 1000)
  assert.equal(scopeLocation(counts, 'shipped'), 580)
  assert.equal(scopeLocation(counts, 'warehouse'), 420)
  assert.equal(locationTotal(counts, 'unknown'), 0)
  assert.equal(populationTotal(counts), 2400)
  assert.equal(share(1000, 2400), '41.7%')
  assert.equal(share(1, 0), '—')
})

test('batches filter by exposure, location and identifier without changing the source', () => {
  const batches = baseline4471.batches
  const original = JSON.stringify(batches)
  assert.deepEqual(filterBatches(batches, {exposure: 'all', location: 'all', query: ''}), batches)
  assert.deepEqual(
    filterBatches(batches, {exposure: 'C', location: 'all', query: ''}).map((batch) => batch.batchId),
    ['B-201']
  )
  assert.deepEqual(
    filterBatches(batches, {exposure: 'all', location: 'shipped', query: 'B-202'}).map((batch) => batch.batchId),
    ['B-202']
  )
  assert.deepEqual(filterBatches(batches, {exposure: 'all', location: 'all', query: 'missing'}), [])
  assert.equal(JSON.stringify(batches), original)
  assert.equal(batchExposure(batches.find((batch) => batch.batchId === 'B-202')), 'U')
  assert.equal(batchExposure(snapshot2.batches.find((batch) => batch.batchId === 'B-202')), 'X')
})

test('source groups are ordered and contain only returned sources', () => {
  const groups = groupSources(explainB202.sources)
  assert.deepEqual(
    groups.map((group) => group.kind),
    ['defect', 'sop', 'deviation', 'change', 'physical'].filter((kind) =>
      explainB202.sources.some((source) => source.kind === kind)
    )
  )
  assert.ok(groups.every((group) => group.sources.every((source) => source.kind === group.kind)))
})

test('only absolute http(s) links without credentials are rendered', () => {
  assert.equal(safeUrl('https://example.atlassian.net/browse/RIQ-1'), 'https://example.atlassian.net/browse/RIQ-1')
  assert.equal(safeUrl('javascript:alert(1)'), null)
  assert.equal(safeUrl('https://user:pass@example.com/'), null)
  assert.equal(safeUrl('/relative'), null)
  assert.equal(safeUrl(undefined), null)
})

test('trace node ids are decoded as data, never trusted as markup', () => {
  assert.deepEqual(parseTraceNode('unit:["U0841"]'), {kind: 'unit', values: ['U0841']})
  assert.equal(traceNodeLabel('unit:["U0841"]'), 'U0841')
  assert.equal(traceNodeLabel('lot:["S1","BC-BOLT","4471"]'), 'S1 / BC-BOLT / 4471')
  assert.deepEqual(parseTraceNode('not-json'), {kind: 'not-json', values: []})
})

test('diff display derives deltas but never replaces server counts', () => {
  const rows = countDeltas(diffA)
  assert.deepEqual(
    rows.map((row) => [row.state, row.location, row.before, row.after, row.delta]),
    [
      ['C', 'shipped', 520, 580, 60],
      ['C', 'warehouse', 320, 420, 100],
      ['U', 'shipped', 60, 0, -60],
      ['U', 'warehouse', 100, 0, -100],
    ]
  )
  assert.equal(scopeDelta(diffA), 0)
  assert.equal(diffA.simulation, true)
})

test('latest-request guard accepts only the newest ticket', () => {
  const latest = createLatest()
  const first = latest.begin()
  const second = latest.begin()
  assert.equal(latest.isCurrent(first), false)
  assert.equal(latest.isCurrent(second), true)
})

test('only invalid, unknown, ambiguous and forbidden results clear prior data', () => {
  for (const code of ['INVALID_INPUT', 'UNKNOWN_LOT', 'AMBIGUOUS', 'FORBIDDEN']) assert.equal(clearsResult(code), true, code)
  for (const code of ['STALE_REVISION', 'SOURCE_UNAVAILABLE', 'INTERNAL', 'WRITE_UNKNOWN']) assert.equal(clearsResult(code), false, code)
})

test('pending simulations are as write-blocking as completed ones', () => {
  assert.equal(actionWritesBlocked({simulation: false, busy: 'simulate', statusPhase: 'ready'}), true)
  assert.equal(actionWritesBlocked({simulation: true, busy: null, statusPhase: 'ready'}), true)
  assert.equal(actionWritesBlocked({simulation: false, busy: null, statusPhase: 'failed'}), true)
  assert.equal(actionWritesBlocked({simulation: false, busy: 'investigate', statusPhase: 'ready'}), false)
  assert.equal(actionWritesBlocked({simulation: false, busy: null, statusPhase: 'ready'}), false)
})
