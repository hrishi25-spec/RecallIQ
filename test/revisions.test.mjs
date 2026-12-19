import test from 'node:test'
import assert from 'node:assert/strict'
import {fixture} from '../src/engine/fixture.ts'
import {classify, prepare} from '../src/engine/classify.ts'
import {rankGapsPrepared} from '../src/engine/rank.ts'
import {projectRanking} from '../src/engine/investigate.ts'
import {createRevisionSnapshot, sourceVersionsOf} from '../src/engine/snapshot.ts'
import {
  digestOf,
  investigationId,
  MAX_REVISIONS,
  PlatformStore,
  revisionKey,
  dataSeed,
  StoreError,
} from '../src/platform/store.ts'
import {memoryKv} from './fakes.mjs'

const mapping = {
  projectKey: 'RIQ',
  issueTypeId: '10000',
  defectKey: 'RIQ-1',
  pageRefs: {},
  datasetVersion: 'v1',
}
const lot = {supplierId: 'S1', partId: 'BC-BOLT', lotId: '4471', datasetVersion: 'v1'}
const at = (minute) => `2026-12-18T00:${String(minute).padStart(2, '0')}:00.000Z`

function rankingFor(dataset, query) {
  return projectRanking(rankGapsPrepared(prepare(dataset), query)).map(({gapId, impact, shipped}) => ({
    gapId,
    impact,
    shipped,
  }))
}

function revision(dataset, query, {revision = 1, parent = null, reviewerId = null, minute = 0, reason = 'Baseline'} = {}) {
  const classification = classify(dataset, query)
  return createRevisionSnapshot(dataset, classification, {
    investigationId: investigationId(query),
    revision,
    parent,
    at: at(minute),
    reviewerId,
    reason,
    sourceVersions: sourceVersionsOf(dataset),
  })
}

async function installed() {
  const kv = memoryKv()
  const store = new PlatformStore(kv, 'install-1', () => at(0))
  const init = await store.initialize(mapping, dataSeed(fixture()))
  return {kv, store, data: init.data}
}

test('investigation identity is canonical, trimmed and preserves leading zeros', () => {
  assert.equal(investigationId({...lot, lotId: ' 4471 '}), investigationId(lot))
  assert.notEqual(investigationId({...lot, lotId: '04471'}), investigationId(lot))
  assert.notEqual(investigationId({...lot, lotId: '4472'}), investigationId(lot))
  assert.match(investigationId(lot), /^INV-[a-f0-9]{16}$/)
  assert.match(revisionKey(investigationId(lot), 2), /^rev:INV-[a-f0-9]{16}:2$/)
})

test('persists revision 1 create-only and reads it back validated', async () => {
  const {kv, store, data} = await installed()
  const dataset = fixture()
  const snapshot = revision(dataset, lot)
  const ranking = rankingFor(dataset, lot)
  assert.equal(await store.createRevision(snapshot, ranking, data.datasetDigest), 'created')
  assert.ok(kv.map.has(revisionKey(investigationId(lot), 1)))
  const [stored] = await store.readRevisions(investigationId(lot))
  assert.equal(stored.revision, 1)
  assert.deepEqual(stored.ranking, ranking)
  assert.equal(stored.datasetDigest, data.datasetDigest)
})

test('an identical rewrite is reconciled, a different one is a conflict', async () => {
  const {store, data} = await installed()
  const dataset = fixture()
  const snapshot = revision(dataset, lot)
  const ranking = rankingFor(dataset, lot)
  await store.createRevision(snapshot, ranking, data.datasetDigest)
  assert.equal(await store.createRevision(snapshot, ranking, data.datasetDigest), 'reconciled')
  const competing = revision(dataset, lot, {minute: 5})
  assert.equal(await store.createRevision(competing, ranking, data.datasetDigest), 'exists')
})

test('reads consecutive revisions in order and never rewrites them', async () => {
  const {store, data} = await installed()
  const dataset = fixture()
  const ranking = rankingFor(dataset, lot)
  await store.createRevision(revision(dataset, lot), ranking, data.datasetDigest)
  await store.createRevision(
    revision(dataset, lot, {revision: 2, parent: 1, reviewerId: 'user-1', minute: 10, reason: 'Verified record'}),
    ranking,
    data.datasetDigest
  )
  const revisions = await store.readRevisions(investigationId(lot))
  assert.deepEqual(revisions.map((item) => item.revision), [1, 2])
  assert.deepEqual(revisions.map((item) => item.snapshot.parent), [null, 1])
  assert.equal(revisions[1].snapshot.reason, 'Verified record')
})

test('reconciles a lost write response by reading the exact attempted key', async () => {
  const {kv, store, data} = await installed()
  const dataset = fixture()
  const key = revisionKey(investigationId(lot), 1)
  kv.lostResponseKeys = [key]
  assert.equal(await store.createRevision(revision(dataset, lot), rankingFor(dataset, lot), data.datasetDigest), 'reconciled')
  assert.equal((await store.readRevisions(investigationId(lot))).length, 1)
})

test('distinguishes storage failure from an uncertain write outcome', async () => {
  const {kv, store, data} = await installed()
  const dataset = fixture()
  kv.setFailures = 1
  await assert.rejects(
    () => store.createRevision(revision(dataset, lot), rankingFor(dataset, lot), data.datasetDigest),
    (error) => error instanceof StoreError && error.code === 'STORAGE'
  )
  kv.setFailures = 1
  kv.getFailures = 1
  await assert.rejects(
    () => store.createRevision(revision(dataset, lot), rankingFor(dataset, lot), data.datasetDigest),
    (error) => error instanceof StoreError && error.code === 'UNCERTAIN'
  )
})

test('rejects a corrupt revision record and a stale checksum', async () => {
  const {kv, store, data} = await installed()
  const dataset = fixture()
  await store.createRevision(revision(dataset, lot), rankingFor(dataset, lot), data.datasetDigest)
  const key = revisionKey(investigationId(lot), 1)
  const record = kv.map.get(key)
  kv.map.set(key, {...record, snapshot: {...record.snapshot, reason: 'tampered'}})
  await assert.rejects(
    () => store.readRevisions(investigationId(lot)),
    (error) => error instanceof StoreError && error.code === 'INTEGRITY'
  )
})

test('rejects a revision from another installation', async () => {
  const {kv, store, data} = await installed()
  const dataset = fixture()
  await store.createRevision(revision(dataset, lot), rankingFor(dataset, lot), data.datasetDigest)
  const other = new PlatformStore(kv, 'install-2')
  await assert.rejects(
    () => other.readRevisions(investigationId(lot)),
    (error) => error instanceof StoreError && error.code === 'INTEGRITY'
  )
})

test('detects a hole in revision ancestry instead of fabricating history', async () => {
  const {kv, store, data} = await installed()
  const dataset = fixture()
  const ranking = rankingFor(dataset, lot)
  const second = revision(dataset, lot, {revision: 2, parent: 1, reviewerId: 'user-1', minute: 10, reason: 'Second'})
  const record = {
    schemaVersion: 1,
    kind: 'revision',
    installationId: 'install-1',
    datasetDigest: data.datasetDigest,
    investigationId: second.investigationId,
    revision: 2,
    ranking,
    snapshot: second,
  }
  // The store recomputes the integrity field on read; a valid record at key 2
  // with key 1 missing must fail closed.
  kv.map.set(revisionKey(investigationId(lot), 2), {...record, integrity: '0'.repeat(64)})
  await assert.rejects(
    () => store.readRevisions(investigationId(lot)),
    (error) => error instanceof StoreError && error.code === 'INTEGRITY'
  )
})

test('bounds revision discovery', async () => {
  const {kv, store, data} = await installed()
  const dataset = fixture()
  const ranking = rankingFor(dataset, lot)
  for (let n = 1; n <= MAX_REVISIONS; n++) {
    const snapshot = revision(dataset, lot, {
      revision: n,
      parent: n === 1 ? null : n - 1,
      reviewerId: n === 1 ? null : 'user-1',
      minute: n,
      reason: n === 1 ? 'Baseline' : `Revision ${n}`,
    })
    await store.createRevision(snapshot, ranking, data.datasetDigest)
  }
  const overflow = revision(dataset, lot, {
    revision: MAX_REVISIONS + 1,
    parent: MAX_REVISIONS,
    reviewerId: 'user-1',
    minute: 20,
    reason: 'Overflow',
  })
  const inv = investigationId(lot)
  kv.map.set(revisionKey(inv, MAX_REVISIONS + 1), {
    schemaVersion: 1,
    kind: 'revision',
    installationId: 'install-1',
    datasetDigest: data.datasetDigest,
    investigationId: inv,
    revision: MAX_REVISIONS + 1,
    ranking,
    snapshot: overflow,
    integrity: digestOf({
      installationId: 'install-1',
      datasetDigest: data.datasetDigest,
      investigationId: inv,
      revision: MAX_REVISIONS + 1,
      ranking,
      snapshot: overflow,
    }),
  })
  await assert.rejects(
    () => store.readRevisions(inv),
    (error) => error instanceof StoreError && error.code === 'INTEGRITY'
  )
})

test('rejects an oversized revision record before writing', async () => {
  const {kv, store, data} = await installed()
  const dataset = fixture()
  const snapshot = revision(dataset, lot)
  const large = {
    ...snapshot,
    sourceVersions: Object.fromEntries(
      Array.from({length: 6000}, (_, index) => [`S${String(index).padStart(5, '0')}-${'x'.repeat(30)}`, 'v'.repeat(32)])
    ),
  }
  await assert.rejects(
    () => store.createRevision(large, rankingFor(dataset, lot), data.datasetDigest),
    (error) => error instanceof StoreError && error.code === 'OVERSIZE'
  )
  assert.equal([...kv.map.keys()].filter((key) => key.startsWith('rev:')).length, 0)
})

test('detects a multi-key hole in revision ancestry', async () => {
  const {store, data} = await installed()
  const dataset = fixture()
  const ranking = rankingFor(dataset, lot)
  await store.createRevision(revision(dataset, lot), ranking, data.datasetDigest)
  await store.createRevision(
    revision(dataset, lot, {revision: 5, parent: 4, reviewerId: 'user-1', minute: 10, reason: 'Fifth'}),
    ranking,
    data.datasetDigest
  )
  await assert.rejects(
    () => store.readRevisions(investigationId(lot)),
    (error) => error instanceof StoreError && error.code === 'INTEGRITY'
  )
})

test('rejects a null ranking for a modelled gap', async () => {
  const {store, data} = await installed()
  const dataset = fixture()
  const ranking = rankingFor(dataset, lot).map((entry) => ({...entry, impact: null, shipped: null}))
  await assert.rejects(
    () => store.createRevision(revision(dataset, lot), ranking, data.datasetDigest),
    (error) => error instanceof StoreError && error.code === 'INTEGRITY'
  )
})
