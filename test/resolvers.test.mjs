import test from 'node:test'
import assert from 'node:assert/strict'
import {NeedsAuthenticationError} from '@forge/api'
import {createResolvers} from '../src/platform/resolvers.ts'
import {JiraError} from '../src/platform/jira.ts'
import {ConfluenceError} from '../src/platform/confluence.ts'
import {CONFIG_KEY, DATA_KEY} from '../src/platform/store.ts'
import {confluenceAdapter, context, jiraAdapter, memoryKv, resolverDeps} from './fakes.mjs'

const mapping = {
  projectKey: 'RIQ',
  issueTypeId: '10000',
  defectKey: 'RIQ-1',
  pageRefs: {sop: '123'},
  datasetVersion: 'v1',
}
const ref = {investigationId: 'inv-1', revision: 1}
const validPayloads = {
  investigate: {supplierId: 'S1', partId: 'BC-BOLT', lotId: '4471', datasetVersion: 'v1'},
  explain: {ref, batchId: 'B-201'},
  simulate: {ref, gapId: 'EC-001', outcomeId: 'REC-103-A'},
  previewAction: {ref, subject: {kind: 'batch', id: 'B-201'}, type: 'evidence', projectKey: 'RIQ'},
  createAction: {
    ref,
    subject: {kind: 'batch', id: 'B-201'},
    type: 'evidence',
    projectKey: 'RIQ',
    previewId: 'preview-token-123456',
    confirmed: true,
  },
  commitEvidence: {
    investigationId: 'inv-1',
    expectedRevision: 1,
    recordId: 'REC-103-A',
    reason: 'Verified consumption record',
    confirmed: true,
  },
  history: {investigationId: 'inv-1'},
}
const call = (handlers, name, payload, ctx = context()) => handlers[name]({payload, context: ctx})

test('resolvers reject missing and anonymous identity', async () => {
  const handlers = createResolvers(resolverDeps())
  for (const ctx of [context({accountId: undefined}), context({accountType: 'anonymous'})]) {
    const reply = await call(handlers, 'status', {}, ctx)
    assert.equal(reply.ok, false)
    assert.equal(reply.code, 'FORBIDDEN')
    assert.ok(reply.requestId)
  }
})

test('resolvers fail closed when the SDK installation identity is absent', async () => {
  const handlers = createResolvers(resolverDeps({installationId: () => undefined}))
  const reply = await call(handlers, 'status', {})
  assert.equal(reply.code, 'FORBIDDEN')
})

test('resolvers accept a context without optional installation metadata', async () => {
  const handlers = createResolvers(resolverDeps())
  const ctx = context({installation: undefined, installContext: 'ari:cloud:ecosystem::installation/other'})
  const reply = await call(handlers, 'status', {}, ctx)
  assert.equal(reply.ok, true)
})

test('status reports honest unconfigured readiness', async () => {
  const handlers = createResolvers(resolverDeps())
  const reply = await call(handlers, 'status', {})
  assert.equal(reply.ok, true)
  assert.deepEqual(reply.data, {
    ready: false,
    reviewer: true,
    canCreate: false,
    jira: 'unavailable',
    confluence: 'unavailable',
    datasetVersion: 'v1',
  })
})

test('status never promotes the first visitor to reviewer', async () => {
  const handlers = createResolvers(resolverDeps({reviewers: []}))
  const reply = await call(handlers, 'status', {})
  assert.equal(reply.data.reviewer, false)
})

test('status rejects unexpected input fields', async () => {
  const handlers = createResolvers(resolverDeps())
  const reply = await call(handlers, 'status', {accountId: 'attacker'})
  assert.equal(reply.code, 'INVALID_INPUT')
})

test('reviewer setup initializes once and status reflects live grants', async () => {
  const kv = memoryKv()
  const handlers = createResolvers(resolverDeps({kv}))
  const first = await call(handlers, 'setupDemo', mapping)
  assert.equal(first.ok, true)
  assert.equal(first.data.ready, true)
  assert.equal(first.data.jira, 'live')
  assert.equal(first.data.confluence, 'live')
  assert.ok(kv.map.has(CONFIG_KEY))
  assert.ok(kv.map.has(DATA_KEY))

  const status = await call(handlers, 'status', {})
  assert.equal(status.ok, true)
  assert.equal(status.data.ready, true)
  assert.equal(status.data.jira, 'live')
  assert.equal(status.data.confluence, 'live')
})

test('non-reviewer setup is denied and writes nothing', async () => {
  const kv = memoryKv()
  const handlers = createResolvers(resolverDeps({kv, reviewers: []}))
  const reply = await call(handlers, 'setupDemo', mapping)
  assert.equal(reply.ok, false)
  assert.equal(reply.code, 'FORBIDDEN')
  assert.equal(kv.map.size, 0)
})

test('setup rejects invalid or privilege-escalating payloads', async () => {
  const kv = memoryKv()
  const handlers = createResolvers(resolverDeps({kv}))
  for (const bad of [
    {...mapping, reviewerId: 'attacker'},
    {...mapping, projectKey: 'lowercase'},
    {...mapping, pageRefs: {sop: 'abc'}},
    {...mapping, datasetVersion: 'v9'},
  ]) {
    const reply = await call(handlers, 'setupDemo', bad)
    assert.equal(reply.code, 'INVALID_INPUT')
  }
  assert.equal(kv.map.size, 0)
})

test('repeated identical setup preserves the original record', async () => {
  const kv = memoryKv()
  const handlers = createResolvers(resolverDeps({kv}))
  await call(handlers, 'setupDemo', mapping)
  const writes = kv.writes.length
  const second = await call(handlers, 'setupDemo', mapping)
  assert.equal(second.ok, true)
  assert.deepEqual(second.warnings, ['Existing configuration was preserved.'])
  assert.equal(kv.writes.length, writes)
})

test('identical setup replay stays idempotent when live sources drift', async () => {
  const kv = memoryKv()
  await call(createResolvers(resolverDeps({kv})), 'setupDemo', mapping)
  let pageReads = 0
  const handlers = createResolvers(
    resolverDeps({
      kv,
      confluence: confluenceAdapter({
        getPage: async () => {
          pageReads++
          throw new ConfluenceError('unavailable')
        },
      }),
    })
  )
  const writes = kv.writes.length
  const reply = await call(handlers, 'setupDemo', mapping)
  assert.equal(reply.ok, true)
  assert.equal(reply.data.ready, true)
  assert.equal(reply.data.confluence, 'unavailable')
  assert.equal(pageReads, 1)
  assert.equal(kv.writes.length, writes)
  assert.equal(reply.warnings[0], 'Existing configuration was preserved.')

  const conflict = await call(handlers, 'setupDemo', {...mapping, pageRefs: {change: '999'}})
  assert.equal(conflict.code, 'INVALID_INPUT')
  assert.match(conflict.recovery, /already configured/)
})

test('replay readiness reflects a storage failure in the post-initialization status check', async () => {
  const kv = memoryKv()
  await call(createResolvers(resolverDeps({kv})), 'setupDemo', mapping)
  const originalGet = kv.get
  let reads = 0
  kv.get = async (key) => {
    reads++
    if (reads > 3) throw new Error('kv down')
    return originalGet(key)
  }
  const handlers = createResolvers(resolverDeps({kv}))
  const reply = await call(handlers, 'setupDemo', mapping)
  assert.equal(reply.ok, true)
  assert.equal(reply.data.ready, false)
  assert.match(reply.warnings.join(' '), /Stored RecallIQ configuration is unavailable/)
})

test('setup rejects a page whose structured kind disagrees with its slot', async () => {
  const kv = memoryKv()
  const handlers = createResolvers(resolverDeps({kv}))
  const reply = await call(handlers, 'setupDemo', {...mapping, pageRefs: {sop: '456'}})
  assert.equal(reply.code, 'INVALID_INPUT')
  assert.equal(kv.map.size, 0)
})

test('status reports a configured defect that no longer matches its project', async () => {
  const kv = memoryKv()
  await call(createResolvers(resolverDeps({kv})), 'setupDemo', mapping)
  const base = jiraAdapter()
  const handlers = createResolvers(
    resolverDeps({
      kv,
      jira: jiraAdapter({
        getIssue: async (key) => ({...(await base.getIssue(key)), projectKey: 'OTHER'}),
      }),
    })
  )
  const status = await call(handlers, 'status', {})
  assert.equal(status.ok, true)
  assert.equal(status.data.jira, 'unavailable')
  assert.ok(status.warnings.some((warning) => /Jira defect is unavailable/.test(warning)))
})

test('setup rejects a defect whose Jira project id differs from the authorized project', async () => {
  const kv = memoryKv()
  const base = jiraAdapter()
  for (const projectId of ['99999', null]) {
    const handlers = createResolvers(
      resolverDeps({
        kv,
        jira: jiraAdapter({
          getIssue: async (key) => ({...(await base.getIssue(key)), projectId}),
        }),
      })
    )
    const reply = await call(handlers, 'setupDemo', mapping)
    assert.equal(reply.code, 'INVALID_INPUT', String(projectId))
    assert.match(reply.recovery, /does not belong to the selected project/)
    assert.equal(kv.map.size, 0)
  }
})

test('conflicting setup is rejected and the original mapping survives', async () => {
  const kv = memoryKv()
  const handlers = createResolvers(resolverDeps({kv}))
  await call(handlers, 'setupDemo', mapping)
  const reply = await call(handlers, 'setupDemo', {...mapping, pageRefs: {change: '999'}})
  assert.equal(reply.code, 'INVALID_INPUT')
  assert.deepEqual(kv.map.get(CONFIG_KEY).mapping.pageRefs, {sop: '123'})
})

test('interrupted setup is completed on retry', async () => {
  const kv = memoryKv()
  const handlers = createResolvers(resolverDeps({kv}))
  await call(handlers, 'setupDemo', mapping)
  kv.map.delete(CONFIG_KEY)
  const resumed = await call(handlers, 'setupDemo', mapping)
  assert.equal(resumed.ok, true)
  assert.deepEqual(resumed.warnings, ['Interrupted setup was completed.'])
  assert.ok(kv.map.has(CONFIG_KEY))
})

test('setup hides Jira project denial and writes nothing', async () => {
  const kv = memoryKv()
  const denied = new JiraError('forbidden')
  denied.message = 'Secret project details'
  const handlers = createResolvers(resolverDeps({kv, jira: jiraAdapter({getProject: async () => Promise.reject(denied)})}))
  const reply = await call(handlers, 'setupDemo', mapping)
  assert.equal(reply.code, 'FORBIDDEN')
  assert.doesNotMatch(JSON.stringify(reply), /Secret/)
  assert.equal(kv.map.size, 0)
})

test('setup hides Jira issue denial', async () => {
  const handlers = createResolvers(
    resolverDeps({jira: jiraAdapter({getIssue: async () => Promise.reject(new JiraError('forbidden'))})})
  )
  const reply = await call(handlers, 'setupDemo', mapping)
  assert.equal(reply.code, 'FORBIDDEN')
})

test('setup denies missing Jira create permission', async () => {
  const handlers = createResolvers(resolverDeps({jira: jiraAdapter({getPermissions: async () => ({create: false})})}))
  const reply = await call(handlers, 'setupDemo', mapping)
  assert.equal(reply.code, 'FORBIDDEN')
})

test('setup rejects an issue type the project does not expose', async () => {
  const handlers = createResolvers(resolverDeps({jira: jiraAdapter({findIssueType: async () => null})}))
  const reply = await call(handlers, 'setupDemo', mapping)
  assert.equal(reply.code, 'INVALID_INPUT')
})

test('setup rejects subtask issue types', async () => {
  const handlers = createResolvers(
    resolverDeps({jira: jiraAdapter({findIssueType: async () => ({id: '10001', name: 'Sub-task', subtask: true})})})
  )
  const reply = await call(handlers, 'setupDemo', mapping)
  assert.equal(reply.code, 'INVALID_INPUT')
  assert.match(reply.recovery, /Subtasks are not supported/)
})

test('setup denies an inaccessible Confluence page and writes nothing', async () => {
  const kv = memoryKv()
  const handlers = createResolvers(
    resolverDeps({kv, confluence: confluenceAdapter({getPage: async () => Promise.reject(new ConfluenceError('forbidden'))})})
  )
  const reply = await call(handlers, 'setupDemo', mapping)
  assert.equal(reply.code, 'FORBIDDEN')
  assert.equal(kv.map.size, 0)
})

test('setup reports unavailable Confluence', async () => {
  const handlers = createResolvers(
    resolverDeps({confluence: confluenceAdapter({getPage: async () => Promise.reject(new ConfluenceError('unavailable'))})})
  )
  const reply = await call(handlers, 'setupDemo', mapping)
  assert.equal(reply.code, 'SOURCE_UNAVAILABLE')
})

test('setup validates configured evidence bodies, not only metadata', async () => {
  const kv = memoryKv()
  let metadataReads = 0
  const handlers = createResolvers(
    resolverDeps({
      kv,
      confluence: confluenceAdapter({
        getPageMeta: async (id) => {
          metadataReads++
          return {id, title: 'Page', version: 1, updatedAt: null, path: null, spaceId: null}
        },
        getPage: async (id) => ({
          id,
          title: 'Page',
          version: 1,
          updatedAt: null,
          path: null,
          spaceId: null,
          source: 'confluence',
          mode: 'live',
          evidenceClass: 'contextual',
          representation: 'storage',
          text: 'Record ID: SOP-01\nDataset version: v1\nKind: sop\nPart ID: BC-BOLT-2\nStatus: recorded\nClaim: Different part',
        }),
      }),
    })
  )
  const reply = await call(handlers, 'setupDemo', mapping)
  assert.equal(reply.code, 'INVALID_INPUT')
  assert.equal(metadataReads, 0)
  assert.equal(kv.map.size, 0)
})

test('setup rejects a defect whose structured body disagrees with its identity', async () => {
  const kv = memoryKv()
  const base = jiraAdapter()
  for (const patch of [{projectKey: 'OTHER'}, {description: 'Record ID: DEF-01'}]) {
    const handlers = createResolvers(
      resolverDeps({
        kv,
        jira: jiraAdapter({
          getIssue: async (key) => ({...(await base.getIssue(key)), ...patch}),
        }),
      })
    )
    const reply = await call(handlers, 'setupDemo', mapping)
    assert.equal(reply.code, 'INVALID_INPUT', JSON.stringify(patch))
    assert.equal(kv.map.size, 0)
  }
})

test('setup never persists live document bodies', async () => {
  const kv = memoryKv()
  const handlers = createResolvers(resolverDeps({kv}))
  const reply = await call(handlers, 'setupDemo', mapping)
  assert.equal(reply.ok, true)
  const stored = JSON.stringify([...kv.map.values()])
  assert.doesNotMatch(stored, /Rejected brake-caliper bolts/)
  assert.doesNotMatch(stored, /Inspection procedure/)
  assert.doesNotMatch(stored, /A-103 permits lot 4472/)
  assert.equal(kv.map.get(CONFIG_KEY).mapping.defectKey, 'RIQ-1')
})

test('setup reports unavailable Jira without leaking details', async () => {
  const handlers = createResolvers(
    resolverDeps({jira: jiraAdapter({getProject: async () => Promise.reject(new JiraError('unavailable'))})})
  )
  const reply = await call(handlers, 'setupDemo', mapping)
  assert.equal(reply.code, 'SOURCE_UNAVAILABLE')
  assert.equal('stack' in reply, false)
})

test('setup reports a storage failure as internal', async () => {
  const kv = memoryKv()
  kv.setFailures = 1
  const handlers = createResolvers(resolverDeps({kv}))
  const reply = await call(handlers, 'setupDemo', mapping)
  assert.equal(reply.code, 'INTERNAL')
  assert.doesNotMatch(reply.recovery, /kv set failed/)
})

test('platform consent exceptions are not converted to source outages', async () => {
  const kv = memoryKv()
  await call(createResolvers(resolverDeps({kv})), 'setupDemo', mapping)

  const consent = new NeedsAuthenticationError('consent required', 'jira')
  const handlers = createResolvers(
    resolverDeps({kv, jira: jiraAdapter({getProject: async () => Promise.reject(consent)})})
  )
  await assert.rejects(() => call(handlers, 'status', {}), (error) => error === consent)
  await assert.rejects(() => call(handlers, 'setupDemo', mapping), (error) => error === consent)

  const confluenceConsent = new NeedsAuthenticationError('consent required', 'confluence')
  const confluenceHandlers = createResolvers(
    resolverDeps({kv, confluence: confluenceAdapter({getPage: async () => Promise.reject(confluenceConsent)})})
  )
  await assert.rejects(() => call(confluenceHandlers, 'status', {}), (error) => error === confluenceConsent)
})

test('status degrades to unavailable instead of presenting fixture data as live', async () => {
  const kv = memoryKv()
  const setup = createResolvers(resolverDeps({kv}))
  await call(setup, 'setupDemo', mapping)

  const jiraDown = createResolvers(
    resolverDeps({kv, jira: jiraAdapter({getProject: async () => Promise.reject(new JiraError('unavailable'))})})
  )
  const status = await call(jiraDown, 'status', {})
  assert.equal(status.ok, true)
  assert.equal(status.data.ready, true)
  assert.equal(status.data.jira, 'unavailable')
  assert.ok(status.warnings.length > 0)
})

test('status reports partial Confluence availability', async () => {
  const kv = memoryKv()
  const setup = createResolvers(resolverDeps({kv}))
  await call(setup, 'setupDemo', {...mapping, pageRefs: {sop: '123', change: '456'}})

  const base = confluenceAdapter()
  const partial = createResolvers(
    resolverDeps({
      kv,
      confluence: confluenceAdapter({
        getPage: async (id) => {
          if (id === '456') throw new ConfluenceError('forbidden')
          return base.getPage(id)
        },
      }),
    })
  )
  const status = await call(partial, 'status', {})
  assert.equal(status.data.confluence, 'partial')
})

test('status does not report invalid defect evidence as live', async () => {
  const kv = memoryKv()
  await call(createResolvers(resolverDeps({kv})), 'setupDemo', mapping)
  const base = jiraAdapter()
  const handlers = createResolvers(
    resolverDeps({
      kv,
      jira: jiraAdapter({
        getIssue: async (key) => ({...(await base.getIssue(key)), description: 'Not evidence'}),
      }),
    })
  )
  const status = await call(handlers, 'status', {})
  assert.equal(status.ok, true)
  assert.equal(status.data.ready, true)
  assert.equal(status.data.jira, 'unavailable')
  assert.ok(status.warnings.some((warning) => /Jira defect is unavailable/.test(warning)))
})

test('status reports invalid Confluence evidence honestly without leaking it', async () => {
  const kv = memoryKv()
  await call(createResolvers(resolverDeps({kv})), 'setupDemo', {...mapping, pageRefs: {sop: '123', change: '456'}})
  const base = confluenceAdapter()
  const baseJira = jiraAdapter()
  const reads = []
  let issueReads = 0
  let mode = 'partial'
  const handlers = createResolvers(
    resolverDeps({
      kv,
      jira: jiraAdapter({
        getIssue: async (key) => {
          issueReads++
          return baseJira.getIssue(key)
        },
      }),
      confluence: confluenceAdapter({
        getPage: async (id) => {
          reads.push(id)
          if (mode === 'unavailable' || id === '456') return {...(await base.getPage(id)), text: 'invalid'}
          return base.getPage(id)
        },
      }),
    })
  )
  const partial = await call(handlers, 'status', {})
  assert.equal(partial.data.confluence, 'partial')
  const warnings = partial.warnings.join(' ')
  assert.doesNotMatch(warnings, /456|CO-017|Page/)
  mode = 'unavailable'
  const unavailable = await call(handlers, 'status', {})
  assert.equal(unavailable.data.confluence, 'unavailable')
  assert.deepEqual(reads, ['123', '456', '123', '456'])
  assert.equal(issueReads, 2)
})

test('status reports a defect whose project id does not match the authorized project', async () => {
  const kv = memoryKv()
  await call(createResolvers(resolverDeps({kv})), 'setupDemo', mapping)
  const base = jiraAdapter()
  const handlers = createResolvers(
    resolverDeps({
      kv,
      jira: jiraAdapter({
        getIssue: async (key) => ({...(await base.getIssue(key)), projectId: '99999'}),
      }),
    })
  )
  const status = await call(handlers, 'status', {})
  assert.equal(status.ok, true)
  assert.equal(status.data.jira, 'unavailable')
  assert.ok(status.warnings.some((warning) => /Jira records are unavailable/.test(warning)))
})

test('status keeps the explicit approval downgrade warning', async () => {
  const kv = memoryKv()
  await call(createResolvers(resolverDeps({kv})), 'setupDemo', {...mapping, pageRefs: {deviation: '789'}})
  const base = confluenceAdapter()
  const handlers = createResolvers(
    resolverDeps({
      kv,
      confluence: confluenceAdapter({
        getPage: async (id) => {
          const page = await base.getPage(id)
          return {
            ...page,
            text: page.text.replace('Approver ID: QA-01\n', '').replace('Approved at: 2026-12-15T10:00:00Z\n', ''),
          }
        },
      }),
    })
  )
  const status = await call(handlers, 'status', {})
  assert.equal(status.data.confluence, 'live')
  assert.ok(status.warnings.some((warning) => /treated as unapproved/.test(warning)))
})

test('missing published data fails closed with accurate recovery', async () => {
  const kv = memoryKv()
  const handlers = createResolvers(resolverDeps({kv}))
  await call(handlers, 'setupDemo', mapping)
  kv.map.delete(DATA_KEY)

  const status = await call(handlers, 'status', {})
  assert.equal(status.ok, true)
  assert.equal(status.data.ready, false)
  assert.match(status.warnings.join(' '), /Contact the RecallIQ administrator/)
  assert.doesNotMatch(status.warnings.join(' '), /Run setup again/)

  const setup = await call(handlers, 'setupDemo', mapping)
  assert.equal(setup.code, 'INTERNAL')
  assert.equal(kv.map.has(DATA_KEY), false)
})

test('corrupted configuration is never reported ready or regenerated', async () => {
  const kv = memoryKv()
  const handlers = createResolvers(resolverDeps({kv}))
  await call(handlers, 'setupDemo', mapping)
  const config = kv.map.get(CONFIG_KEY)
  kv.map.set(CONFIG_KEY, {...config, mapping: {...config.mapping, defectKey: 'RIQ-2'}})

  const status = await call(handlers, 'status', {})
  assert.equal(status.ok, true)
  assert.equal(status.data.ready, false)
  assert.match(status.warnings.join(' '), /Contact the RecallIQ administrator/)

  const setup = await call(handlers, 'setupDemo', mapping)
  assert.equal(setup.code, 'INTERNAL')
  assert.equal(kv.map.get(CONFIG_KEY).mapping.defectKey, 'RIQ-2')
})

test('remaining resolvers are authenticated, validated and NOT_READY', async () => {
  const handlers = createResolvers(resolverDeps())
  for (const [name, payload] of Object.entries(validPayloads)) {
    const reply = await call(handlers, name, payload)
    assert.equal(reply.ok, false, name)
    assert.equal(reply.code, 'NOT_READY', name)

    const invalid = await call(handlers, name, {...payload, unexpected: true})
    assert.equal(invalid.code, 'INVALID_INPUT', name)

    const anonymous = await call(handlers, name, payload, context({accountId: undefined}))
    assert.equal(anonymous.code, 'FORBIDDEN', name)
  }
})
