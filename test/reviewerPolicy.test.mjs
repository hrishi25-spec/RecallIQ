import test from 'node:test'
import assert from 'node:assert/strict'
import {fixture} from '../src/engine/fixture.ts'
import {CONFIG_KEY, PlatformStore, dataSeed, reviewerPolicyOf} from '../src/platform/store.ts'
import {memoryKv} from './fakes.mjs'

const mapping = {
  projectKey: 'RIQ',
  issueTypeId: '10000',
  defectKey: 'RIQ-1',
  pageRefs: {sop: '123'},
  datasetVersion: 'v1',
}
const seed = () => dataSeed(fixture())
const store = (kv, id = 'install-1') => new PlatformStore(kv, id)

test('a configuration without a marker stays legacy allowlist-only', async () => {
  const kv = memoryKv()
  await store(kv).initialize(mapping, seed())
  const config = await store(kv).readConfig()
  assert.equal(config.reviewerPolicy, undefined)
  assert.equal(config.reviewerPolicyDigest, undefined)
  assert.equal(reviewerPolicyOf(config), 'allowlist')
})

test('the Jira administrator policy is persisted atomically and integrity-checked', async () => {
  const kv = memoryKv()
  await store(kv).initialize(mapping, seed(), 'jira-admin')
  const config = await store(kv).readConfig()
  assert.equal(config.reviewerPolicy, 'jira-admin')
  assert.match(config.reviewerPolicyDigest, /^[a-f0-9]{64}$/)
  assert.equal(reviewerPolicyOf(config), 'jira-admin')
  assert.deepEqual(config.mapping, mapping)
  assert.equal(kv.map.get(CONFIG_KEY).reviewerPolicy, 'jira-admin')
  assert.equal(kv.writes.filter((write) => write.key === CONFIG_KEY).length, 1)
})

test('a corrupted policy marker or digest is rejected, never replaced', async () => {
  for (const corrupt of [
    (config) => { config.reviewerPolicyDigest = '0'.repeat(64) },
    (config) => { delete config.reviewerPolicy },
    (config) => { delete config.reviewerPolicyDigest },
    (config) => { config.reviewerPolicy = 'allowlist' },
  ]) {
    const kv = memoryKv()
    await store(kv).initialize(mapping, seed(), 'jira-admin')
    corrupt(kv.map.get(CONFIG_KEY))
    await assert.rejects(() => store(kv).readConfig(), (error) => error.code === 'INTEGRITY')
  }
})

test('a conflicting policy cannot silently replace the stored policy', async () => {
  const adminKv = memoryKv()
  await store(adminKv).initialize(mapping, seed(), 'jira-admin')
  await assert.rejects(
    () => store(adminKv).initialize(mapping, seed(), 'allowlist'),
    (error) => error.code === 'CONFLICT'
  )
  assert.equal((await store(adminKv).readConfig()).reviewerPolicy, 'jira-admin')

  const legacyKv = memoryKv()
  await store(legacyKv).initialize(mapping, seed())
  await assert.rejects(
    () => store(legacyKv).initialize(mapping, seed(), 'jira-admin'),
    (error) => error.code === 'CONFLICT'
  )
  assert.equal((await store(legacyKv).readConfig()).reviewerPolicy, undefined)
})

test('a lost administrator-policy write response reconciles without a second record', async () => {
  const kv = memoryKv()
  kv.lostResponseKeys = [CONFIG_KEY]
  const first = await store(kv).initialize(mapping, seed(), 'jira-admin')
  assert.ok(['created', 'existing', 'resumed'].includes(first.state))
  const second = await store(kv).initialize(mapping, seed(), 'jira-admin')
  assert.equal(second.state, 'existing')
  assert.equal(kv.writes.filter((write) => write.key === CONFIG_KEY).length, 1)
  assert.equal((await store(kv).readConfig()).reviewerPolicy, 'jira-admin')
})

test('the policy marker does not change the mapping digest of existing records', async () => {
  const kv = memoryKv()
  await store(kv).initialize(mapping, seed())
  const before = (await store(kv).readConfig()).mappingDigest
  await assert.rejects(() => store(kv).initialize(mapping, seed(), 'jira-admin'), (error) => error.code === 'CONFLICT')
  assert.equal((await store(kv).readConfig()).mappingDigest, before)
})

test('concurrent allowlist and administrator initialization publishes exactly one policy', async () => {
  const kv = memoryKv()
  let arrivals = 0
  let release
  const ready = new Promise((resolve) => { release = resolve })
  kv.setGate = {
    key: CONFIG_KEY,
    async wait() {
      arrivals++
      if (arrivals === 2) release()
      await ready
    },
  }
  const results = await Promise.allSettled([
    store(kv).initialize(mapping, seed(), 'allowlist'),
    store(kv).initialize(mapping, seed(), 'jira-admin'),
  ])
  assert.equal(results.filter((result) => result.status === 'fulfilled').length, 1)
  const rejected = results.find((result) => result.status === 'rejected')
  assert.equal(rejected.reason.code, 'CONFLICT')
  assert.equal(kv.writes.filter((write) => write.key === CONFIG_KEY).length, 1)

  const published = reviewerPolicyOf(await store(kv).readConfig())
  const other = published === 'allowlist' ? 'jira-admin' : 'allowlist'
  await assert.rejects(() => store(kv).initialize(mapping, seed(), other), (error) => error.code === 'CONFLICT')
  assert.equal(reviewerPolicyOf(await store(kv).readConfig()), published)
})

test('the policy marker is installation-scoped', async () => {
  const kv = memoryKv()
  await store(kv, 'install-1').initialize(mapping, seed(), 'jira-admin')
  await assert.rejects(() => store(kv, 'install-2').readConfig(), (error) => error.code === 'INTEGRITY')
})
