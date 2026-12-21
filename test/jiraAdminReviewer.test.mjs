import test from 'node:test'
import assert from 'node:assert/strict'
import {NeedsAuthenticationError} from '@forge/api'
import {fixture} from '../src/engine/fixture.ts'
import {createResolvers} from '../src/platform/resolvers.ts'
import {JiraError} from '../src/platform/jira.ts'
import {PlatformStore, dataSeed} from '../src/platform/store.ts'
import {context, jiraAdapter, memoryKv, resolverDeps} from './fakes.mjs'

const mapping = {
  projectKey: 'RIQ',
  issueTypeId: '10000',
  defectKey: 'RIQ-1',
  pageRefs: {sop: '123'},
  datasetVersion: 'v1',
}
const lot = {supplierId: 'S1', partId: 'BC-BOLT', lotId: '4471', datasetVersion: 'v1'}
const call = (handlers, name, payload, ctx = context()) => handlers[name]({payload, context: ctx})
const adminJira = (overrides = {}) => jiraAdapter({async isJiraAdmin() {return true}, ...overrides})
const nonAdminJira = (overrides = {}) => jiraAdapter({async isJiraAdmin() {return false}, ...overrides})

async function configured(overrides = {}) {
  const kv = overrides.kv ?? memoryKv()
  const handlers = createResolvers(resolverDeps({kv, reviewers: [], allowJiraAdminReviewer: true, jira: adminJira(), ...overrides}))
  const reply = await call(handlers, 'setupDemo', mapping)
  assert.equal(reply.ok, true, JSON.stringify(reply))
  return {handlers, kv}
}

async function investigate(handlers) {
  const reply = await call(handlers, 'investigate', lot)
  assert.equal(reply.ok, true, JSON.stringify(reply))
  return reply.data.investigationId
}

const commitPayload = (investigationId) => ({
  investigationId,
  expectedRevision: 1,
  recordId: 'REC-103-B',
  reason: 'Verified synthetic consumption record',
  confirmed: true,
})

test('an allowlisted reviewer still initializes when the administrator flag is off', async () => {
  const kv = memoryKv()
  const handlers = createResolvers(resolverDeps({kv, reviewers: ['user-1'], allowJiraAdminReviewer: false}))
  const reply = await call(handlers, 'setupDemo', mapping)
  assert.equal(reply.ok, true, JSON.stringify(reply))
  assert.equal((await new PlatformStore(kv, 'install-1').readConfig()).reviewerPolicy, undefined)
})

test('an empty allowlist with the flag off stays default-deny', async () => {
  const kv = memoryKv()
  const handlers = createResolvers(resolverDeps({kv, reviewers: [], allowJiraAdminReviewer: false}))
  const status = await call(handlers, 'status', {})
  assert.equal(status.data.reviewer, false)
  assert.equal(status.data.reviewerCheck, 'disabled')
  const setup = await call(handlers, 'setupDemo', mapping)
  assert.equal(setup.code, 'FORBIDDEN')
  assert.equal(kv.map.size, 0)
})

test('a verified global administrator initializes a fresh opted-in installation', async () => {
  const kv = memoryKv()
  const handlers = createResolvers(resolverDeps({kv, reviewers: [], allowJiraAdminReviewer: true, jira: adminJira()}))
  const status = await call(handlers, 'status', {})
  assert.equal(status.data.reviewer, true)
  assert.equal(status.data.reviewerCheck, 'verified')
  const setup = await call(handlers, 'setupDemo', mapping)
  assert.equal(setup.ok, true, JSON.stringify(setup))
  assert.equal((await new PlatformStore(kv, 'install-1').readConfig()).reviewerPolicy, 'jira-admin')
})

test('a project-only administrator and an ordinary user are denied', async () => {
  for (const jira of [nonAdminJira(), nonAdminJira({async getPermissions() {return {create: false}}})]) {
    const kv = memoryKv()
    const handlers = createResolvers(resolverDeps({kv, reviewers: [], allowJiraAdminReviewer: true, jira}))
    const status = await call(handlers, 'status', {})
    assert.equal(status.data.reviewer, false)
    assert.equal(status.data.reviewerCheck, 'denied')
    const setup = await call(handlers, 'setupDemo', mapping)
    assert.equal(setup.code, 'FORBIDDEN')
    assert.equal(kv.map.size, 0)
  }
})

test('anonymous or missing runtime identity is denied even with a Jira administrator', async () => {
  const handlers = createResolvers(resolverDeps({reviewers: [], allowJiraAdminReviewer: true, jira: adminJira()}))
  for (const ctx of [context({accountId: undefined}), context({accountType: 'anonymous'})]) {
    const reply = await call(handlers, 'setupDemo', mapping, ctx)
    assert.equal(reply.code, 'FORBIDDEN')
  }
})

test('a forged payload role cannot select the administrator policy', async () => {
  const kv = memoryKv()
  const handlers = createResolvers(resolverDeps({kv, reviewers: [], allowJiraAdminReviewer: true, jira: adminJira()}))
  for (const extra of [{reviewerPolicy: 'jira-admin'}, {reviewerPolicyDigest: '0'.repeat(64)}, {reviewer: true}]) {
    const reply = await call(handlers, 'setupDemo', {...mapping, ...extra})
    assert.equal(reply.code, 'INVALID_INPUT', JSON.stringify(extra))
  }
  assert.equal(kv.map.size, 0)
})

test('missing, malformed and unavailable permission checks fail closed', async () => {
  for (const jira of [
    jiraAdapter({isJiraAdmin: undefined}),
    jiraAdapter({async isJiraAdmin() {throw new JiraError('unavailable')}}),
  ]) {
    const kv = memoryKv()
    const handlers = createResolvers(resolverDeps({kv, reviewers: [], allowJiraAdminReviewer: true, jira}))
    const status = await call(handlers, 'status', {})
    assert.equal(status.data.reviewer, false)
    assert.equal(status.data.reviewerCheck, 'unavailable')
    const setup = await call(handlers, 'setupDemo', mapping)
    assert.equal(setup.code, 'SOURCE_UNAVAILABLE')
    assert.equal(kv.map.size, 0)
  }
})

test('a denied permission API response fails closed', async () => {
  const handlers = createResolvers(resolverDeps({
    reviewers: [],
    allowJiraAdminReviewer: true,
    jira: jiraAdapter({async isJiraAdmin() {throw new JiraError('forbidden')}}),
  }))
  const status = await call(handlers, 'status', {})
  assert.equal(status.data.reviewer, false)
  assert.equal(status.data.reviewerCheck, 'unavailable')
  const setup = await call(handlers, 'setupDemo', mapping)
  assert.equal(setup.code, 'FORBIDDEN')
})

test('consent-required exceptions are preserved', async () => {
  const consent = new NeedsAuthenticationError('consent required', 'jira')
  const handlers = createResolvers(resolverDeps({
    reviewers: [],
    allowJiraAdminReviewer: true,
    jira: jiraAdapter({async isJiraAdmin() {throw consent}}),
  }))
  await assert.rejects(() => call(handlers, 'status', {}), (error) => error === consent)
  await assert.rejects(() => call(handlers, 'setupDemo', mapping), (error) => error === consent)
})

test('a legacy installation remains allowlist-only even with the flag enabled', async () => {
  const kv = memoryKv()
  await new PlatformStore(kv, 'install-1').initialize(mapping, dataSeed(fixture()))
  const handlers = createResolvers(resolverDeps({kv, reviewers: [], allowJiraAdminReviewer: true, jira: adminJira()}))
  const status = await call(handlers, 'status', {})
  assert.equal(status.data.reviewer, false)
  assert.equal(status.data.reviewerCheck, 'legacy')
  const setup = await call(handlers, 'setupDemo', mapping)
  assert.equal(setup.code, 'FORBIDDEN')
  assert.equal((await new PlatformStore(kv, 'install-1').readConfig()).reviewerPolicy, undefined)
})

test('a global administrator commits evidence only under the stored administrator policy', async () => {
  const {handlers, kv} = await configured()
  const investigationId = await investigate(handlers)
  const reply = await call(handlers, 'commitEvidence', commitPayload(investigationId))
  assert.equal(reply.ok, true, JSON.stringify(reply))
  assert.equal(reply.data.snapshot.revision, 2)
  assert.equal((await new PlatformStore(kv, 'install-1').readConfig()).reviewerPolicy, 'jira-admin')
})

test('revoking the administrator permission blocks the next evidence commit', async () => {
  const {kv} = await configured()
  const investigationId = await investigate(createResolvers(resolverDeps({kv, reviewers: [], allowJiraAdminReviewer: true, jira: adminJira()})))
  const revoked = createResolvers(resolverDeps({kv, reviewers: [], allowJiraAdminReviewer: true, jira: nonAdminJira()}))
  const reply = await call(revoked, 'commitEvidence', commitPayload(investigationId))
  assert.equal(reply.code, 'FORBIDDEN')
  assert.equal(kv.map.has(`rev:${investigationId}:2`), false)
})

test('disabling the flag blocks an administrator-policy installation', async () => {
  const {kv} = await configured()
  const investigationId = await investigate(createResolvers(resolverDeps({kv, reviewers: [], allowJiraAdminReviewer: true, jira: adminJira()})))
  const disabled = createResolvers(resolverDeps({kv, reviewers: [], allowJiraAdminReviewer: false, jira: adminJira()}))
  const status = await call(disabled, 'status', {})
  assert.equal(status.data.reviewer, false)
  assert.equal(status.data.reviewerCheck, 'disabled')
  const reply = await call(disabled, 'commitEvidence', commitPayload(investigationId))
  assert.equal(reply.code, 'FORBIDDEN')
  assert.equal(kv.map.has(`rev:${investigationId}:2`), false)
})

test('a global administrator cannot bypass Jira create-issue permission', async () => {
  const kv = memoryKv()
  const handlers = createResolvers(resolverDeps({
    kv,
    reviewers: [],
    allowJiraAdminReviewer: true,
    jira: adminJira({async getPermissions() {return {create: false}}}),
  }))
  const reply = await call(handlers, 'setupDemo', mapping)
  assert.equal(reply.code, 'FORBIDDEN')
  assert.match(reply.recovery, /Create issues/)
  assert.equal(kv.map.size, 0)
})

test('a legacy installation cannot be taken over for evidence commits', async () => {
  const kv = memoryKv()
  const legacy = createResolvers(resolverDeps({kv, reviewers: ['user-1'], allowJiraAdminReviewer: false}))
  const setup = await call(legacy, 'setupDemo', mapping)
  assert.equal(setup.ok, true, JSON.stringify(setup))
  const investigationId = await investigate(legacy)
  const administrator = createResolvers(resolverDeps({kv, reviewers: [], allowJiraAdminReviewer: true, jira: adminJira()}))
  const reply = await call(administrator, 'commitEvidence', commitPayload(investigationId))
  assert.equal(reply.code, 'FORBIDDEN')
  assert.equal(kv.map.has(`rev:${investigationId}:2`), false)
})

test('concurrent administrator initialization stores one policy record', async () => {
  const kv = memoryKv()
  const handlers = () => createResolvers(resolverDeps({kv, reviewers: [], allowJiraAdminReviewer: true, jira: adminJira()}))
  const results = await Promise.all([call(handlers(), 'setupDemo', mapping), call(handlers(), 'setupDemo', mapping)])
  assert.ok(results.every((result) => result.ok), JSON.stringify(results))
  assert.equal((await new PlatformStore(kv, 'install-1').readConfig()).reviewerPolicy, 'jira-admin')
})
