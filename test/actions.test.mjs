import test from 'node:test'
import assert from 'node:assert/strict'
import {createResolvers} from '../src/platform/resolvers.ts'
import {planAction} from '../src/platform/actions.ts'
import {hydrateDataset} from '../src/platform/dataset.ts'
import {JiraError, adfToText} from '../src/platform/jira.ts'
import {actionKey, digestOf, investigationId, previewKey, resultKey} from '../src/platform/store.ts'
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

async function setup(overrides = {}) {
  const deps = resolverDeps(overrides)
  const handlers = createResolvers(deps)
  const reply = await call(handlers, 'setupDemo', mapping)
  assert.equal(reply.ok, true, JSON.stringify(reply))
  return {deps, handlers}
}

async function opened(overrides = {}) {
  const {deps, handlers} = await setup(overrides)
  const reply = await call(handlers, 'investigate', lot)
  assert.equal(reply.ok, true, JSON.stringify(reply))
  return {deps, handlers, inv: reply.data.investigationId, snapshot: reply.data}
}

const evidence = (inv, revision = 1) => ({
  ref: {investigationId: inv, revision},
  subject: {kind: 'gap', id: 'EC-001'},
  type: 'evidence',
  projectKey: 'RIQ',
})
const containment = (inv, batchId = 'B-202', revision = 1) => ({
  ref: {investigationId: inv, revision},
  subject: {kind: 'batch', id: batchId},
  type: 'containment',
  projectKey: 'RIQ',
})

function makeIssue(input, n) {
  return {
    id: String(30000 + n),
    key: `RIQ-${100 + n}`,
    summary: input.summary,
    issueTypeId: input.issueTypeId,
    projectId: '10001',
    projectKey: 'RIQ',
    description: adfToText(input.description).text,
    descriptionComplete: true,
    updated: null,
    version: '1',
    labels: [...input.labels],
  }
}

function searchShape(issue) {
  return {
    id: issue.id,
    key: issue.key,
    summary: issue.summary,
    issueTypeId: issue.issueTypeId,
    projectId: issue.projectId,
    projectKey: issue.projectKey,
    labels: [...issue.labels],
  }
}

// A small Jira world: created issues are readable and searchable, while the
// configured defect issue still comes from the existing fake adapter.
function jiraWorld({create, search, getIssue} = {}) {
  const base = jiraAdapter()
  const issues = new Map()
  const calls = {create: 0, search: 0, getIssue: 0, lastCreate: null}
  let sequence = 0
  const adapter = jiraAdapter({
    getIssue: async (key) => {
      calls.getIssue++
      if (issues.has(key)) {
        if (getIssue) return getIssue(key, issues.get(key))
        return issues.get(key)
      }
      return base.getIssue(key)
    },
    createIssue: async (input) => {
      calls.create++
      calls.lastCreate = input
      if (create) return create(input, issues)
      const issue = makeIssue(input, ++sequence)
      issues.set(issue.key, issue)
      return {id: issue.id, key: issue.key}
    },
    searchIssues: async (input) => {
      calls.search++
      if (search) return search(input, issues)
      return {
        issues: [...issues.values()].map(searchShape),
        nextPageToken: null,
        isLast: true,
      }
    },
  })
  return {adapter, issues, calls}
}

async function preview(handlers, action) {
  const reply = await call(handlers, 'previewAction', action)
  assert.equal(reply.ok, true, JSON.stringify(reply))
  return reply.data
}

async function confirm(handlers, action, previewId, overrides = {}, ctx = context()) {
  return call(handlers, 'createAction', {...action, previewId, confirmed: true, ...overrides}, ctx)
}

function storedPreview(deps, token) {
  return deps.kv.map.get(previewKey(token))
}

function reservationDraft(saved, claimId = 'f'.repeat(32), accountId = 'user-2') {
  return {
    schemaVersion: 1,
    kind: 'action',
    installationId: 'install-1',
    actionIdentity: saved.actionIdentity,
    correlationId: saved.correlationId,
    action: saved.action,
    investigationId: saved.investigationId,
    revision: saved.revision,
    projectId: saved.projectId,
    projectKey: saved.projectKey,
    issueTypeId: saved.issueTypeId,
    issueTypeName: saved.issueTypeName,
    summary: saved.summary,
    descriptionDigest: digestOf(adfToText(saved.description).text),
    labels: saved.labels,
    claimId,
    accountId,
    at: '2026-12-18T00:00:00.000Z',
  }
}

test('previews a valid evidence request without writing to Jira or revisions', async () => {
  const world = jiraWorld()
  const {deps, handlers, inv} = await opened({jira: world.adapter})
  const revisionsBefore = [...deps.kv.map.keys()].filter((key) => key.startsWith('rev:'))
  const previewReply = await preview(handlers, evidence(inv))
  assert.match(previewReply.previewId, /^[a-f0-9]{48}$/)
  assert.match(previewReply.summary, /^RecallIQ evidence BC-BOLT lot 4471 EC-001$/)
  for (const text of [
    'Target Jira project: RIQ (10001)',
    'Issue type: Bug (10000)',
    `Investigation: ${inv} revision 1`,
    'Supplier / part / lot: S1 / BC-BOLT / 4471',
    'Selected subject: gap EC-001',
    'Requested action: evidence verification',
    'Gap population: 160 units (shipped 60, warehouse 100, unknown 0)',
    'Potentially affected: 160 units, including 60 shipped.',
    'Required evidence: Verified consumption record',
    'contextual evidence only',
    'Synthetic demonstration data',
    'Correlation: recalliq-',
  ]) {
    assert.ok(previewReply.body.includes(text), text)
  }
  const record = storedPreview(deps, previewReply.previewId)
  assert.equal(Date.parse(record.expiresAt) - Date.parse(record.createdAt), 5 * 60_000)
  const previewWrite = deps.kv.writes.find((write) => write.key === previewKey(previewReply.previewId))
  assert.deepEqual(previewWrite.options.ttl, {value: 10, unit: 'MINUTES'})
  assert.equal(record.accountId, 'user-1')
  assert.ok(Buffer.byteLength(JSON.stringify(record)) < 128 * 1024)
  assert.equal(world.calls.create, 0)
  assert.equal(world.calls.search, 0)
  assert.deepEqual([...deps.kv.map.keys()].filter((key) => key.startsWith('rev:')), revisionsBefore)
})

test('previews a valid containment request for an exposed batch', async () => {
  const {handlers, inv} = await opened()
  const reply = await preview(handlers, containment(inv, 'B-202'))
  assert.match(reply.summary, /^RecallIQ containment BC-BOLT lot 4471 B-202$/)
  for (const text of [
    'Requested action: containment review',
    'Batch exposure: confirmed 0, potential 160, excluded 0 (population 160).',
    'Potential units: shipped 60, warehouse 100, unknown 0.',
    'Destinations: Dealer B [SH-302]',
    'not an inventory hold, product recall or regulatory authorization',
    'no physical operation has been performed',
  ]) {
    assert.ok(reply.body.includes(text), text)
  }
})

test('rejects invalid subject and action combinations', async () => {
  const {handlers, inv} = await opened()
  for (const action of [
    {...evidence(inv), subject: {kind: 'batch', id: 'B-202'}},
    {...containment(inv), subject: {kind: 'gap', id: 'EC-001'}},
    {...evidence(inv), subject: {kind: 'gap', id: 'EC-999'}},
    {...containment(inv), subject: {kind: 'batch', id: 'B-999'}},
    {...containment(inv, 'B-203')},
    {...evidence(inv), projectKey: 'OTHER'},
  ]) {
    const reply = await call(handlers, 'previewAction', action)
    assert.equal(reply.ok, false, JSON.stringify(action))
    assert.equal(reply.code, 'INVALID_INPUT', JSON.stringify(action))
  }
})

test('preview rejects unknown investigations and stale revisions', async () => {
  const {handlers, inv} = await opened()
  for (const ref of [
    {investigationId: investigationId({...lot, lotId: '4472'}), revision: 1},
    {investigationId: inv, revision: 2},
  ]) {
    const reply = await call(handlers, 'previewAction', {...evidence(inv), ref})
    assert.equal(reply.ok, false)
    assert.ok(['INVALID_INPUT', 'STALE_REVISION'].includes(reply.code), reply.code)
  }
})

test('preview requires project access, create permission and a usable issue type', async () => {
  const {deps, handlers, inv} = await opened()
  const denied = createResolvers(
    resolverDeps({kv: deps.kv, jira: jiraAdapter({getProject: async () => Promise.reject(new JiraError('forbidden'))})})
  )
  assert.equal((await call(denied, 'previewAction', evidence(inv))).code, 'FORBIDDEN')

  const noCreate = createResolvers(
    resolverDeps({kv: deps.kv, jira: jiraAdapter({getPermissions: async () => ({create: false})})})
  )
  assert.equal((await call(noCreate, 'previewAction', evidence(inv))).code, 'FORBIDDEN')

  const noType = createResolvers(resolverDeps({kv: deps.kv, jira: jiraAdapter({findIssueType: async () => null})}))
  assert.equal((await call(noType, 'previewAction', evidence(inv))).code, 'INVALID_INPUT')
})

test('preview does not copy restricted or contextual document content', async () => {
  const {handlers, inv} = await opened()
  const reply = await preview(handlers, containment(inv, 'B-202'))
  const text = JSON.stringify(reply)
  for (const secret of [
    'permits lot 4472',
    'Rejected brake-caliper bolts',
    'Inspection procedure',
    'Page',
  ]) {
    assert.ok(!text.includes(secret), secret)
  }
})

test('creates exactly one Jira issue after explicit confirmation', async () => {
  const world = jiraWorld()
  const {handlers, inv} = await opened({jira: world.adapter})
  const action = evidence(inv)
  const previewReply = await preview(handlers, action)
  const reply = await confirm(handlers, action, previewReply.previewId)
  assert.equal(reply.ok, true, JSON.stringify(reply))
  assert.equal(reply.data.status, 'created')
  assert.equal(reply.data.issueKey, 'RIQ-101')
  assert.equal(reply.data.url, 'https://example.atlassian.net/browse/RIQ-101')
  assert.equal(world.issues.size, 1)
  assert.equal(world.calls.create, 1)
  assert.equal(world.calls.lastCreate.projectKey, 'RIQ')
  assert.equal(world.calls.lastCreate.projectId, '10001')
  assert.equal(world.calls.lastCreate.issueTypeId, '10000')
  assert.equal(world.calls.lastCreate.description.type, 'doc')
})

test('confirms an action whose stored preview was reordered by the KVS round trip', async () => {
  // Forge KVS does not preserve object key order. The preview record must still
  // match the freshly planned action after a key-order-normalizing round trip.
  const sortedKeys = (value) => {
    if (Array.isArray(value)) return value.map(sortedKeys)
    if (value && typeof value === 'object') {
      return Object.fromEntries(Object.keys(value).sort().map((key) => [key, sortedKeys(value[key])]))
    }
    return value
  }
  const world = jiraWorld()
  const {handlers, deps, inv} = await opened({jira: world.adapter})
  const action = evidence(inv)
  const previewReply = await preview(handlers, action)
  const stored = storedPreview(deps, previewReply.previewId)
  assert.ok(stored)
  deps.kv.map.set(previewKey(previewReply.previewId), sortedKeys(stored))
  const reply = await confirm(handlers, action, previewReply.previewId)
  assert.equal(reply.ok, true, JSON.stringify(reply))
  assert.equal(reply.data.status, 'created')
  assert.equal(world.calls.create, 1)
})

test('requires literal confirmation and rejects tampered or forged requests', async () => {
  const world = jiraWorld()
  const {handlers, inv} = await opened({jira: world.adapter})
  const action = evidence(inv)
  const previewReply = await preview(handlers, action)
  for (const payload of [
    {...action, previewId: previewReply.previewId},
    {...action, previewId: previewReply.previewId, confirmed: false},
    {...action, previewId: previewReply.previewId, confirmed: true, fields: {summary: 'forged'}},
    {...action, previewId: 'f'.repeat(48), confirmed: true},
    {...action, subject: {kind: 'gap', id: 'EC-002'}, previewId: previewReply.previewId, confirmed: true},
  ]) {
    const reply = await call(handlers, 'createAction', payload)
    assert.equal(reply.ok, false, JSON.stringify(payload))
    assert.equal(reply.code, 'INVALID_INPUT', JSON.stringify(payload))
  }
  assert.equal(world.calls.create, 0)
})

test('rejects cross-account and cross-installation preview replay', async () => {
  const world = jiraWorld()
  const {handlers, deps, inv} = await opened({jira: world.adapter})
  const action = evidence(inv)
  const previewReply = await preview(handlers, action)

  const otherAccount = await confirm(handlers, action, previewReply.previewId, {}, context({accountId: 'user-2'}))
  assert.equal(otherAccount.code, 'FORBIDDEN')

  const foreign = createResolvers(resolverDeps({kv: deps.kv, installationId: () => 'install-2'}))
  const otherInstallation = await confirm(foreign, action, previewReply.previewId)
  assert.equal(otherInstallation.ok, false)
  assert.equal(world.calls.create, 0)
})

test('rejects revoked permissions, invalid issue types and revision changes after preview', async () => {
  const world = jiraWorld()
  const {deps, handlers, inv} = await opened({jira: world.adapter})
  const action = evidence(inv)
  const first = await preview(handlers, action)

  const revoked = createResolvers(
    resolverDeps({kv: deps.kv, jira: jiraAdapter({getPermissions: async () => ({create: false})})})
  )
  assert.equal((await confirm(revoked, action, first.previewId)).code, 'FORBIDDEN')

  const badType = createResolvers(resolverDeps({kv: deps.kv, jira: jiraAdapter({findIssueType: async () => null})}))
  assert.equal((await confirm(badType, action, first.previewId)).code, 'INVALID_INPUT')

  const committed = await call(handlers, 'commitEvidence', {
    investigationId: inv,
    expectedRevision: 1,
    recordId: 'REC-103-B',
    reason: 'Verified consumption record',
    confirmed: true,
  })
  assert.equal(committed.ok, true, JSON.stringify(committed))
  assert.equal((await confirm(handlers, action, first.previewId)).code, 'STALE_REVISION')
  assert.equal(world.calls.create, 0)
})

test('rejects an expired preview', async () => {
  let clock = Date.parse('2026-12-18T00:00:00.000Z')
  const now = () => new Date(clock).toISOString()
  const {handlers, inv} = await opened({now})
  const action = evidence(inv)
  const previewReply = await preview(handlers, action)
  clock += 5 * 60_000 + 1
  const reply = await confirm(handlers, action, previewReply.previewId)
  assert.equal(reply.code, 'INVALID_INPUT')
  assert.match(reply.recovery, /expired/i)
})

test('repeated confirmation returns the existing issue instead of creating another', async () => {
  const world = jiraWorld()
  const {handlers, inv} = await opened({jira: world.adapter})
  const action = evidence(inv)
  const previewReply = await preview(handlers, action)
  const first = await confirm(handlers, action, previewReply.previewId)
  const second = await confirm(handlers, action, previewReply.previewId)
  assert.equal(first.data.issueKey, second.data.issueKey)
  assert.equal(second.data.status, 'existing')
  assert.equal(world.calls.create, 1)
  assert.equal(world.issues.size, 1)
})

test('two previews of the same logical action share one issue', async () => {
  const world = jiraWorld()
  const {handlers, deps, inv} = await opened({jira: world.adapter})
  const action = evidence(inv)
  const first = await preview(handlers, action)
  const second = await preview(handlers, action)
  assert.notEqual(first.previewId, second.previewId)
  const left = storedPreview(deps, first.previewId)
  const right = storedPreview(deps, second.previewId)
  assert.equal(left.actionIdentity, right.actionIdentity)
  assert.equal(left.correlationId, right.correlationId)

  const created = await confirm(handlers, action, first.previewId)
  const existing = await confirm(handlers, action, second.previewId)
  assert.equal(created.data.status, 'created')
  assert.equal(existing.data.status, 'existing')
  assert.equal(created.data.issueKey, existing.data.issueKey)
  assert.equal(world.calls.create, 1)
})

test('concurrent confirmations by one user create at most one issue', async () => {
  const world = jiraWorld()
  const {handlers, inv} = await opened({jira: world.adapter})
  const action = evidence(inv)
  const previewReply = await preview(handlers, action)
  const replies = await Promise.all([
    confirm(handlers, action, previewReply.previewId),
    confirm(handlers, action, previewReply.previewId),
  ])
  assert.equal(replies.filter((reply) => reply.ok).length, 2, JSON.stringify(replies))
  assert.equal(world.calls.create, 1)
  assert.equal(world.issues.size, 1)
})

test('concurrent confirmations by different authorized users create at most one issue', async () => {
  const world = jiraWorld()
  const {handlers, inv} = await opened({jira: world.adapter})
  const action = evidence(inv)
  const first = await preview(handlers, action)
  const second = await call(handlers, 'previewAction', action, context({accountId: 'user-2'}))
  assert.equal(second.ok, true, JSON.stringify(second))

  const replies = await Promise.all([
    confirm(handlers, action, first.previewId),
    confirm(handlers, action, second.data.previewId, {}, context({accountId: 'user-2'})),
  ])
  assert.equal(replies.filter((reply) => reply.ok).length, 2, JSON.stringify(replies))
  assert.equal(world.calls.create, 1)
  assert.equal(world.issues.size, 1)
})

test('a lost reservation response cannot authorize any automatic POST', async () => {
  const world = jiraWorld()
  const {deps, handlers, inv} = await opened({jira: world.adapter})
  const action = evidence(inv)
  const previewReply = await preview(handlers, action)
  const identity = storedPreview(deps, previewReply.previewId).actionIdentity
  deps.kv.lostResponseKeys = [actionKey(identity)]
  const reply = await confirm(handlers, action, previewReply.previewId)
  assert.equal(reply.ok, true, JSON.stringify(reply))
  assert.equal(reply.data.status, 'pending')
  assert.equal((await confirm(handlers, action, previewReply.previewId)).data.status, 'pending')
  assert.equal(world.calls.create, 0)
  assert.equal(world.issues.size, 0)
})

test('a Jira timeout after creation is reconciled by search without a second POST', async () => {
  const world = jiraWorld({
    create: async (input, issues) => {
      const issue = makeIssue(input, 1)
      issues.set(issue.key, issue)
      throw new Error('socket timeout')
    },
  })
  const {handlers, inv} = await opened({jira: world.adapter})
  const action = evidence(inv)
  const previewReply = await preview(handlers, action)
  const first = await confirm(handlers, action, previewReply.previewId)
  assert.equal(first.ok, true, JSON.stringify(first))
  assert.equal(first.data.status, 'unknown')
  const second = await confirm(handlers, action, previewReply.previewId)
  assert.equal(second.ok, true, JSON.stringify(second))
  assert.equal(second.data.status, 'existing')
  assert.equal(second.data.issueKey, 'RIQ-101')
  assert.equal(world.calls.create, 1)
})

test('a successful creation with a failed result write returns unknown and later reconciles', async () => {
  const world = jiraWorld()
  const kv = memoryKv()
  const originalSet = kv.set
  let failed = false
  kv.set = async (key, value, options) => {
    if (!failed && key.startsWith('result:')) {
      failed = true
      throw new Error('kv down')
    }
    return originalSet(key, value, options)
  }
  const {handlers, inv} = await opened({jira: world.adapter, kv})
  const action = evidence(inv)
  const previewReply = await preview(handlers, action)
  const first = await confirm(handlers, action, previewReply.previewId)
  assert.equal(first.data.status, 'unknown')
  const second = await confirm(handlers, action, previewReply.previewId)
  assert.equal(second.data.status, 'existing')
  assert.equal(second.data.issueKey, 'RIQ-101')
  assert.equal(world.calls.create, 1)
})

test('zero search matches return pending and never trigger another POST', async () => {
  const world = jiraWorld({
    create: async () => {
      throw new Error('timeout before create')
    },
  })
  const {handlers, inv} = await opened({jira: world.adapter})
  const action = evidence(inv)
  const previewReply = await preview(handlers, action)
  const first = await confirm(handlers, action, previewReply.previewId)
  assert.equal(first.data.status, 'unknown')
  const second = await confirm(handlers, action, previewReply.previewId)
  assert.equal(second.data.status, 'pending')
  assert.match(second.warnings.join(' '), /may lag/i)
  assert.equal(world.calls.create, 1)
})

test('multiple or inconsistent search candidates require manual review', async () => {
  const world = jiraWorld({
    create: async () => {
      throw new Error('timeout before create')
    },
    search: async (_input, issues) => {
      const first = makeIssue({summary: 'a', issueTypeId: '10000', labels: ['x']}, 1)
      const second = makeIssue({summary: 'b', issueTypeId: '10000', labels: ['x']}, 2)
      issues.set(first.key, first)
      issues.set(second.key, second)
      return {issues: [searchShape(first), searchShape(second)], nextPageToken: null, isLast: true}
    },
  })
  const {handlers, inv} = await opened({jira: world.adapter})
  const action = evidence(inv)
  const previewReply = await preview(handlers, action)
  await confirm(handlers, action, previewReply.previewId)
  const reply = await confirm(handlers, action, previewReply.previewId)
  assert.equal(reply.data.status, 'unknown')
  assert.match(reply.warnings.join(' '), /More than one|consistent/i)
  assert.equal(world.calls.create, 1)
})

test('a candidate with wrong project or type is never accepted', async () => {
  const world = jiraWorld({
    create: async (input, issues) => {
      const issue = {...makeIssue(input, 1), projectId: '99999'}
      issues.set(issue.key, issue)
      throw new Error('timeout')
    },
  })
  const {handlers, inv} = await opened({jira: world.adapter})
  const action = evidence(inv)
  const previewReply = await preview(handlers, action)
  await confirm(handlers, action, previewReply.previewId)
  const reply = await confirm(handlers, action, previewReply.previewId)
  assert.equal(reply.data.status, 'unknown')
  assert.match(reply.warnings.join(' '), /inconsistent/i)
})

test('pagination that cannot establish uniqueness requires manual review', async () => {
  const world = jiraWorld({
    create: async () => {
      throw new Error('timeout before create')
    },
    search: async () => {
      const issue = makeIssue({summary: 'a', issueTypeId: '10000', labels: ['x']}, 1)
      return {issues: [searchShape(issue)], nextPageToken: 'next-page', isLast: false}
    },
  })
  const {handlers, inv} = await opened({jira: world.adapter})
  const action = evidence(inv)
  const previewReply = await preview(handlers, action)
  await confirm(handlers, action, previewReply.previewId)
  const reply = await confirm(handlers, action, previewReply.previewId)
  assert.equal(reply.data.status, 'unknown')
  assert.match(reply.warnings.join(' '), /uniqueness/i)
  assert.equal(world.calls.search, 5)
})

test('a restricted existing issue is reported without disclosing its key or URL', async () => {
  const world = jiraWorld()
  const {deps, handlers, inv} = await opened({jira: world.adapter})
  const action = evidence(inv)
  const previewReply = await preview(handlers, action)
  const created = await confirm(handlers, action, previewReply.previewId)
  assert.equal(created.data.status, 'created')

  const restricted = createResolvers(
    resolverDeps({
      kv: deps.kv,
      jira: jiraAdapter({
        getIssue: async (key) => {
          if (key === created.data.issueKey) throw new JiraError('forbidden')
          return jiraAdapter().getIssue(key)
        },
      }),
    })
  )
  const reply = await confirm(restricted, action, previewReply.previewId)
  assert.equal(reply.ok, true, JSON.stringify(reply))
  assert.equal(reply.data.status, 'unknown')
  const text = JSON.stringify(reply)
  assert.ok(!text.includes(created.data.issueKey))
  assert.ok(!text.includes('https://example.atlassian.net/browse/'))
})

test('a conflicting reservation prevents any Jira POST', async () => {
  const world = jiraWorld()
  const {deps, handlers, inv} = await opened({jira: world.adapter})
  const action = evidence(inv)
  const previewReply = await preview(handlers, action)
  const saved = storedPreview(deps, previewReply.previewId)
  const written = await deps.store('install-1').reserveAction(reservationDraft(saved))
  assert.equal(written.state, 'created')
  const reply = await confirm(handlers, action, previewReply.previewId)
  assert.equal(reply.ok, true, JSON.stringify(reply))
  assert.equal(reply.data.status, 'pending')
  assert.equal(world.calls.create, 0)
})

test('corrupted preview, reservation and result records fail closed', async () => {
  const world = jiraWorld()
  const {deps, handlers, inv} = await opened({jira: world.adapter})
  const action = evidence(inv)
  const previewReply = await preview(handlers, action)
  const previewRecord = storedPreview(deps, previewReply.previewId)
  deps.kv.map.set(previewKey(previewReply.previewId), {...previewRecord, summary: 'tampered'})
  const corruptPreview = await confirm(handlers, action, previewReply.previewId)
  assert.equal(corruptPreview.code, 'INTERNAL')

  deps.kv.map.set(previewKey(previewReply.previewId), previewRecord)
  const created = await confirm(handlers, action, previewReply.previewId)
  assert.equal(created.data.status, 'created')
  const identity = previewRecord.actionIdentity
  const result = deps.kv.map.get(resultKey(identity))
  deps.kv.map.set(resultKey(identity), {...result, issueKey: 'RIQ-999'})
  const corruptResult = await confirm(handlers, action, previewReply.previewId)
  assert.equal(corruptResult.code, 'INTERNAL')
})

test('a failed final recheck does not burn the reservation', async () => {
  const world = jiraWorld()
  let permissionCalls = 0
  const flaky = jiraAdapter({
    getPermissions: async () => {
      permissionCalls++
      if (permissionCalls === 4) throw new JiraError('unavailable')
      return {create: true}
    },
  })
  const {deps, handlers, inv} = await opened({jira: flaky})
  const action = evidence(inv)
  const previewReply = await preview(handlers, action)
  const identity = storedPreview(deps, previewReply.previewId).actionIdentity

  const failed = await confirm(handlers, action, previewReply.previewId)
  assert.equal(failed.code, 'SOURCE_UNAVAILABLE')
  assert.equal(deps.kv.map.has(actionKey(identity)), false)
  assert.equal(world.calls.create, 0)

  const healthy = createResolvers(resolverDeps({kv: deps.kv, jira: world.adapter}))
  const retried = await confirm(healthy, action, previewReply.previewId)
  assert.equal(retried.ok, true, JSON.stringify(retried))
  assert.equal(retried.data.status, 'created')
  assert.equal(world.calls.create, 1)
})

test('an uncertain create stays reconcilable after the investigation revision advances', async () => {
  const world = jiraWorld({
    create: async (input, issues) => {
      const issue = makeIssue(input, 1)
      issues.set(issue.key, issue)
      throw new Error('timeout')
    },
  })
  const {handlers, inv} = await opened({jira: world.adapter})
  const action = evidence(inv)
  const previewReply = await preview(handlers, action)
  const first = await confirm(handlers, action, previewReply.previewId)
  assert.equal(first.data.status, 'unknown')

  const committed = await call(handlers, 'commitEvidence', {
    investigationId: inv,
    expectedRevision: 1,
    recordId: 'REC-103-B',
    reason: 'Verified consumption record',
    confirmed: true,
  })
  assert.equal(committed.ok, true, JSON.stringify(committed))

  const retry = await confirm(handlers, action, previewReply.previewId)
  assert.equal(retry.ok, true, JSON.stringify(retry))
  assert.equal(retry.data.status, 'existing')
  assert.equal(retry.data.issueKey, 'RIQ-101')
  assert.equal(world.calls.create, 1)
})

test('an issue type rename invalidates the preview without claiming corruption', async () => {
  const world = jiraWorld()
  const {deps, handlers, inv} = await opened({jira: world.adapter})
  const action = evidence(inv)
  const previewReply = await preview(handlers, action)
  const renamed = createResolvers(
    resolverDeps({
      kv: deps.kv,
      jira: jiraAdapter({
        findIssueType: async (_projectKey, id) => ({id: String(id), name: 'Renamed', subtask: false}),
      }),
    })
  )
  const reply = await confirm(renamed, action, previewReply.previewId)
  assert.equal(reply.code, 'INVALID_INPUT')
  assert.match(reply.recovery, /issue type changed/i)
  assert.equal(world.calls.create, 0)
})

test('containment bodies mark a truncated destination list', async () => {
  const {deps, handlers, inv} = await opened()
  const previewReply = await preview(handlers, containment(inv, 'B-202'))
  const record = storedPreview(deps, previewReply.previewId)
  const [stored] = await deps.store('install-1').readRevisions(inv)
  const snapshot = structuredClone(stored.snapshot)
  const batch = snapshot.batches.find((item) => item.batchId === 'B-202')
  batch.destinations = Array.from({length: 14}, (_, index) => ({
    id: `E-${index}`,
    destinationId: `D-${index}`,
    state: 'U',
    location: 'warehouse',
    units: 1,
  }))
  const data = await deps.store('install-1').readData()
  const plan = planAction({
    dataset: hydrateDataset(data),
    snapshot,
    ranking: stored.ranking,
    action: record.action,
    project: {id: record.projectId, key: record.projectKey},
    issueType: {id: record.issueTypeId, name: record.issueTypeName},
  })
  assert.match(plan.bodyText, /and 2 more destination groups/)
})

test('an uncertain preview write returns preview-specific recovery', async () => {
  const {deps, handlers, inv} = await opened()
  const action = evidence(inv)
  const originalSet = deps.kv.set
  const originalGet = deps.kv.get
  let armed = false
  deps.kv.set = async (key, value, options) => {
    if (key.startsWith('preview:')) {
      armed = true
      throw new Error('set failed')
    }
    return originalSet(key, value, options)
  }
  deps.kv.get = async (key) => {
    if (armed && key.startsWith('preview:')) {
      armed = false
      throw new Error('get failed')
    }
    return originalGet(key)
  }
  const reply = await call(handlers, 'previewAction', action)
  assert.equal(reply.code, 'WRITE_UNKNOWN')
  assert.match(reply.recovery, /preview/i)
  deps.kv.set = originalSet
  deps.kv.get = originalGet
})

test('a corrupted reservation fails closed before any Jira POST', async () => {
  const world = jiraWorld()
  const {deps, handlers, inv} = await opened({jira: world.adapter})
  const action = evidence(inv)
  const previewReply = await preview(handlers, action)
  const saved = storedPreview(deps, previewReply.previewId)
  await deps.store('install-1').reserveAction(reservationDraft(saved))
  const key = actionKey(saved.actionIdentity)
  const record = deps.kv.map.get(key)
  deps.kv.map.set(key, {...record, summary: 'tampered'})
  const reply = await confirm(handlers, action, previewReply.previewId)
  assert.equal(reply.code, 'INTERNAL')
  assert.equal(world.calls.create, 0)
})

test('a revision committed during reservation prevents an otherwise stale Jira write', async () => {
  const world = jiraWorld()
  const {deps, handlers, inv} = await opened({jira: world.adapter})
  const action = evidence(inv)
  const p = await preview(handlers, action)
  const set = deps.kv.set.bind(deps.kv)
  deps.kv.set = async (key, value, options) => {
    await set(key, value, options)
    if (key.startsWith('action:')) {
      const committed = await call(handlers, 'commitEvidence', {
        investigationId: inv, expectedRevision: 1, recordId: 'REC-103-B',
        reason: 'Verified consumption record', confirmed: true,
      })
      assert.equal(committed.ok, true, JSON.stringify(committed))
    }
  }
  const reply = await confirm(handlers, action, p.previewId)
  assert.equal(reply.data.status, 'unknown')
  assert.match(reply.warnings.join(' '), /No Jira POST was attempted/)
  assert.equal(world.calls.create, 0)
  assert.equal((await confirm(handlers, action, p.previewId)).data.status, 'pending')
  assert.equal(world.calls.create, 0)
})

test('legacy RecallIQ reservation reconciles after head advances and preview expires without another POST', async () => {
  let clock = Date.parse('2026-12-18T00:00:00.000Z')
  const world = jiraWorld({create: async (input, issues) => {
    const issue = makeIssue(input, 1)
    issues.set(issue.key, issue)
    throw new Error('timeout')
  }})
  const {deps, handlers, inv} = await opened({jira: world.adapter, now: () => new Date(clock).toISOString()})
  const action = evidence(inv)
  const p = await preview(handlers, action)
  assert.equal((await confirm(handlers, action, p.previewId)).data.status, 'unknown')
  // Freeze the Phase 8 fixture's Jira text, labels and projected ADF digest.
  const reserved = deps.kv.map.get(actionKey(storedPreview(deps, p.previewId).actionIdentity))
  assert.equal(reserved.summary, 'RecallIQ evidence BC-BOLT lot 4471 EC-001')
  assert.deepEqual(reserved.labels, ['recalliq', 'recalliq-f878c5c64d4b031a', 'recalliq-evidence'])
  assert.equal(reserved.descriptionDigest, '10cc261b0eb26a8bb805b9ee7e7227d9249f4f28d6b67e9e843b2cd5421a4fab')
  const committed = await call(handlers, 'commitEvidence', {
    investigationId: inv, expectedRevision: 1, recordId: 'REC-103-B',
    reason: 'Verified consumption record', confirmed: true,
  })
  assert.equal(committed.ok, true, JSON.stringify(committed))
  clock += 11 * 60_000
  deps.kv.map.delete(previewKey(p.previewId))
  const historical = await call(handlers, 'previewAction', action)
  assert.equal(historical.ok, true, JSON.stringify(historical))
  assert.match(historical.warnings.join(' '), /reconcile only/i)
  const result = await confirm(handlers, action, historical.data.previewId)
  assert.equal(result.data.status, 'existing')
  assert.equal(result.data.issueKey, 'RIQ-101')
  assert.equal(world.calls.create, 1)
})

test('a reconciliation candidate with matching metadata but different description is rejected', async () => {
  const world = jiraWorld({create: async (input, issues) => {
    const issue = {...makeIssue(input, 1), description: 'Unrelated work'}
    issues.set(issue.key, issue)
    throw new Error('timeout')
  }})
  const {handlers, inv} = await opened({jira: world.adapter})
  const action = evidence(inv)
  const p = await preview(handlers, action)
  await confirm(handlers, action, p.previewId)
  const result = await confirm(handlers, action, p.previewId)
  assert.equal(result.data.status, 'unknown')
  assert.equal(result.data.issueKey, undefined)
  assert.equal(world.calls.create, 1)
})

test('successful creation does not disclose a link until issue read permission and fields are verified', async () => {
  const world = jiraWorld({getIssue: async () => { throw new JiraError('forbidden') }})
  const {handlers, inv} = await opened({jira: world.adapter})
  const action = evidence(inv)
  const p = await preview(handlers, action)
  const result = await confirm(handlers, action, p.previewId)
  assert.equal(result.data.status, 'unknown')
  assert.equal(result.data.issueKey, undefined)
  assert.equal(result.data.url, undefined)
  assert.equal(world.calls.create, 1)
})

test('reconciliation rejects a different issue id returned under a cached key', async () => {
  let substitute = false
  const world = jiraWorld({getIssue: async (_key, issue) => substitute ? {...issue, id: '99999'} : issue})
  const {handlers, inv} = await opened({jira: world.adapter})
  const action = evidence(inv)
  const p = await preview(handlers, action)
  assert.equal((await confirm(handlers, action, p.previewId)).data.status, 'created')
  substitute = true
  const result = await confirm(handlers, action, p.previewId)
  assert.equal(result.data.status, 'unknown')
  assert.equal(result.data.issueKey, undefined)
  assert.equal(world.calls.create, 1)
})

test('a preview that expires during reservation is not authorized to POST', async () => {
  let clock = Date.parse('2026-12-18T00:00:00.000Z')
  const world = jiraWorld()
  const {deps, handlers, inv} = await opened({jira: world.adapter, now: () => new Date(clock).toISOString()})
  const action = evidence(inv)
  const p = await preview(handlers, action)
  const set = deps.kv.set.bind(deps.kv)
  deps.kv.set = async (key, value, options) => {
    await set(key, value, options)
    if (key.startsWith('action:')) clock += 5 * 60_000 + 1
  }
  const reply = await confirm(handlers, action, p.previewId)
  assert.equal(reply.data.status, 'unknown')
  assert.equal(world.calls.create, 0)
})

test('an orphaned action result is not permission to create a second issue', async () => {
  const world = jiraWorld()
  const {deps, handlers, inv} = await opened({jira: world.adapter})
  const action = evidence(inv)
  const p = await preview(handlers, action)
  assert.equal((await confirm(handlers, action, p.previewId)).data.status, 'created')
  const identity = storedPreview(deps, p.previewId).actionIdentity
  deps.kv.map.delete(actionKey(identity))
  const result = await confirm(handlers, action, p.previewId)
  assert.equal(result.code, 'INTERNAL')
  assert.equal(world.calls.create, 1)
})
