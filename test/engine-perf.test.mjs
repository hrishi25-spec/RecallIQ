import test from 'node:test'
import assert from 'node:assert/strict'
import {fixture} from '../src/engine/fixture.ts'
import {classifyPrepared, prepare} from '../src/engine/classify.ts'
import {q} from './engine-helpers.mjs'

test('ten warm engine measurements', () => {
  const prepared = prepare(fixture())
  classifyPrepared(prepared, q)
  const timings = []
  for (let index = 0; index < 10; index++) {
    const start = performance.now()
    classifyPrepared(prepared, q)
    timings.push(performance.now() - start)
  }
  const sorted = [...timings].sort((left, right) => left - right)
  const median = (sorted[4] + sorted[5]) / 2
  const maximum = sorted[sorted.length - 1]
  console.log('warm engine timings (ms):', timings.map((value) => value.toFixed(2)).join(', '))
  console.log('warm engine median (ms):', median.toFixed(2), 'maximum (ms):', maximum.toFixed(2))
  assert.equal(timings.length, 10)
  assert.ok(median < 1000, `median ${median}`)
  assert.ok(maximum < 5000, `maximum ${maximum}`)
})
