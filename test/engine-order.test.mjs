import test from 'node:test'
import assert from 'node:assert/strict'
import {fixture} from '../src/engine/fixture.ts'
import {classify} from '../src/engine/classify.ts'
import {normalize, q, reordered} from './engine-helpers.mjs'

test('classification is independent of register, record, candidate, event and source order', () => {
  const baseline = classify(fixture(), q)
  const reversed = classify(reordered(fixture()), q)
  assert.deepEqual(normalize(reversed), normalize(baseline))
})

test('classification is independent of candidate order within an overlay', () => {
  const dataset = fixture()
  dataset.candidates.reverse()
  const result = classify(dataset, q, {activeRecordIds: ['REC-103-B']})
  assert.equal(result.units.get('U0841').state, 'X')
})
