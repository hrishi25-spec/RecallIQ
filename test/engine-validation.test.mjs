import test from 'node:test'
import assert from 'node:assert/strict'
import {fixture} from '../src/engine/fixture.ts'
import {expandPopulation} from '../src/engine/population.ts'
import {validateDataset, validateQuery} from '../src/engine/validate.ts'
import {physicalSource, q} from './engine-helpers.mjs'

const check = (dataset) => validateDataset(dataset, expandPopulation(dataset))

test('query validation trims, preserves leading zeros and rejects unknown tuples', () => {
  const dataset = fixture()
  assert.equal(validateQuery(dataset, {...q, lotId: ' 4471 '}).lot.lotId, '4471')
  assert.throws(() => validateQuery(dataset, {...q, lotId: '04471'}), /UNKNOWN_LOT/)
  assert.throws(() => validateQuery(dataset, {...q, datasetVersion: 'v2'}), /INVALID_INPUT/)
  assert.throws(() => validateQuery(dataset, {...q, lotId: '   '}), /INVALID_INPUT/)
  assert.throws(() => validateQuery(dataset, {...q, supplierId: 'S2'}), /UNKNOWN_LOT/)
})

test('query validation reports ambiguous raw lot identities', () => {
  const dataset = fixture()
  dataset.records.push({...dataset.records[0], id: 'PR-102-PADDED', lotId: ' 4471'})
  assert.throws(() => validateQuery(dataset, q), /AMBIGUOUS/)
})

test('malformed structural records fail with INVALID_INPUT', () => {
  const mutations = [
    (dataset) => {
      dataset.records[0].first = 0
    },
    (dataset) => {
      dataset.records[0].assemblyId = 'A-999'
    },
    (dataset) => {
      dataset.records[0].position = 'brake'
    },
    (dataset) => {
      dataset.records[0].partId = 'BC-BOLT-2'
    },
    (dataset) => {
      dataset.records.push({...dataset.records[0]})
    },
    (dataset) => {
      dataset.records[0].supersedesId = 'NOPE'
    },
    (dataset) => {
      dataset.records[0].supersedesId = dataset.records[0].id
    },
    (dataset) => {
      const base = dataset.records[0]
      dataset.records.push(
        {...base, id: 'CYC-1', supersedesId: 'CYC-2'},
        {...base, id: 'CYC-2', supersedesId: 'CYC-1'}
      )
    },
    (dataset) => {
      dataset.sources.push(
        physicalSource(dataset.records[0], {id: 'BAD', sourceId: 'NOPE'})
      )
    },
    (dataset) => {
      dataset.events[0].last = 0
    },
    (dataset) => {
      dataset.events[0].state = 'lost'
    },
  ]
  for (const mutate of mutations) {
    const dataset = fixture()
    mutate(dataset)
    assert.throws(() => check(dataset), /INVALID_INPUT/)
  }
})

test('missing physical provenance is material, not a structural error', () => {
  const dataset = fixture()
  dataset.sources = dataset.sources.filter((source) => source.kind !== 'physical')
  assert.doesNotThrow(() => check(dataset))
})
