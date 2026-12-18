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

export function jiraAdapter(overrides = {}) {
  const base = {
    async getProject(key) {
      return {id: '10001', key, name: 'RecallIQ project'}
    },
    async getPermissions() {
      return {create: true}
    },
    async findIssueType(id) {
      return {id: String(id), name: 'Bug', subtask: false}
    },
    async getIssue(key) {
      return {id: '20001', key, summary: 'Synthetic defect', issueTypeId: '10000', projectKey: 'RIQ'}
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
        text: 'Text',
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
  installationId = () => 'install-1',
  now = () => '2026-12-18T00:00:00.000Z',
} = {}) {
  let counter = 0
  return {
    store: (id) => new PlatformStore(kv, id, now),
    jira,
    confluence,
    reviewers: new Set(reviewers),
    installationId,
    newRequestId: () => `req-${++counter}`,
    now,
  }
}
