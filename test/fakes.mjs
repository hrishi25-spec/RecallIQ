import {PlatformStore} from '../src/platform/store.ts'

export function context(overrides = {}) {
  return {
    accountId: 'user-1',
    accountType: 'licensed',
    cloudId: 'cloud-1',
    installation: {ari: {installationId: 'install-1'}, contexts: []},
    environmentId: 'env-1',
    environmentType: 'DEVELOPMENT',
    siteUrl: 'https://example.atlassian.net',
    ...overrides,
  }
}

export function memoryKv(initial = {}) {
  const map = new Map()
  for (const [key, value] of Object.entries(initial)) map.set(key, structuredClone(value))
  const kv = {
    map,
    writes: [],
    getFailures: 0,
    setFailures: 0,
    lostResponseKeys: [],
    setGate: null,
    async get(key) {
      await Promise.resolve()
      if (kv.getFailures > 0) {
        kv.getFailures--
        throw new Error('kv get failed')
      }
      return map.has(key) ? structuredClone(map.get(key)) : undefined
    },
    async set(key, value, options) {
      await Promise.resolve()
      if (kv.setGate && kv.setGate.key === key) await kv.setGate.wait()
      if (kv.setFailures > 0) {
        kv.setFailures--
        throw new Error('kv set failed')
      }
      if (options?.keyPolicy === 'FAIL_IF_EXISTS' && map.has(key)) throw new Error('KEY_ALREADY_EXISTS')
      kv.writes.push({key, options})
      map.set(key, structuredClone(value))
      if (kv.lostResponseKeys.includes(key)) {
        kv.lostResponseKeys = kv.lostResponseKeys.filter((item) => item !== key)
        throw new Error('lost response after write')
      }
    },
  }
  return kv
}

const defectText = [
  'Record ID: DEF-01',
  'Dataset version: v1',
  'Supplier ID: S1',
  'Part ID: BC-BOLT',
  'Lot ID: 4471',
  'Status: recorded',
  'Claim: Rejected brake-caliper bolts',
].join('\n')

const pageText = {
  123: [
    'Record ID: SOP-01',
    'Dataset version: v1',
    'Kind: sop',
    'Part ID: BC-BOLT',
    'Status: recorded',
    'Claim: Inspection procedure for brake-caliper bolts',
  ].join('\n'),
  456: [
    'Record ID: CO-017',
    'Dataset version: v1',
    'Kind: change',
    'Part ID: BC-BOLT',
    'Supplier ID: S1',
    'Lot ID: 4472',
    'Assembly ID: A-103',
    'Batch ID: B-202',
    'Status: approved',
    'Approver ID: ENG-02',
    'Approved at: 2026-12-16T10:00:00Z',
    'Effective from: 2026-12-17T00:00:00Z',
    'Effective until: 2026-12-17T23:59:59Z',
    'Claim: A-103 permits lot 4472. Installation unverified.',
  ].join('\n'),
  789: [
    'Record ID: DEV-042',
    'Dataset version: v1',
    'Kind: deviation',
    'Part ID: BC-BOLT',
    'Supplier ID: S1',
    'Lot ID: 4472',
    'Assembly ID: A-103',
    'Batch ID: B-202',
    'Status: approved',
    'Approver ID: QA-01',
    'Approved at: 2026-12-15T10:00:00Z',
    'Effective from: 2026-12-17T00:00:00Z',
    'Effective until: 2026-12-17T23:59:59Z',
    'Claim: A-103 permits lot 4472. Installation unverified.',
  ].join('\n'),
  999: [
    'Record ID: CO-018',
    'Dataset version: v1',
    'Kind: change',
    'Part ID: BC-BOLT',
    'Status: recorded',
    'Claim: Alternate change order.',
  ].join('\n'),
}

export function jiraAdapter(overrides = {}) {
  const base = {
    async getProject(key) {
      return {id: '10001', key, name: 'RecallIQ project'}
    },
    async getPermissions() {
      return {create: true}
    },
    async isJiraAdmin() {
      return false
    },
    async findIssueType(_projectKey, id) {
      return {id: String(id), name: 'Bug', subtask: false}
    },
    async getIssue(key) {
      return {
        id: '20001',
        key,
        summary: 'Synthetic defect',
        issueTypeId: '10000',
        projectId: '10001',
        projectKey: 'RIQ',
        description: defectText,
        descriptionComplete: true,
        updated: '2026-12-17T10:00:00.000+0000',
        version: '2026-12-17T10:00:00.000+0000',
        labels: ['recalliq', 'v1'],
      }
    },
    async createIssue(input) {
      return {id: '30001', key: 'RIQ-100', summary: input.summary}
    },
    async searchIssues() {
      return {issues: [], nextPageToken: null, isLast: true}
    },
  }
  return {...base, ...overrides}
}

export function confluenceAdapter(overrides = {}) {
  const base = {
    async getPageMeta(id) {
      return {id, title: 'Page', version: 1, updatedAt: null, path: null, spaceId: null}
    },
    async getPage(id) {
      return {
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
        text: pageText[id] ?? pageText[123],
        complete: true,
      }
    },
  }
  return {...base, ...overrides}
}

export function resolverDeps({
  kv = memoryKv(),
  jira = jiraAdapter(),
  confluence = confluenceAdapter(),
  reviewers = ['user-1'],
  allowJiraAdminReviewer = false,
  installationId = () => 'install-1',
  now = () => '2026-12-18T00:00:00.000Z',
} = {}) {
  let counter = 0
  return {
    kv,
    now,
    store: (id) => new PlatformStore(kv, id, now),
    jira,
    confluence,
    reviewers: new Set(reviewers),
    allowJiraAdminReviewer,
    installationId,
    newRequestId: () => `req-${++counter}`,
  }
}
