import test from 'node:test'
import assert from 'node:assert/strict'
import {fixture} from '../src/engine/fixture.ts'
import {classifyPrepared, prepare} from '../src/engine/classify.ts'
import {rankGapsPrepared} from '../src/engine/rank.ts'
import {simulatePrepared} from '../src/engine/simulate.ts'
import {q} from './engine-helpers.mjs'

function measure(run) {
  run()
  const timings = []
  for (let index = 0; index < 10; index++) {
    const start = performance.now()
    run()
    timings.push(performance.now() - start)
  }
  const sorted = [...timings].sort((left, right) => left - right)
  return {
    timings,
    median: (sorted[4] + sorted[5]) / 2,
    maximum: sorted[sorted.length - 1],
  }
}

function report(label, result) {
  console.log(
    `${label} timings (ms):`,
    result.timings.map((value) => value.toFixed(2)).join(', ')
  )
  console.log(
    `${label} median (ms):`,
    result.median.toFixed(2),
    'maximum (ms):',
    result.maximum.toFixed(2)
  )
}

test('ten warm simulation measurements', () => {
  const prepared = prepare(fixture())
  const baseline = classifyPrepared(prepared, q)
  const gap = baseline.gaps.find((item) => item.position === 'bolt')
  const result = measure(() => simulatePrepared(prepared, q, gap, 'REC-103-B'))
  report('simulation', result)
  assert.equal(result.timings.length, 10)
  assert.ok(result.median < 1000)
  assert.ok(result.maximum < 5000)
})

test('ten warm ranking measurements', () => {
  const prepared = prepare(fixture())
  const result = measure(() => rankGapsPrepared(prepared, q))
  report('ranking', result)
  assert.equal(result.timings.length, 10)
  assert.ok(result.median < 1000)
  assert.ok(result.maximum < 5000)
})
