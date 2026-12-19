import test from 'node:test'
import assert from 'node:assert/strict'
import {fixture} from '../src/engine/fixture.ts'
import {hydrateDataset} from '../src/platform/dataset.ts'
import {datasetDigestOf, dataSeed, PlatformStore, StoreError} from '../src/platform/store.ts'
import {memoryKv} from './fakes.mjs'

const mapping = {
  projectKey: 'RIQ',
  issueTypeId: '10000',
  defectKey: 'RIQ-1',
  pageRefs: {},
  datasetVersion: 'v1',
}

async function storedData() {
  const kv = memoryKv()
  await new PlatformStore(kv, 'install-1').initialize(mapping, dataSeed(fixture()))
  return kv.map.get('data:v1')
}

function withDigest(data) {
  const next = structuredClone(data)
  next.datasetDigest = datasetDigestOf(next)
  return next
}

test('hydrates the durable dataset record back into the pinned fixture', async () => {
  const data = await storedData()
  assert.deepEqual(hydrateDataset(data), fixture())
})

test('rejects a stored source id that has no pinned definition', async () => {
  const data = await storedData()
  data.sourceVersions['UNKNOWN-9'] = '1'
  assert.throws(() => hydrateDataset(withDigest(data)), (error) => error instanceof StoreError && error.code === 'INTEGRITY')
})

test('rejects a stored source version that disagrees with its pinned definition', async () => {
  const data = await storedData()
  data.sourceVersions['DEV-042'] = '2'
  assert.throws(() => hydrateDataset(withDigest(data)), (error) => error.code === 'INTEGRITY')
})

test('rejects a missing stored source version instead of silently re-adding it', async () => {
  const data = await storedData()
  delete data.sourceVersions['SOP-01']
  assert.throws(() => hydrateDataset(withDigest(data)), (error) => error.code === 'INTEGRITY')
})

test('rejects duplicate pinned source identities', async () => {
  const data = await storedData()
  const pinned = [...fixture().sources, {...fixture().sources[0]}]
  assert.throws(() => hydrateDataset(data, pinned), (error) => error.code === 'INTEGRITY')
})

test('rejects a physical source whose stored row identity disagrees', async () => {
  const data = await storedData()
  data.ranges.records[0].lotId = '9999'
  assert.throws(() => hydrateDataset(withDigest(data)), (error) => error.code === 'INTEGRITY')
})

test('rejects a stale dataset checksum', async () => {
  const data = await storedData()
  data.ranges.register[0].batchId = 'B-999'
  assert.throws(() => hydrateDataset(data), (error) => error.code === 'INTEGRITY')
})
