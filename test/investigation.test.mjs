import test from 'node:test'
import assert from 'node:assert/strict'
import {NeedsAuthenticationError} from '@forge/api'
import {createResolvers} from '../src/platform/resolvers.ts'
import {ConfluenceError} from '../src/platform/confluence.ts'
import {JiraError} from '../src/platform/jira.ts'
import {digestOf, investigationId, MAX_REVISIONS, revisionKey} from '../src/platform/store.ts'
import {confluenceAdapter, context, jiraAdapter, resolverDeps} from './fakes.mjs'

const mapping = {
  projectKey: 'RIQ',
  issueTypeId: '10000',
  defectKey: 'RIQ-1',
  pageRefs: {sop: '123'},
  datasetVersion: 'v1',
}
const lot4471 = {supplierId: 'S1', partId: 'BC-BOLT', lotId: '4471', datasetVersion: 'v1'}
const lot4472 = {supplierId: 'S1', partId: 'BC-BOLT', lotId: '4472', datasetVersion: 'v1'}
const call = (handlers, name, payload, ctx = context()) => handlers[name]({payload, context: ctx})

async function setup(overrides = {}, configured = mapping) {
  const deps = resolverDeps(overrides)
  const handlers = createResolvers(deps)
  const reply = await call(handlers, 'setupDemo', configured)
  assert.equal(reply.ok, true, JSON.stringify(reply))
  return {deps, handlers}
}

const fullMapping = {
  ...mapping,
  pageRefs: {sop: '123', deviation: '789', change: '456'},
}

function storedRevision(deps, lot = lot4471, revision = 1) {
  return deps.kv.map.get(revisionKey(investigationId(lot), revision))
}

function counts(reply) {
  return reply.data.counts
}

test('investigate lot 4471 returns the baseline revision and ranking', async () => {
  const {handlers} = await setup()
  const reply = await call(handlers, 'investigate', lot4471)
  assert.equal(reply.ok, true, JSON.stringify(reply))
  assert.deepEqual(counts(reply), {
    C: {shipped: 520, warehouse: 320, unknown: 0},
    U: {shipped: 60, warehouse: 100, unknown: 0},
    X: {shipped: 900, warehouse: 500, unknown: 0},
  })
  assert.equal(reply.data.revision, 1)
  assert.equal(reply.data.parent, null)
  assert.equal(reply.data.reviewerId, null)
  assert.equal(reply.data.investigationId, investigationId(lot4471))
  assert.equal(reply.data.sourceVersions['PR-103'], '1')
  const gap = reply.data.gaps.find((item) => item.gapId === 'EC-001')
  assert.equal(gap.impact, 160)
  assert.equal(gap.shipped, 60)
  assert.ok(reply.warnings.some((warning) => /synthetic/i.test(warning)))
  const total = Object.values(reply.data.counts).reduce(
    (sum, state) => sum + state.shipped + state.warehouse + state.unknown,
    0
  )
  assert.equal(total, 2400)
})

test('investigate lot 4472 is the independent control', async () => {
  const {handlers} = await setup()
  const reply = await call(handlers, 'investigate', lot4472)
  assert.equal(reply.ok, true, JSON.stringify(reply))
  assert.deepEqual(counts(reply), {
    C: {shipped: 900, warehouse: 500, unknown: 0},
    U: {shipped: 60, warehouse: 100, unknown: 0},
    X: {shipped: 520, warehouse: 320, unknown: 0},
  })
  assert.notEqual(reply.data.investigationId, investigationId(lot4471))
})

test('reopening an investigation returns the saved head without new writes', async () => {
  const {handlers, deps} = await setup()
  const first = await call(handlers, 'investigate', lot4471)
  const writes = deps.kv.writes.length
  const second = await call(handlers, 'investigate', {...lot4471, lotId: ' 4471 '})
  assert.equal(second.ok, true)
  assert.equal(second.data.revision, 1)
  assert.equal(second.data.investigationId, first.data.investigationId)
  assert.deepEqual(second.data.counts, first.data.counts)
  assert.equal(deps.kv.writes.length, writes)
})

test('concurrent baseline requests create exactly one investigation revision', async () => {
  const {handlers, deps} = await setup()
  const [left, right] = await Promise.all([
    call(handlers, 'investigate', lot4471),
    call(handlers, 'investigate', lot4471),
  ])
  assert.equal(left.ok, true, JSON.stringify(left))
  assert.equal(right.ok, true, JSON.stringify(right))
  assert.equal(left.data.investigationId, right.data.investigationId)
  assert.equal(left.data.revision, 1)
  assert.equal(right.data.revision, 1)
  const keys = [...deps.kv.map.keys()].filter((key) => key.startsWith(`rev:${investigationId(lot4471)}:`))
  assert.deepEqual(keys, [revisionKey(investigationId(lot4471), 1)])
})

test('investigate preserves exact lot matching and leading zeros', async () => {
  const {handlers} = await setup()
  for (const lotId of ['9999', '04471']) {
    const reply = await call(handlers, 'investigate', {...lot4471, lotId})
    assert.equal(reply.ok, false)
    assert.equal(reply.code, 'UNKNOWN_LOT', lotId)
  }
})

test('investigate rejects invalid payloads and anonymous callers', async () => {
  const {handlers} = await setup()
  const invalid = await call(handlers, 'investigate', {...lot4471, reviewerId: 'attacker'})
  assert.equal(invalid.code, 'INVALID_INPUT')
  const anonymous = await call(handlers, 'investigate', lot4471, context({accountId: undefined}))
  assert.equal(anonymous.code, 'FORBIDDEN')
})

test('investigate requires completed setup', async () => {
  const handlers = createResolvers(resolverDeps())
  const reply = await call(handlers, 'investigate', lot4471)
  assert.equal(reply.ok, false)
  assert.equal(reply.code, 'NOT_READY')
})

test('every operation checks access to the configured Jira project', async () => {
  const {deps} = await setup()
  const denied = createResolvers(
    resolverDeps({
      kv: deps.kv,
      jira: jiraAdapter({getProject: async () => Promise.reject(new JiraError('forbidden'))}),
    })
  )
  const reply = await call(denied, 'investigate', lot4471)
  assert.equal(reply.code, 'FORBIDDEN')
  assert.equal([...deps.kv.map.keys()].filter((key) => key.startsWith('rev:')).length, 0)
})

test('Forge consent exceptions propagate from investigate', async () => {
  const {deps} = await setup()
  const consent = new NeedsAuthenticationError('consent required', 'jira')
  const handlers = createResolvers(
    resolverDeps({kv: deps.kv, jira: jiraAdapter({getProject: async () => Promise.reject(consent)})})
  )
  await assert.rejects(() => call(handlers, 'investigate', lot4471), (error) => error === consent)
})

test('a revision from another installation is not readable', async () => {
  const {deps, handlers} = await setup()
  await call(handlers, 'investigate', lot4471)
  const foreign = createResolvers(resolverDeps({kv: deps.kv, installationId: () => 'install-2'}))
  const reply = await call(foreign, 'investigate', lot4471)
  assert.equal(reply.ok, false)
  assert.equal(reply.code, 'INTERNAL')
})

test('a stored revision stays under the internal record budget', async () => {
  const {handlers, deps} = await setup()
  await call(handlers, 'investigate', lot4471)
  const record = deps.kv.map.get(revisionKey(investigationId(lot4471), 1))
  assert.ok(Buffer.byteLength(JSON.stringify(record)) < 128 * 1024)
  assert.deepEqual(record.snapshot.lot, lot4471)
})

test('explain B-202 returns traceability, permitted live evidence and candidates', async () => {
  const {handlers} = await setup({}, fullMapping)
  const investigated = await call(handlers, 'investigate', lot4471)
  const ref = {investigationId: investigated.data.investigationId, revision: 1}
  const reply = await call(handlers, 'explain', {ref, batchId: 'B-202'})
  assert.equal(reply.ok, true, JSON.stringify(reply))
  assert.ok(
    reply.data.edges.some((edge) => edge.from.startsWith('lot:') && edge.to.includes('U0841') && edge.sourceId === 'PR-103')
  )
  const ids = new Set(reply.data.sources.map((source) => source.id))
  for (const id of ['PR-103', 'DEF-01', 'SOP-01', 'DEV-042', 'CO-017']) assert.ok(ids.has(id), id)
  assert.ok(!ids.has('NEG-01'))
  assert.ok(reply.data.sources.every((source) => source.partId === 'BC-BOLT'))
  assert.ok(reply.data.sources.filter((source) => source.kind !== 'physical').every((source) => source.mode === 'live'))
  assert.deepEqual(reply.data.candidates.map((candidate) => candidate.id), ['REC-103-A', 'REC-103-B'])
  assert.ok(reply.data.reasons.includes('TARGET_PROVISIONAL'))
})

test('explain rejects an unknown investigation or revision', async () => {
  const {handlers} = await setup()
  const investigated = await call(handlers, 'investigate', lot4471)
  const ref = {investigationId: investigated.data.investigationId, revision: 1}
  for (const bad of [
    {ref: {...ref, revision: 2}, batchId: 'B-202'},
    {ref: {...ref, investigationId: investigationId(lot4472)}, batchId: 'B-202'},
    {ref, batchId: 'B-999'},
  ]) {
    const reply = await call(handlers, 'explain', bad)
    assert.equal(reply.ok, false, JSON.stringify(bad))
    assert.equal(reply.code, 'INVALID_INPUT')
  }
})

test('explain rechecks Jira project access before returning saved information', async () => {
  const {handlers, deps} = await setup()
  const investigated = await call(handlers, 'investigate', lot4471)
  const denied = createResolvers(
    resolverDeps({kv: deps.kv, jira: jiraAdapter({getProject: async () => Promise.reject(new JiraError('forbidden'))})})
  )
  const reply = await call(denied, 'explain', {
    ref: {investigationId: investigated.data.investigationId, revision: 1},
    batchId: 'B-202',
  })
  assert.equal(reply.code, 'FORBIDDEN')
})

test('explain never discloses a restricted Confluence document', async () => {
  const {handlers, deps} = await setup({}, fullMapping)
  await call(handlers, 'investigate', lot4471)
  const restricted = createResolvers(
    resolverDeps({
      kv: deps.kv,
      confluence: {
        getPageMeta: async () => assert.fail('metadata must not be read'),
        getPage: async (id) => {
          if (id === '456') throw new ConfluenceError('forbidden')
          const page = await confluenceAdapter().getPage(id)
          return page
        },
      },
    })
  )
  const reply = await call(restricted, 'explain', {
    ref: {investigationId: investigationId(lot4471), revision: 1},
    batchId: 'B-202',
  })
  assert.equal(reply.ok, true, JSON.stringify(reply))
  const text = JSON.stringify(reply)
  assert.doesNotMatch(text, /CO-017|Alternate change order|456/)
  assert.ok(reply.warnings.some((warning) => /Confluence/.test(warning)))
})

test('explain reports contextual version drift without rewriting the revision', async () => {
  const {handlers, deps} = await setup({}, fullMapping)
  await call(handlers, 'investigate', lot4471)
  const base = confluenceAdapter()
  const drifted = createResolvers(
    resolverDeps({
      kv: deps.kv,
      confluence: confluenceAdapter({
        getPage: async (id) => {
          const page = await base.getPage(id)
          return id === '789' ? {...page, version: 5} : page
        },
      }),
    })
  )
  const reply = await call(drifted, 'explain', {
    ref: {investigationId: investigationId(lot4471), revision: 1},
    batchId: 'B-202',
  })
  assert.equal(reply.ok, true, JSON.stringify(reply))
  assert.equal(reply.data.sources.find((source) => source.id === 'DEV-042').version, '5')
  assert.ok(
    reply.warnings.some((warning) => /DEV-042.*version 5.*recorded version 1/i.test(warning)),
    reply.warnings.join(' | ')
  )
  assert.equal(storedRevision(deps).snapshot.sourceVersions['DEV-042'], '1')
})

test('explain keeps the historical record when a contextual page becomes inaccessible', async () => {
  const {handlers, deps} = await setup({}, fullMapping)
  await call(handlers, 'investigate', lot4471)
  const before = JSON.stringify(storedRevision(deps))
  const restricted = createResolvers(
    resolverDeps({
      kv: deps.kv,
      confluence: confluenceAdapter({getPage: async () => Promise.reject(new ConfluenceError('forbidden'))}),
    })
  )
  const reply = await call(restricted, 'explain', {
    ref: {investigationId: investigationId(lot4471), revision: 1},
    batchId: 'B-202',
  })
  assert.equal(reply.ok, true, JSON.stringify(reply))
  assert.ok(reply.warnings.some((warning) => /recorded.*could not be re-read|Confluence/i.test(warning)))
  const ids = new Set(reply.data.sources.map((source) => source.id))
  assert.ok(!ids.has('DEV-042'))
  assert.ok(!ids.has('CO-017'))
  assert.equal(JSON.stringify(storedRevision(deps)), before)
})

test('simulate REC-103-A and REC-103-B return exact previews without writes', async () => {
  const {handlers, deps} = await setup()
  const investigated = await call(handlers, 'investigate', lot4471)
  const ref = {investigationId: investigated.data.investigationId, revision: 1}
  const before = JSON.stringify(storedRevision(deps))
  const writes = deps.kv.writes.length

  const a = await call(handlers, 'simulate', {ref, gapId: 'EC-001', outcomeId: 'REC-103-A'})
  assert.equal(a.ok, true, JSON.stringify(a))
  assert.equal(a.data.simulation, true)
  assert.deepEqual(a.data.after, {
    C: {shipped: 580, warehouse: 420, unknown: 0},
    U: {shipped: 0, warehouse: 0, unknown: 0},
    X: {shipped: 900, warehouse: 500, unknown: 0},
  })
  assert.equal(a.data.changedIds.length, 160)
  assert.deepEqual([a.data.changedIds[0], a.data.changedIds.at(-1)], ['U0841', 'U1000'])

  const b = await call(handlers, 'simulate', {ref, gapId: 'EC-001', outcomeId: 'REC-103-B'})
  assert.equal(b.ok, true, JSON.stringify(b))
  assert.deepEqual(b.data.after, {
    C: {shipped: 520, warehouse: 320, unknown: 0},
    U: {shipped: 0, warehouse: 0, unknown: 0},
    X: {shipped: 960, warehouse: 600, unknown: 0},
  })
  assert.equal(b.data.changedIds.length, 160)
  assert.equal(deps.kv.writes.length, writes)
  assert.equal(JSON.stringify(storedRevision(deps)), before)
})

test('simulate rejects forged candidates, unrelated gaps and mismatched references', async () => {
  const {handlers} = await setup()
  const investigated = await call(handlers, 'investigate', lot4471)
  const ref = {investigationId: investigated.data.investigationId, revision: 1}
  for (const bad of [
    {ref, gapId: 'EC-001', outcomeId: 'PR-103'},
    {ref, gapId: 'EC-999', outcomeId: 'REC-103-A'},
    {ref: {...ref, revision: 2}, gapId: 'EC-001', outcomeId: 'REC-103-A'},
    {ref: {...ref, investigationId: investigationId(lot4472)}, gapId: 'EC-001', outcomeId: 'REC-103-A'},
    {ref, gapId: 'EC-001', outcomeId: 'REC-103-A', activeRecordIds: ['REC-103-A']},
  ]) {
    const reply = await call(handlers, 'simulate', bad)
    assert.equal(reply.ok, false, JSON.stringify(bad))
    assert.equal(reply.code, 'INVALID_INPUT', JSON.stringify(bad))
  }
})

test('simulate performs no Jira or Confluence reads', async () => {
  let productReads = 0
  const baseJira = jiraAdapter()
  const baseConfluence = confluenceAdapter()
  const {handlers} = await setup(
    {
      jira: jiraAdapter({
        getIssue: async (key) => {
          productReads++
          return baseJira.getIssue(key)
        },
      }),
      confluence: confluenceAdapter({
        getPage: async (id) => {
          productReads++
          return baseConfluence.getPage(id)
        },
      }),
    },
    {...mapping, pageRefs: {sop: '123'}}
  )
  const investigated = await call(handlers, 'investigate', lot4471)
  productReads = 0
  const reply = await call(handlers, 'simulate', {
    ref: {investigationId: investigated.data.investigationId, revision: 1},
    gapId: 'EC-001',
    outcomeId: 'REC-103-B',
  })
  assert.equal(reply.ok, true, JSON.stringify(reply))
  assert.equal(productReads, 0)
})

test('an authorized reviewer commits REC-103-B as revision 2 and preserves revision 1', async () => {
  const {handlers, deps} = await setup()
  const investigated = await call(handlers, 'investigate', lot4471)
  const investigationIdValue = investigated.data.investigationId
  const before = JSON.stringify(storedRevision(deps))
  const reply = await call(handlers, 'commitEvidence', {
    investigationId: investigationIdValue,
    expectedRevision: 1,
    recordId: 'REC-103-B',
    reason: 'Verified consumption record',
    confirmed: true,
  })
  assert.equal(reply.ok, true, JSON.stringify(reply))
  assert.equal(reply.data.snapshot.revision, 2)
  assert.equal(reply.data.snapshot.parent, 1)
  assert.equal(reply.data.snapshot.reviewerId, 'reviewer')
  assert.equal(reply.data.snapshot.reason, 'Verified consumption record')
  assert.deepEqual(reply.data.snapshot.counts, {
    C: {shipped: 520, warehouse: 320, unknown: 0},
    U: {shipped: 0, warehouse: 0, unknown: 0},
    X: {shipped: 960, warehouse: 600, unknown: 0},
  })
  assert.equal(reply.data.diff.changedIds.length, 160)
  assert.deepEqual([reply.data.diff.changedIds[0], reply.data.diff.changedIds.at(-1)], ['U0841', 'U1000'])
  assert.equal(JSON.stringify(storedRevision(deps)), before)
  const second = storedRevision(deps, lot4471, 2)
  assert.equal(second.snapshot.reviewerId, 'user-1')
})

test('commitEvidence requires the reviewer allowlist and writes nothing otherwise', async () => {
  const {handlers, deps} = await setup()
  const investigated = await call(handlers, 'investigate', lot4471)
  const denied = createResolvers(resolverDeps({kv: deps.kv, reviewers: []}))
  const reply = await call(denied, 'commitEvidence', {
    investigationId: investigated.data.investigationId,
    expectedRevision: 1,
    recordId: 'REC-103-B',
    reason: 'Verified consumption record',
    confirmed: true,
  })
  assert.equal(reply.code, 'FORBIDDEN')
  assert.equal([...deps.kv.map.keys()].filter((key) => key.startsWith('rev:')).length, 1)
})

test('commitEvidence never accepts reviewer identity or timestamps from the caller', async () => {
  const {handlers} = await setup()
  const investigated = await call(handlers, 'investigate', lot4471)
  for (const extra of [{reviewerId: 'attacker'}, {at: '2020-01-01T00:00:00.000Z'}, {counts: {}}]) {
    const reply = await call(handlers, 'commitEvidence', {
      investigationId: investigated.data.investigationId,
      expectedRevision: 1,
      recordId: 'REC-103-B',
      reason: 'Verified consumption record',
      confirmed: true,
      ...extra,
    })
    assert.equal(reply.code, 'INVALID_INPUT', JSON.stringify(extra))
  }
})

test('commitEvidence rejects stale, duplicate and cross-investigation requests', async () => {
  const {handlers} = await setup()
  const investigated = await call(handlers, 'investigate', lot4471)
  const base = {
    investigationId: investigated.data.investigationId,
    expectedRevision: 1,
    recordId: 'REC-103-B',
    reason: 'Verified consumption record',
    confirmed: true,
  }
  const stale = await call(handlers, 'commitEvidence', {...base, expectedRevision: 2})
  assert.equal(stale.code, 'STALE_REVISION')

  const committed = await call(handlers, 'commitEvidence', base)
  assert.equal(committed.ok, true, JSON.stringify(committed))
  const duplicate = await call(handlers, 'commitEvidence', base)
  assert.equal(duplicate.code, 'STALE_REVISION')
  const replayed = await call(handlers, 'commitEvidence', {...base, expectedRevision: 2})
  assert.equal(replayed.code, 'INVALID_INPUT')

  const other = await call(handlers, 'investigate', lot4472)
  assert.equal(other.data.revision, 1)
  // Revision 2 belongs to the 4471 investigation, not to 4472: expectedRevision
  // is resolved against the named investigation's own saved head.
  const crossed = await call(handlers, 'commitEvidence', {
    ...base,
    investigationId: other.data.investigationId,
    expectedRevision: 2,
  })
  assert.equal(crossed.code, 'STALE_REVISION')
})

test('competing commits from the same revision cannot both succeed', async () => {
  const {handlers, deps} = await setup()
  const investigated = await call(handlers, 'investigate', lot4471)
  const base = {
    investigationId: investigated.data.investigationId,
    expectedRevision: 1,
    reason: 'Verified consumption record',
    confirmed: true,
  }
  const results = await Promise.all([
    call(handlers, 'commitEvidence', {...base, recordId: 'REC-103-A'}),
    call(handlers, 'commitEvidence', {...base, recordId: 'REC-103-B'}),
  ])
  assert.equal(results.filter((reply) => reply.ok).length, 1, JSON.stringify(results))
  assert.equal(results.filter((reply) => reply.code === 'STALE_REVISION').length, 1)
  const keys = [...deps.kv.map.keys()].filter((key) => key.startsWith(`rev:${investigated.data.investigationId}:`))
  assert.equal(keys.length, 2)
})

test('a lost commit response is reconciled without creating a third revision', async () => {
  const {handlers, deps} = await setup()
  const investigated = await call(handlers, 'investigate', lot4471)
  const inv = investigated.data.investigationId
  deps.kv.lostResponseKeys = [revisionKey(inv, 2)]
  const payload = {
    investigationId: inv,
    expectedRevision: 1,
    recordId: 'REC-103-B',
    reason: 'Verified consumption record',
    confirmed: true,
  }
  const first = await call(handlers, 'commitEvidence', payload)
  assert.equal(first.ok, true, JSON.stringify(first))
  assert.equal(first.data.snapshot.revision, 2)
  const retry = await call(handlers, 'commitEvidence', payload)
  assert.equal(retry.code, 'STALE_REVISION')
  assert.equal([...deps.kv.map.keys()].filter((key) => key.startsWith(`rev:${inv}:`)).length, 2)
})

test('commitEvidence rechecks documentary visibility before saving version metadata', async () => {
  let productReads = 0
  const baseJira = jiraAdapter()
  const baseConfluence = confluenceAdapter()
  const {handlers} = await setup(
    {
      jira: jiraAdapter({
        getIssue: async (key) => {
          productReads++
          return baseJira.getIssue(key)
        },
      }),
      confluence: confluenceAdapter({
        getPage: async (id) => {
          productReads++
          return baseConfluence.getPage(id)
        },
      }),
    },
    {...mapping, pageRefs: {sop: '123'}}
  )
  const investigated = await call(handlers, 'investigate', lot4471)
  productReads = 0
  const reply = await call(handlers, 'commitEvidence', {
    investigationId: investigated.data.investigationId,
    expectedRevision: 1,
    recordId: 'REC-103-B',
    reason: 'Verified consumption record',
    confirmed: true,
  })
  assert.equal(reply.ok, true, JSON.stringify(reply))
  assert.equal(productReads, 2)
})

test('changing only DEV-042 approval does not alter exposure', async () => {
  const base = confluenceAdapter()
  const changedApproval = confluenceAdapter({
    getPage: async (id) => {
      const page = await base.getPage(id)
      return id === '789'
        ? {
            ...page,
            text: page.text
              .replace('Approver ID: QA-01', 'Approver ID: QA-99')
              .replace('Approved at: 2026-12-15T10:00:00Z', 'Approved at: 2026-12-16T23:00:00Z'),
          }
        : page
    },
  })
  const normal = await setup({}, {...mapping, pageRefs: {deviation: '789'}})
  const changed = await setup(
    {confluence: changedApproval},
    {...mapping, pageRefs: {deviation: '789'}}
  )
  const left = await call(normal.handlers, 'investigate', lot4471)
  const right = await call(changed.handlers, 'investigate', lot4471)
  assert.equal(left.ok, true, JSON.stringify(left))
  assert.equal(right.ok, true, JSON.stringify(right))
  assert.deepEqual(right.data.counts, left.data.counts)
  assert.deepEqual(right.data.gaps, left.data.gaps)
})

async function twoRevisions() {
  const {handlers, deps} = await setup()
  const investigated = await call(handlers, 'investigate', lot4471)
  const committed = await call(handlers, 'commitEvidence', {
    investigationId: investigated.data.investigationId,
    expectedRevision: 1,
    recordId: 'REC-103-B',
    reason: 'Verified consumption record',
    confirmed: true,
  })
  assert.equal(committed.ok, true, JSON.stringify(committed))
  return {handlers, deps, inv: investigated.data.investigationId}
}

test('history returns immutable revisions newest first with recorded ranking', async () => {
  const {handlers, inv} = await twoRevisions()
  const reply = await call(handlers, 'history', {investigationId: inv})
  assert.equal(reply.ok, true, JSON.stringify(reply))
  assert.deepEqual(reply.data.revisions.map((revision) => revision.revision), [2, 1])
  const [second, first] = reply.data.revisions
  assert.deepEqual(first.counts, {
    C: {shipped: 520, warehouse: 320, unknown: 0},
    U: {shipped: 60, warehouse: 100, unknown: 0},
    X: {shipped: 900, warehouse: 500, unknown: 0},
  })
  assert.equal(first.gaps.find((gap) => gap.gapId === 'EC-001').impact, 160)
  assert.equal(first.gaps.find((gap) => gap.gapId === 'EC-001').shipped, 60)
  assert.deepEqual(second.counts, {
    C: {shipped: 520, warehouse: 320, unknown: 0},
    U: {shipped: 0, warehouse: 0, unknown: 0},
    X: {shipped: 960, warehouse: 600, unknown: 0},
  })
  assert.equal(second.reviewerId, 'reviewer')
  assert.equal(second.reason, 'Verified consumption record')
  assert.equal(second.sourceVersions['DEV-042'], undefined) // unconfigured, not observed
})

test('history selects an exact revision and rejects unknown ones', async () => {
  const {handlers, inv} = await twoRevisions()
  const exact = await call(handlers, 'history', {investigationId: inv, revision: 1})
  assert.equal(exact.ok, true, JSON.stringify(exact))
  assert.deepEqual(exact.data.revisions.map((revision) => revision.revision), [1])
  const missing = await call(handlers, 'history', {investigationId: inv, revision: 9})
  assert.equal(missing.code, 'INVALID_INPUT')
  const unknown = await call(handlers, 'history', {investigationId: investigationId(lot4472)})
  assert.equal(unknown.code, 'INVALID_INPUT')
})

test('history rechecks Jira access and installation identity', async () => {
  const {handlers, deps, inv} = await twoRevisions()
  const denied = createResolvers(
    resolverDeps({kv: deps.kv, jira: jiraAdapter({getProject: async () => Promise.reject(new JiraError('forbidden'))})})
  )
  assert.equal((await call(denied, 'history', {investigationId: inv})).code, 'FORBIDDEN')
  const foreign = createResolvers(resolverDeps({kv: deps.kv, installationId: () => 'install-2'}))
  assert.equal((await call(foreign, 'history', {investigationId: inv})).code, 'INTERNAL')
})

test('history fails closed on a corrupt revision or ranking', async () => {
  const {handlers, deps, inv} = await twoRevisions()
  const key = revisionKey(inv, 1)
  const original = deps.kv.map.get(key)

  deps.kv.map.set(key, {...original, snapshot: {...original.snapshot, reason: 'tampered'}})
  const corrupt = await call(handlers, 'history', {investigationId: inv})
  assert.equal(corrupt.code, 'INTERNAL')
  assert.doesNotMatch(JSON.stringify(corrupt), /tampered|at TestContext|revisionKey/)

  const ranking = [{...original.ranking[0], impact: 999}]
  deps.kv.map.set(key, {
    ...original,
    ranking,
    integrity: digestOf({
      installationId: original.installationId,
      datasetDigest: original.datasetDigest,
      investigationId: original.investigationId,
      revision: original.revision,
      ranking,
      snapshot: original.snapshot,
    }),
  })
  const forged = await call(handlers, 'history', {investigationId: inv})
  assert.equal(forged.code, 'INTERNAL')
})

test('history never exposes stored internal fields', async () => {
  const {handlers, inv} = await twoRevisions()
  const reply = await call(handlers, 'history', {investigationId: inv})
  const allowed = [
    'at', 'batches', 'counts', 'gaps', 'investigationId', 'lot', 'parent', 'reason',
    'reviewerId', 'revision', 'ruleVersion', 'sourceVersions',
  ].sort()
  for (const revision of reply.data.revisions) {
    assert.deepEqual(Object.keys(revision).sort(), allowed)
  }
  assert.doesNotMatch(JSON.stringify(reply), /"overlay"|"activeRecordIds"|"supersededRecordIds"|"integrity"|"datasetDigest"/)
})

test('Forge consent exceptions propagate from explain', async () => {
  const {handlers, deps} = await setup()
  const investigated = await call(handlers, 'investigate', lot4471)
  const consent = new NeedsAuthenticationError('consent required', 'confluence')
  const consenting = createResolvers(
    resolverDeps({kv: deps.kv, confluence: confluenceAdapter({getPage: async () => Promise.reject(consent)})})
  )
  await assert.rejects(
    () =>
      call(consenting, 'explain', {
        ref: {investigationId: investigated.data.investigationId, revision: 1},
        batchId: 'B-202',
      }),
    (error) => error === consent
  )
})

test('acceptance scenarios match the frozen contract', async () => {
  const totals = (values) =>
    Object.fromEntries(
      ['C', 'U', 'X'].map((state) => [state, values[state].shipped + values[state].warehouse + values[state].unknown])
    )
  const precautionary = (value) => value.C + value.U
  const {handlers} = await setup()

  const baseline = await call(handlers, 'investigate', lot4471)
  assert.equal(baseline.ok, true, JSON.stringify(baseline))
  assert.deepEqual(totals(baseline.data.counts), {C: 840, U: 160, X: 1400})
  assert.equal(baseline.data.counts.C.shipped, 520)
  assert.equal(baseline.data.counts.C.warehouse, 320)
  assert.equal(baseline.data.counts.U.shipped, 60)
  assert.equal(baseline.data.counts.U.warehouse, 100)
  const gap = baseline.data.gaps.find((item) => item.gapId === 'EC-001')
  assert.equal(gap.impact, 160)
  assert.equal(gap.shipped, 60)
  assert.equal(precautionary(totals(baseline.data.counts)), 1000)

  const control = await call(handlers, 'investigate', lot4472)
  assert.deepEqual(totals(control.data.counts), {C: 1400, U: 160, X: 840})

  const ref = {investigationId: baseline.data.investigationId, revision: 1}
  const simulationA = await call(handlers, 'simulate', {ref, gapId: 'EC-001', outcomeId: 'REC-103-A'})
  assert.equal(simulationA.ok, true, JSON.stringify(simulationA))
  assert.deepEqual(totals(simulationA.data.after), {C: 1000, U: 0, X: 1400})
  const simulationB = await call(handlers, 'simulate', {ref, gapId: 'EC-001', outcomeId: 'REC-103-B'})
  assert.equal(simulationB.ok, true, JSON.stringify(simulationB))
  assert.deepEqual(totals(simulationB.data.after), {C: 840, U: 0, X: 1560})
  assert.equal(precautionary(totals(simulationB.data.after)), 840)
})

test('a baseline records the contextual version actually observed live', async () => {
  const base = confluenceAdapter()
  const {handlers, deps} = await setup(
    {
      confluence: confluenceAdapter({
        getPage: async (id) => {
          const page = await base.getPage(id)
          return id === '789' ? {...page, version: 7} : page
        },
      }),
    },
    {...mapping, pageRefs: {deviation: '789'}}
  )
  const investigated = await call(handlers, 'investigate', lot4471)
  assert.equal(investigated.ok, true, JSON.stringify(investigated))
  assert.equal(storedRevision(deps).snapshot.sourceVersions['DEV-042'], '7')
  assert.equal(storedRevision(deps).snapshot.sourceVersions['PR-103'], '1')
  const explained = await call(handlers, 'explain', {
    ref: {investigationId: investigated.data.investigationId, revision: 1},
    batchId: 'B-202',
  })
  assert.equal(explained.ok, true, JSON.stringify(explained))
  assert.ok(!explained.warnings.some((warning) => /DEV-042/.test(warning)))
})

test('investigate refuses a saved head whose summaries no longer match the dataset', async () => {
  const {handlers, deps} = await setup()
  await call(handlers, 'investigate', lot4471)
  const key = revisionKey(investigationId(lot4471), 1)
  const original = deps.kv.map.get(key)
  const snapshot = {
    ...original.snapshot,
    gaps: original.snapshot.gaps.map((gap) => ({...gap, question: 'Forged question?'})),
  }
  deps.kv.map.set(key, {
    ...original,
    snapshot,
    integrity: digestOf({
      installationId: original.installationId,
      datasetDigest: original.datasetDigest,
      investigationId: original.investigationId,
      revision: original.revision,
      ranking: original.ranking,
      snapshot,
    }),
  })
  const reply = await call(handlers, 'investigate', lot4471)
  assert.equal(reply.code, 'INTERNAL')
  assert.doesNotMatch(JSON.stringify(reply), /Forged question/)
})

test('a commit at the revision limit reports the limit instead of corruption', async () => {
  const {handlers, deps} = await setup()
  const investigated = await call(handlers, 'investigate', lot4471)
  const inv = investigated.data.investigationId
  const real = deps.store('install-1')
  const [baseline] = await real.readRevisions(inv)
  const limitedStore = Object.create(real)
  limitedStore.readRevisions = async () =>
    Array.from({length: MAX_REVISIONS}, (_, index) => ({
      ...baseline,
      revision: index + 1,
      snapshot: {
        ...baseline.snapshot,
        revision: index + 1,
        parent: index === 0 ? null : index,
        reviewerId: index === 0 ? null : 'user-1',
      },
    }))
  const limited = createResolvers({...deps, store: () => limitedStore})
  const reply = await call(limited, 'commitEvidence', {
    investigationId: inv,
    expectedRevision: MAX_REVISIONS,
    recordId: 'REC-103-B',
    reason: 'Verified consumption record',
    confirmed: true,
  })
  assert.equal(reply.code, 'INTERNAL')
  assert.match(reply.recovery, /revision limit/)
})

test('revoked document permissions redact saved versions on reopen, history and commit', async () => {
  const base = confluenceAdapter()
  let denied = false
  let currentVersion = 731
  const {handlers, deps} = await setup({
    confluence: confluenceAdapter({getPage: async id => {
      if (id === '789' && denied) throw new ConfluenceError('forbidden')
      const page = await base.getPage(id)
      return id === '789' ? {...page, version: currentVersion} : page
    }}),
  }, fullMapping)
  const baseline = await call(handlers, 'investigate', lot4471)
  assert.equal(baseline.data.sourceVersions['DEV-042'], '731')
  const inv = baseline.data.investigationId
  const immutable = JSON.stringify(storedRevision(deps))
  denied = true
  const reopened = await call(handlers, 'investigate', lot4471)
  const history = await call(handlers, 'history', {investigationId: inv})
  const commit = await call(handlers, 'commitEvidence', {
    investigationId: inv, expectedRevision: 1, recordId: 'REC-103-B',
    reason: 'Verified synthetic record', confirmed: true,
  })
  for (const reply of [reopened, history, commit]) {
    assert.equal(reply.ok, true, JSON.stringify(reply))
    assert.doesNotMatch(JSON.stringify(reply), /DEV-042|731/)
  }
  assert.equal(storedRevision(deps, lot4471, 2).snapshot.sourceVersions['DEV-042'], undefined)
  assert.equal(JSON.stringify(storedRevision(deps)), immutable)
  denied = false
  currentVersion = 732
  const restored = await call(handlers, 'history', {investigationId: inv})
  assert.equal(restored.data.revisions[1].sourceVersions['DEV-042'], '731')
  assert.equal(restored.data.revisions[0].sourceVersions['DEV-042'], undefined)
  assert.ok(restored.warnings.some(x => /DEV-042.*732.*731/.test(x)))
})

test('each new revision records only currently observed contextual versions', async () => {
  const base = confluenceAdapter()
  let version = 17
  const {deps, handlers} = await setup({
    confluence: confluenceAdapter({getPage: async id => ({...await base.getPage(id), version})})
  }, fullMapping)
  const baseline = await call(handlers, 'investigate', lot4471)
  const inv = baseline.data.investigationId
  version = 18
  const result = await call(handlers, 'commitEvidence', {investigationId: inv, expectedRevision: 1, recordId: 'REC-103-B', reason:'Synthetic record', confirmed:true})
  assert.equal(result.ok, true, JSON.stringify(result))
  assert.equal(result.data.snapshot.sourceVersions['DEV-042'], '18')
  assert.equal(storedRevision(deps).snapshot.sourceVersions['DEV-042'], '17')
  assert.equal(storedRevision(deps, lot4471, 2).snapshot.sourceVersions['PR-103'], '1')
})

test('mismatched project ID cannot anchor live evidence despite the matching key', async () => {
  const base = jiraAdapter()
  let wrongProject = false
  const {handlers, deps} = await setup({
    jira: jiraAdapter({getIssue: async key => {
      const issue = await base.getIssue(key)
      return wrongProject ? {...issue, projectId: '99999'} : issue
    }}),
  }, fullMapping)
  wrongProject = true
  const investigated = await call(handlers, 'investigate', lot4471)
  assert.equal(investigated.ok, true, JSON.stringify(investigated))
  assert.deepEqual(investigated.data.counts.C, {shipped:520,warehouse:320,unknown:0})
  assert.ok(!Object.hasOwn(storedRevision(deps).snapshot.sourceVersions, 'DEF-01'))
  assert.ok(!Object.hasOwn(storedRevision(deps).snapshot.sourceVersions, 'DEV-042'))
  const explanation = await call(handlers, 'explain', {
    ref: {investigationId: investigated.data.investigationId, revision: 1}, batchId: 'B-202'
  })
  assert.equal(explanation.ok, true, JSON.stringify(explanation))
  assert.ok(explanation.data.sources.length > 0)
  assert.ok(explanation.data.sources.every(source => source.kind === 'physical' && source.mode === 'fixture'))
  assert.ok(explanation.warnings.some(warning => /authorized project/.test(warning)))
})

test('unconfigured documentary sources never masquerade as recorded live observations', async () => {
  const {handlers, deps} = await setup({}, {...mapping, pageRefs:{}})
  const investigated = await call(handlers, 'investigate', lot4471)
  assert.equal(investigated.ok, true, JSON.stringify(investigated))
  assert.ok(!Object.hasOwn(storedRevision(deps).snapshot.sourceVersions, 'DEV-042'))
  const explanation = await call(handlers, 'explain', {
    ref: {investigationId: investigated.data.investigationId, revision: 1}, batchId: 'B-202'
  })
  assert.equal(explanation.ok, true)
  assert.ok(explanation.data.sources.every(source => source.kind === 'physical' || source.mode === 'live'))
  assert.ok(explanation.warnings.some(warning => /No optional Confluence/.test(warning)))
})
