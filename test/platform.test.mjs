import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync, readdirSync} from 'node:fs'
import {NeedsAuthenticationError, route} from '@forge/api'
import {fixture} from '../src/engine/fixture.ts'
import {apiSchemas, configInput, parseInput} from '../src/platform/schemas.ts'
import {isReviewer, jiraAdminReviewerEnabled, readTrustedContext, reviewerAllowlist} from '../src/platform/auth.ts'
import {CONFIG_KEY, DATA_KEY, dataSeed, PlatformStore} from '../src/platform/store.ts'
import {createJiraAdapter, JiraError, JiraWriteError} from '../src/platform/jira.ts'
import {ConfluenceError, createConfluenceAdapter, storageToText} from '../src/platform/confluence.ts'
import {classifySource, partIdEquals, partTokenMatches} from '../src/platform/evidence.ts'
import {confluenceRoute, jiraRoute} from '../src/platform/endpoints.ts'
import {DEMO_SEED} from '../src/platform/demo.ts'
import {context, memoryKv} from './fakes.mjs'

const mapping = {
  projectKey: 'RIQ',
  issueTypeId: '10000',
  defectKey: 'RIQ-1',
  pageRefs: {sop: '123'},
  datasetVersion: 'v1',
}
const seed = () => dataSeed(fixture())
const response = (status, body = {}, headers = {}) => ({
  status,
  ok: status >= 200 && status < 300,
  headers,
  body,
})

test('schema accepts a valid setup payload', () => {
  assert.equal(configInput.safeParse(mapping).success, true)
})

test('schema rejects unexpected fields', () => {
  assert.equal(configInput.safeParse({...mapping, reviewerId: 'user-1'}).success, false)
})

test('schema rejects malformed identifiers and versions', () => {
  for (const bad of [
    {...mapping, projectKey: 'bad key'},
    {...mapping, defectKey: 'not-an-issue'},
    {...mapping, pageRefs: {sop: 'abc'}},
    {...mapping, datasetVersion: '1'},
    {...mapping, issueTypeId: ''},
  ]) {
    assert.equal(configInput.safeParse(bad).success, false)
  }
})

test('status input accepts bridge null forms and rejects fields', () => {
  for (const good of [undefined, null, {}]) assert.equal(apiSchemas.status.safeParse(good).success, true)
  assert.equal(apiSchemas.status.safeParse({accountId: 'user-1'}).success, false)
})

test('lot schema preserves leading zeros and rejects blank or control input', () => {
  const schema = apiSchemas.investigate
  assert.equal(schema.safeParse({supplierId: 'S1', partId: 'BC-BOLT', lotId: '04471', datasetVersion: 'v1'}).success, true)
  assert.equal(schema.safeParse({supplierId: 'S1', partId: 'BC-BOLT', lotId: '   ', datasetVersion: 'v1'}).success, false)
  assert.equal(
    schema.safeParse({supplierId: 'S1', partId: 'BC-BOLT', lotId: '4471\u0000', datasetVersion: 'v1'}).success,
    false
  )
})

test('parseInput reports field paths without echoing values', () => {
  const result = parseInput(configInput, {...mapping, projectKey: 'bad key'})
  assert.equal(result.success, false)
  assert.match(result.fields, /projectKey/)
  assert.doesNotMatch(result.fields, /bad key/)
})

test('mutation schemas require explicit confirmation', () => {
  const action = {
    ref: {investigationId: 'inv-1', revision: 1},
    subject: {kind: 'batch', id: 'B-201'},
    type: 'evidence',
    projectKey: 'RIQ',
    previewId: 'preview-token-123456',
  }
  assert.equal(apiSchemas.createAction.safeParse({...action, confirmed: true}).success, true)
  assert.equal(apiSchemas.createAction.safeParse({...action, confirmed: false}).success, false)
})

test('trusted context uses the SDK-supplied installation identity', () => {
  assert.equal(readTrustedContext(context(), 'install-1').installationId, 'install-1')
  assert.equal(
    readTrustedContext(context({installation: undefined, installContext: 'ari:cloud:ecosystem::installation/other'}), 'install-1')
      .installationId,
    'install-1'
  )
  assert.equal(
    readTrustedContext(context({installation: {ari: {installationId: 'attacker'}}}), 'install-1').installationId,
    'install-1'
  )
  assert.equal(
    readTrustedContext(context({installation: undefined, installContext: undefined}), 'install-1').installationId,
    'install-1'
  )
})

test('trusted context rejects anonymous or absent identity', () => {
  assert.equal(readTrustedContext(context(), undefined), null)
  assert.equal(readTrustedContext(context(), 'bad/id'), null)
  assert.equal(readTrustedContext(context({accountType: 'anonymous'}), 'install-1'), null)
  assert.equal(readTrustedContext(context({accountId: undefined}), 'install-1'), null)
  assert.equal(readTrustedContext(null, 'install-1'), null)
})

test('reviewer allowlist is default deny and never includes the first visitor', () => {
  assert.equal(reviewerAllowlist(undefined).size, 0)
  assert.deepEqual([...reviewerAllowlist('reviewer-1,,reviewer-2 reviewer-1')], ['reviewer-1', 'reviewer-2'])
  const ctx = context()
  assert.equal(isReviewer(ctx, reviewerAllowlist('')), false)
  assert.equal(isReviewer(ctx, reviewerAllowlist('reviewer-1')), false)
  assert.equal(isReviewer(ctx, reviewerAllowlist('user-1')), true)
})

test('store initializes once and preserves identical configuration', async () => {
  const kv = memoryKv()
  const first = await new PlatformStore(kv, 'install-1', () => '2026-12-18T00:00:00.000Z').initialize(mapping, seed())
  assert.equal(first.state, 'created')
  const writes = kv.writes.length
  const second = await new PlatformStore(kv, 'install-1', () => '2026-12-19T00:00:00.000Z').initialize(mapping, seed())
  assert.equal(second.state, 'existing')
  assert.equal(kv.writes.length, writes)
  assert.equal(kv.map.get(CONFIG_KEY).createdAt, '2026-12-18T00:00:00.000Z')
})

test('store rejects a conflicting mapping without overwriting', async () => {
  const kv = memoryKv()
  await new PlatformStore(kv, 'install-1').initialize(mapping, seed())
  await assert.rejects(
    () => new PlatformStore(kv, 'install-1').initialize({...mapping, pageRefs: {change: '999'}}, seed()),
    (error) => error.code === 'CONFLICT'
  )
  assert.deepEqual(kv.map.get(CONFIG_KEY).mapping.pageRefs, {sop: '123'})
})

test('store resumes interrupted setup after data was written', async () => {
  const kv = memoryKv()
  await new PlatformStore(kv, 'install-1').initialize(mapping, seed())
  kv.map.delete(CONFIG_KEY)
  const resumed = await new PlatformStore(kv, 'install-1').initialize(mapping, seed())
  assert.equal(resumed.state, 'resumed')
  assert.ok(kv.map.has(CONFIG_KEY))
})

test('store serializes concurrent identical initialization', async () => {
  const kv = memoryKv()
  const results = await Promise.all([
    new PlatformStore(kv, 'install-1').initialize(mapping, seed()),
    new PlatformStore(kv, 'install-1').initialize(mapping, seed()),
  ])
  assert.deepEqual(results.map((result) => result.state).sort(), ['created', 'existing'])
})

test('store permits only one concurrent conflicting initialization', async () => {
  const kv = memoryKv()
  const results = await Promise.allSettled([
    new PlatformStore(kv, 'install-1').initialize(mapping, seed()),
    new PlatformStore(kv, 'install-1').initialize({...mapping, defectKey: 'RIQ-2'}, seed()),
  ])
  assert.equal(results.filter((result) => result.status === 'fulfilled').length, 1)
  assert.equal(results.filter((result) => result.status === 'rejected' && result.reason.code === 'CONFLICT').length, 1)
})

test('store distinguishes storage failure from key conflict', async () => {
  const failingWrite = memoryKv()
  failingWrite.setFailures = 1
  await assert.rejects(() => new PlatformStore(failingWrite, 'install-1').initialize(mapping, seed()), (error) => error.code === 'STORAGE')

  const failingRead = memoryKv()
  failingRead.getFailures = 1
  await assert.rejects(() => new PlatformStore(failingRead, 'install-1').initialize(mapping, seed()), (error) => error.code === 'STORAGE')
})

test('store reconciles a lost write response', async () => {
  for (const key of [DATA_KEY, CONFIG_KEY]) {
    const kv = memoryKv()
    kv.lostResponseKeys = [key]
    const result = await new PlatformStore(kv, 'install-1').initialize(mapping, seed())
    assert.ok(['created', 'existing', 'resumed'].includes(result.state))
    assert.ok(kv.map.has(CONFIG_KEY))
    assert.ok(kv.map.has(DATA_KEY))
    assert.equal(kv.writes.filter((write) => write.key === key).length, 1)
  }
})

test('store enforces the internal record size budget', async () => {
  const kv = memoryKv()
  const oversized = seed()
  oversized.ranges.register = Array.from({length: 2400}, (_, index) => ({
    first: 1,
    last: 1,
    batchId: `B${String(index).padStart(4, '0')}-${'x'.repeat(40)}`,
    assemblyId: `A-${'y'.repeat(40)}`,
    plant: 'P1',
    partId: 'BC-BOLT',
    builtAt: '2026-12-17T09:00:00Z',
    requiredPositions: ['bolt'],
  }))
  await assert.rejects(() => new PlatformStore(kv, 'install-1').initialize(mapping, oversized), (error) => error.code === 'OVERSIZE')
})

test('store refuses records from another installation', async () => {
  const kv = memoryKv()
  await new PlatformStore(kv, 'install-1').initialize(mapping, seed())
  await assert.rejects(() => new PlatformStore(kv, 'install-2').readConfig(), (error) => error.code === 'INTEGRITY')
})

test('store refuses malformed stored records', async () => {
  const kv = memoryKv({[CONFIG_KEY]: {schemaVersion: 1}})
  await assert.rejects(() => new PlatformStore(kv, 'install-1').readConfig(), (error) => error.code === 'INTEGRITY')
})

test('store refuses mismatched config and data versions', async () => {
  const kv = memoryKv()
  await new PlatformStore(kv, 'install-1').initialize(mapping, seed())
  kv.map.set(DATA_KEY, {...kv.map.get(DATA_KEY), datasetVersion: 'v2'})
  await assert.rejects(
    () => new PlatformStore(kv, 'install-1').initialize(mapping, seed()),
    (error) => error.code === 'INTEGRITY'
  )
})

test('store refuses schema-valid corruption with a stale digest', async () => {
  const configKv = memoryKv()
  await new PlatformStore(configKv, 'install-1').initialize(mapping, seed())
  const config = configKv.map.get(CONFIG_KEY)
  configKv.map.set(CONFIG_KEY, {...config, mapping: {...config.mapping, defectKey: 'RIQ-2'}})
  await assert.rejects(() => new PlatformStore(configKv, 'install-1').readConfig(), (error) => error.code === 'INTEGRITY')

  const dataKv = memoryKv()
  await new PlatformStore(dataKv, 'install-1').initialize(mapping, seed())
  const data = dataKv.map.get(DATA_KEY)
  data.ranges.records[0].lotId = '9999'
  dataKv.map.set(DATA_KEY, data)
  await assert.rejects(() => new PlatformStore(dataKv, 'install-1').readData(), (error) => error.code === 'INTEGRITY')
})

test('stored demo data is labelled fixture and excludes source claims', async () => {
  const kv = memoryKv()
  await new PlatformStore(kv, 'install-1').initialize(mapping, seed())
  const data = kv.map.get(DATA_KEY)
  assert.equal(data.sourceMode, 'fixture')
  const serialized = JSON.stringify(data)
  assert.doesNotMatch(serialized, /Rejected brake-caliper bolts/)
  assert.doesNotMatch(serialized, /Inspection procedure/)
  assert.doesNotMatch(serialized, /permits lot 4472/)
})

test('backend demo seed matches the engine fixture projection', () => {
  assert.deepEqual(DEMO_SEED, dataSeed(fixture()))
})

test('backend sources keep bundler-compatible extensionless imports', () => {
  const files = readdirSync('src', {recursive: true})
    .filter((file) => typeof file === 'string' && file.endsWith('.ts'))
    .map((file) => `src/${file}`)
  assert.ok(files.length > 20)
  for (const file of files) {
    assert.doesNotMatch(readFileSync(file, 'utf8'), /from '\.[^']*\.ts'/, file)
  }
})

test('store only writes with the create-only policy', async () => {
  const kv = memoryKv()
  await new PlatformStore(kv, 'install-1').initialize(mapping, seed())
  assert.ok(kv.writes.length > 0)
  assert.ok(kv.writes.every((write) => write.options?.keyPolicy === 'FAIL_IF_EXISTS'))
})

test('Jira administrator reviewer flag is an exact opt-in', () => {
  for (const value of [undefined, '', 'false', 'TRUE', 'True', '1', 'yes', ' true', 'true ', 'true,false']) {
    assert.equal(jiraAdminReviewerEnabled(value), false, String(value))
  }
  assert.equal(jiraAdminReviewerEnabled('true'), true)
})

test('jira adapter reads every endpoint through safe route templates', async () => {
  const endpoints = []
  const request = async (endpoint) => {
    endpoints.push(endpoint)
    assert.ok(jiraRoute(route, endpoint).value.startsWith('/rest/api/3/'))
    if (endpoint.kind === 'project') return response(200, {id: 10001, key: 'RIQ', name: 'RecallIQ'})
    if (endpoint.kind === 'issueTypes') {
      return response(200, {issueTypes: [{id: '10000', name: 'Bug', subtask: false}], isLast: true, total: 1, startAt: 0})
    }
    return response(200, {
      id: '20001',
      key: 'RIQ-1',
      fields: {summary: 'Defect', issuetype: {id: '10000'}, project: {key: 'RIQ'}},
    })
  }
  const jira = createJiraAdapter(request, {canCreate: async () => true})
  assert.deepEqual(await jira.getProject('RIQ'), {id: '10001', key: 'RIQ', name: 'RecallIQ'})
  assert.deepEqual(await jira.getPermissions('10001'), {create: true})
  assert.deepEqual(await jira.findIssueType('RIQ', '10000'), {id: '10000', name: 'Bug', subtask: false})
  assert.equal((await jira.getIssue('RIQ-1')).projectKey, 'RIQ')
  assert.deepEqual(endpoints.map((endpoint) => endpoint.kind), ['project', 'issueTypes', 'issue'])
})

test('jira adapter maps access denial, missing resources and outages', async () => {
  for (const [status, kind] of [
    [401, 'forbidden'],
    [403, 'forbidden'],
    [404, 'not_found'],
    [500, 'unavailable'],
  ]) {
    const jira = createJiraAdapter(async () => response(status, {errorMessages: ['Secret project']}), {
      canCreate: async () => true,
    })
    await assert.rejects(
      () => jira.getProject('RIQ'),
      (error) => error instanceof JiraError && error.kind === kind && !error.message.includes('Secret')
    )
  }
  const offline = createJiraAdapter(
    async () => {
      throw new Error('network down')
    },
    {canCreate: async () => true}
  )
  await assert.rejects(() => offline.getProject('RIQ'), (error) => error.kind === 'unavailable')
})

test('jira adapter retries a read once after Retry-After', async () => {
  let calls = 0
  const sleeps = []
  const request = async () => {
    calls++
    return calls === 1 ? response(429, {}, {'retry-after': '1'}) : response(200, {id: '1', key: 'RIQ', name: 'P'})
  }
  const jira = createJiraAdapter(request, {canCreate: async () => true, sleep: async (ms) => sleeps.push(ms)})
  await jira.getProject('RIQ')
  assert.equal(calls, 2)
  assert.deepEqual(sleeps, [1000])
})

test('jira adapter does not retry without Retry-After', async () => {
  let calls = 0
  const jira = createJiraAdapter(
    async () => {
      calls++
      return response(429)
    },
    {canCreate: async () => true}
  )
  await assert.rejects(() => jira.getProject('RIQ'), (error) => error.kind === 'rate_limited')
  assert.equal(calls, 1)
})

test('jira adapter fails closed when permission checks fail', async () => {
  const denied = createJiraAdapter(async () => response(200, {}), {canCreate: async () => false})
  assert.deepEqual(await denied.getPermissions('1'), {create: false})
  const broken = createJiraAdapter(async () => response(200, {}), {
    canCreate: async () => {
      throw new Error('permission api down')
    },
  })
  await assert.rejects(() => broken.getPermissions('1'), (error) => error.kind === 'unavailable')
})

test('jira adapter pages issue types and exposes the real subtask shape', async () => {
  let calls = 0
  const request = async () => {
    calls++
    return calls === 1
      ? response(200, {issueTypes: [{id: '1', name: 'A', subtask: false}], isLast: false})
      : response(200, {issueTypes: [{id: '2', name: 'Sub-task', subtask: true, hierarchyLevel: -1}], isLast: true})
  }
  const jira = createJiraAdapter(request, {canCreate: async () => true})
  assert.deepEqual(await jira.findIssueType('RIQ', '2'), {id: '2', name: 'Sub-task', subtask: true})
  assert.equal(calls, 2)
})

test('jira adapter preserves platform consent errors', async () => {
  const consent = new NeedsAuthenticationError('consent required', 'jira')
  const jira = createJiraAdapter(
    async () => {
      throw consent
    },
    {canCreate: async () => true}
  )
  await assert.rejects(() => jira.getProject('RIQ'), (error) => error === consent)
})

const page = {
  id: 123,
  title: 'SOP',
  version: {number: 4, createdAt: '2026-12-17T10:00:00Z'},
  spaceId: '99',
  _links: {webui: '/spaces/QA/pages/123/SOP'},
  body: {
    storage: {
      representation: 'storage',
      value: '<h1>Inspection</h1><script>alert(1)</script><p>Torque &amp; safety</p><p>BC-BOLT</p>',
    },
  },
}

test('confluence adapter reads exact page IDs and extracts safe text', async () => {
  const urls = []
  const confluence = createConfluenceAdapter(async (endpoint) => {
    urls.push(confluenceRoute(route, endpoint).value)
    return response(200, page)
  })
  assert.deepEqual(await confluence.getPageMeta('123'), {
    id: '123',
    title: 'SOP',
    version: 4,
    updatedAt: '2026-12-17T10:00:00Z',
    path: '/spaces/QA/pages/123/SOP',
    spaceId: '99',
  })
  const evidence = await confluence.getPage('123')
  assert.deepEqual(urls, ['/wiki/api/v2/pages/123', '/wiki/api/v2/pages/123?body-format=storage'])
  assert.equal(evidence.evidenceClass, 'contextual')
  assert.equal(evidence.mode, 'live')
  assert.match(evidence.text, /Inspection/)
  assert.match(evidence.text, /Torque & safety/)
  assert.doesNotMatch(evidence.text, /<[^>]+>/)
  assert.doesNotMatch(evidence.text, /alert/)
})

test('confluence adapter maps denial, missing pages, outages and bad IDs', async () => {
  for (const [status, kind] of [
    [401, 'forbidden'],
    [403, 'forbidden'],
    [404, 'not_found'],
    [500, 'unavailable'],
  ]) {
    const confluence = createConfluenceAdapter(async () => response(status))
    await assert.rejects(() => confluence.getPage('123'), (error) => error instanceof ConfluenceError && error.kind === kind)
  }
  await assert.rejects(
    () => createConfluenceAdapter(async () => response(200, {})).getPage('123'),
    (error) => error.kind === 'unavailable'
  )
  await assert.rejects(
    () => createConfluenceAdapter(async () => response(200, {})).getPage('12x'),
    (error) => error.kind === 'invalid'
  )
})

test('confluence adapter honors Retry-After on reads', async () => {
  let calls = 0
  const sleeps = []
  const confluence = createConfluenceAdapter(
    async () => {
      calls++
      return calls === 1 ? response(429, {}, {'retry-after': '1'}) : response(200, page)
    },
    {sleep: async (ms) => sleeps.push(ms)}
  )
  await confluence.getPageMeta('123')
  assert.equal(calls, 2)
  assert.deepEqual(sleeps, [1000])
})

test('confluence adapter drops unsafe source paths', async () => {
  for (const webui of ['/../secret', '//evil.example/path']) {
    const confluence = createConfluenceAdapter(async () => response(200, {...page, _links: {webui}}))
    assert.equal((await confluence.getPageMeta('123')).path, null)
  }
})

test('confluence adapter preserves platform consent errors', async () => {
  const consent = new NeedsAuthenticationError('consent required', 'confluence')
  const confluence = createConfluenceAdapter(async () => {
    throw consent
  })
  await assert.rejects(() => confluence.getPage('123'), (error) => error === consent)
})

test('storageToText decodes entities, removes markup and bounds length', () => {
  const extracted = storageToText('<p>&lt;b&gt;not a tag&lt;/b&gt; &#65; &#x42;</p><style>x</style><ul><li>one</li></ul>', 1000)
  assert.equal(extracted.text, '<b>not a tag</b> A B\n- one')
  assert.equal(extracted.complete, true)
  assert.equal(storageToText('<p>abcdef</p>', 3).text, 'abc')
  assert.equal(storageToText('<p>abcdef</p>', 3).complete, false)
})

test('evidence classification requires explicit physical verification', () => {
  const sources = fixture().sources
  const provisional = sources.find((source) => source.id === 'PR-103')
  assert.equal(provisional.status, 'provisional')
  assert.equal(classifySource(provisional), 'unresolved')
  assert.equal(classifySource(sources.find((source) => source.id === 'PR-102')), 'verified')

  const approval = sources.find((source) => source.id === 'DEV-042')
  assert.equal(approval.status, 'approved')
  assert.equal(classifySource(approval), 'contextual')
  assert.equal(classifySource({kind: 'physical', status: 'approved'}), 'unresolved')
})

test('part matching requires an exact token', () => {
  assert.equal(partTokenMatches('BC-BOLT installed', 'BC-BOLT'), true)
  for (const text of ['BC-BOLT-2 installed', 'BC-BOLTX', 'BC-BOLT.2', 'BC-BOLT:2']) {
    assert.equal(partTokenMatches(text, 'BC-BOLT'), false, text)
  }
  assert.equal(partIdEquals('BC-BOLT', 'BC-BOLT'), true)
  assert.equal(partIdEquals('BC-BOLT', 'BC-BOLT-2'), false)
})

test('jira action routes are fixed templates', () => {
  assert.equal(jiraRoute(route, {kind: 'createIssue'}).value, '/rest/api/3/issue')
  assert.equal(jiraRoute(route, {kind: 'searchJql'}).value, '/rest/api/3/search/jql')
  assert.equal(jiraRoute(route, {kind: 'myPermissions'}).value, '/rest/api/3/mypermissions?permissions=ADMINISTER')
})

test('jira adapter accepts only an explicit global ADMINISTER grant', async () => {
  const admin = (overrides = {}) => ({
    permissions: {
      ADMINISTER: {
        id: '11',
        key: 'ADMINISTER',
        name: 'Administer Jira',
        type: 'GLOBAL',
        havePermission: true,
        ...overrides,
      },
    },
  })
  const adapter = (body, status = 200) =>
    createJiraAdapter(async () => response(status, body), {canCreate: async () => true})

  assert.equal(await adapter(admin()).isJiraAdmin(), true)
  assert.equal(await adapter(admin({havePermission: false})).isJiraAdmin(), false)

  for (const malformed of [
    {},
    {permissions: {}},
    admin({key: 'ADMINISTER_PROJECTS'}),
    admin({type: 'PROJECT'}),
    admin({havePermission: undefined}),
    admin({havePermission: 'true'}),
  ]) {
    await assert.rejects(() => adapter(malformed).isJiraAdmin(), (error) => error instanceof JiraError && error.kind === 'unavailable')
  }

  for (const status of [401, 403]) {
    await assert.rejects(() => adapter({}, status).isJiraAdmin(), (error) => error.kind === 'forbidden')
  }
  await assert.rejects(
    () => createJiraAdapter(async () => { throw new Error('network down') }, {canCreate: async () => true}).isJiraAdmin(),
    (error) => error.kind === 'unavailable'
  )
  const consent = new NeedsAuthenticationError('consent required', 'jira')
  const preserving = createJiraAdapter(async () => { throw consent }, {canCreate: async () => true})
  await assert.rejects(() => preserving.isJiraAdmin(), (error) => error === consent)
})

const actionInput = {
  projectId: '10001',
  projectKey: 'RIQ',
  issueTypeId: '10000',
  summary: 'RecallIQ evidence BC-BOLT lot 4471 EC-001',
  description: {type: 'doc', version: 1, content: []},
  labels: ['recalliq', 'recalliq-0123456789abcdef'],
}

test('jira adapter creates one issue with server-shaped fields', async () => {
  const calls = []
  const jira = createJiraAdapter(
    async (endpoint, options) => {
      calls.push({endpoint, options})
      return response(201, {id: '30001', key: 'RIQ-101'})
    },
    {canCreate: async () => true}
  )
  assert.deepEqual(await jira.createIssue(actionInput), {id: '30001', key: 'RIQ-101'})
  assert.equal(calls.length, 1)
  assert.equal(calls[0].endpoint.kind, 'createIssue')
  assert.equal(calls[0].options.method, 'POST')
  assert.deepEqual(calls[0].options.body.fields.project, {id: '10001'})
  assert.deepEqual(calls[0].options.body.fields.issuetype, {id: '10000'})
  assert.deepEqual(calls[0].options.body.fields.labels, actionInput.labels)
})

test('jira issue creation is never retried and never treats ambiguity as success', async () => {
  let calls = 0
  const limited = createJiraAdapter(
    async () => {
      calls++
      return response(429, {}, {'retry-after': '1'})
    },
    {canCreate: async () => true}
  )
  await assert.rejects(
    () => limited.createIssue(actionInput),
    (error) => error instanceof JiraWriteError && error.kind === 'rate_limited'
  )
  assert.equal(calls, 1)

  const broken = createJiraAdapter(
    async () => {
      calls++
      return response(500)
    },
    {canCreate: async () => true}
  )
  await assert.rejects(
    () => broken.createIssue(actionInput),
    (error) => error instanceof JiraWriteError && error.kind === 'unknown'
  )

  const timeout = createJiraAdapter(
    async () => {
      throw new Error('socket timeout')
    },
    {canCreate: async () => true}
  )
  await assert.rejects(
    () => timeout.createIssue(actionInput),
    (error) => error instanceof JiraWriteError && error.kind === 'unknown'
  )
  assert.equal(calls, 2)
})

test('jira adapter searches the enhanced JQL endpoint with bounded parameters', async () => {
  const calls = []
  const jql = 'project = "RIQ" AND labels = "recalliq-0123456789abcdef"'
  const jira = createJiraAdapter(
    async (endpoint, options) => {
      calls.push({endpoint, options})
      return response(200, {
        issues: [
          {
            id: '1',
            key: 'RIQ-1',
            fields: {
              project: {id: '10001', key: 'RIQ'},
              issuetype: {id: '10000'},
              labels: ['recalliq-0123456789abcdef'],
              summary: 'RecallIQ evidence',
            },
          },
        ],
        nextPageToken: 'next-token',
        isLast: false,
      })
    },
    {canCreate: async () => true}
  )
  const page = await jira.searchIssues({
    jql,
    fields: ['project', 'issuetype', 'labels', 'summary'],
    maxResults: 50,
  })
  assert.equal(page.issues.length, 1)
  assert.equal(page.issues[0].projectId, '10001')
  assert.equal(page.nextPageToken, 'next-token')
  assert.equal(page.isLast, false)
  assert.equal(calls[0].endpoint.kind, 'searchJql')
  assert.equal(calls[0].options.method, 'POST')
  assert.equal(calls[0].options.body.jql, jql)
  assert.equal(calls[0].options.body.maxResults, 50)
})

test('jira search rejects malformed responses and caller-shaped JQL', async () => {
  const jira = createJiraAdapter(async () => response(200, {issues: [{key: 'not-an-issue'}]}), {
    canCreate: async () => true,
  })
  await assert.rejects(
    () => jira.searchIssues({jql: 'project = "RIQ"', fields: ['labels'], maxResults: 10}),
    (error) => error instanceof JiraError && error.kind === 'unavailable'
  )
  await assert.rejects(
    () => jira.searchIssues({jql: 'project = "RIQ"\u0000', fields: ['labels'], maxResults: 10}),
    (error) => error instanceof JiraError && error.kind === 'invalid'
  )
  await assert.rejects(
    () => jira.searchIssues({jql: 'project = "RIQ"', fields: ['labels'], maxResults: 101}),
    (error) => error instanceof JiraError && error.kind === 'invalid'
  )
})

test('enhanced JQL search does not certify incomplete or contradictory pagination', async () => {
  for (const body of [
    {issues: [], isLast: false},
    {issues: [], isLast: true, nextPageToken: 'next'},
    {issues: [], isLast: false, nextPageToken: 123},
    {issues: []},
  ]) {
    const jira = createJiraAdapter(async () => response(200, body), {canCreate: async () => true})
    await assert.rejects(
      () => jira.searchIssues({jql: 'project = "RIQ"', fields: ['labels'], maxResults: 10}),
      error => error instanceof JiraError && error.kind === 'unavailable'
    )
  }
})
