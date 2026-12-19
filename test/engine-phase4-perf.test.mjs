import test from 'node:test'
import assert from 'node:assert/strict'
import {fixture} from '../src/engine/fixture.ts'
import {investigate} from '../src/engine/investigate.ts'
import {q} from './engine-helpers.mjs'

const meta = {
  investigationId: 'demo-1',
  revision: 1,
  parent: null,
  at: '2026-12-18T04:30:00Z',
  reviewerId: null,
  reason: 'Baseline',
}

test('ten warm end-to-end investigation measurements', () => {
  const run = () => investigate(fixture(), q, meta)
  run()
  const timings = []
  for (let index = 0; index < 10; index++) {
    const start = performance.now()
    run()
    timings.push(performance.now() - start)
  }
  const sorted = [...timings].sort((left, right) => left - right)
  const median = (sorted[4] + sorted[5]) / 2
  const maximum = sorted[sorted.length - 1]
  console.log('investigation timings (ms):', timings.map((value) => value.toFixed(2)).join(', '))
  console.log('investigation median (ms):', median.toFixed(2), 'maximum (ms):', maximum.toFixed(2))
  assert.equal(timings.length, 10)
  assert.ok(median < 5000)
  assert.ok(maximum < 10000)
})
