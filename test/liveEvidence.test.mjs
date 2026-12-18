import test from 'node:test'
import assert from 'node:assert/strict'
import {NeedsAuthenticationError} from '@forge/api'
import {adfToText, createJiraAdapter, JiraError} from '../src/platform/jira.ts'
import {ConfluenceError, createConfluenceAdapter, storageToText} from '../src/platform/confluence.ts'
import {DocumentError, parseStructuredDocument} from '../src/platform/documents.ts'
import {classifySource, createEvidenceService} from '../src/platform/evidence.ts'
import {StoreError} from '../src/platform/store.ts'
import {documentaryExpectations} from '../src/platform/demo.ts'
import {fixture} from '../src/engine/fixture.ts'

const response = (status, body = {}, headers = {}) => ({
  status,
  ok: status >= 200 && status < 300,
  headers,
  body,
})

// Realistic Atlassian Document Format as returned by Jira REST v3. It mixes
// block nodes, inline text, hard breaks, lists, a code block and unsupported
// media that must never be rendered.
const defectAdf = {
  type: 'doc',
  version: 1,
  content: [
    {type: 'heading', attrs: {level: 2}, content: [{type: 'text', text: 'RecallIQ defect'}]},
    {
      type: 'paragraph',
      content: [
        {type: 'text', text: 'Record ID: DEF-01'},
        {type: 'hardBreak'},
        {type: 'text', text: 'Dataset version: v1'},
      ],
    },
    {
      type: 'bulletList',
      content: [
        {
          type: 'listItem',
          content: [{type: 'paragraph', content: [{type: 'text', text: 'Part ID: BC-BOLT'}]}],
        },
        {
          type: 'listItem',
          content: [{type: 'paragraph', content: [{type: 'text', text: 'Lot ID: 4471'}]}],
        },
      ],
    },
    {type: 'codeBlock', content: [{type: 'text', text: 'Status: recorded'}]},
    {
      type: 'mediaSingle',
      content: [{type: 'media', attrs: {url: 'https://example.invalid/never-fetch'}}],
    },
    {
      type: 'paragraph',
      content: [{type: 'text', text: 'Claim: Rejected brake-caliper bolts'}],
    },
  ],
}

test('ADF extraction preserves paragraphs, hard breaks, lists and text', () => {
  assert.equal(
    adfToText(defectAdf).text,
    [
      'RecallIQ defect',
      'Record ID: DEF-01',
      'Dataset version: v1',
      '- Part ID: BC-BOLT',
      '- Lot ID: 4471',
      'Status: recorded',
      'Claim: Rejected brake-caliper bolts',
    ].join('\n')
  )
})

test('ADF extraction treats embedded markup as text and bounds output', () => {
  const hostile = {
    type: 'doc',
    content: [
      {
        type: 'paragraph',
        content: [{type: 'text', text: '<script>alert(1)</script>'}],
      },
    ],
  }
  assert.equal(adfToText(hostile).text, '<script>alert(1)</script>')
  assert.equal(adfToText(defectAdf, 10).text.length, 10)
})

test('ADF extraction survives deeply nested documents', () => {
  let node = {type: 'paragraph', content: [{type: 'text', text: 'deep'}]}
  for (let index = 0; index < 2000; index++) node = {type: 'blockquote', content: [node]}
  assert.match(adfToText({type: 'doc', content: [node]}).text, /deep/)
})

test('ADF extraction bounds very wide documents', () => {
  const wide = {
    type: 'doc',
    content: Array.from({length: 50000}, (_, index) => ({
      type: 'paragraph',
      content: [{type: 'text', text: `line-${index}\n`}],
    })),
  }
  const extracted = adfToText(wide, 200000)
  assert.ok(extracted.text.length <= 200000)
  assert.match(extracted.text, /line-0/)
  assert.doesNotMatch(extracted.text, /line-49999/)
  assert.equal(extracted.complete, false)
})

test('ADF extraction ignores unsupported node metadata', () => {
  const doc = {
    type: 'doc',
    content: [
      {type: 'mention', attrs: {text: 'Lot ID: 9999'}},
      {type: 'media', attrs: {alt: 'Part ID: EVIL'}},
      {type: 'paragraph', content: [{type: 'text', text: 'Lot ID: 4471'}]},
    ],
  }
  assert.equal(adfToText(doc).text, 'Lot ID: 4471')
})

test('ADF extraction reports truncation instead of dropping later fields silently', () => {
  const padding = Array.from({length: 4000}, (_, index) => ({
    type: 'paragraph',
    content: [{type: 'text', text: `padding ${index} ${'x'.repeat(20)}`}],
  }))
  const doc = {
    type: 'doc',
    content: [
      {type: 'paragraph', content: [{type: 'text', text: recordText['DEF-01']}]},
      ...padding,
      {type: 'paragraph', content: [{type: 'text', text: 'Lot ID: 9999'}]},
    ],
  }
  const extracted = adfToText(doc)
  assert.equal(extracted.complete, false)
  assert.match(extracted.text, /Record ID: DEF-01/)
  assert.doesNotMatch(extracted.text, /Lot ID: 9999/)
})

test('jira adapter returns bounded ADF text, labels and source identity', async () => {
  const endpoints = []
  const jira = createJiraAdapter(
    async (endpoint) => {
      endpoints.push(endpoint)
      return response(200, {
        id: '20001',
        key: 'RIQ-4',
        fields: {
          summary: 'Rejected brake-caliper bolts',
          issuetype: {id: '10209'},
          project: {id: '10202', key: 'RIQ'},
          description: defectAdf,
          updated: '2026-12-17T10:00:00.000+0000',
          labels: ['recalliq', 'v1', '', 42, 'x'.repeat(300)],
        },
      })
    },
    {canCreate: async () => true}
  )
  const issue = await jira.getIssue('RIQ-4')
  assert.deepEqual(endpoints, [{kind: 'issue', issueKey: 'RIQ-4'}])
  assert.equal(issue.id, '20001')
  assert.equal(issue.key, 'RIQ-4')
  assert.equal(issue.projectKey, 'RIQ')
  assert.equal(issue.projectId, '10202')
  assert.equal(issue.issueTypeId, '10209')
  assert.equal(issue.updated, '2026-12-17T10:00:00.000+0000')
  assert.equal(issue.version, '2026-12-17T10:00:00.000+0000')
  assert.deepEqual(issue.labels, ['recalliq', 'v1'])
  assert.match(issue.description, /Record ID: DEF-01/)
  assert.match(issue.description, /Claim: Rejected brake-caliper bolts/)
  assert.equal(issue.descriptionComplete, true)
})

const recordText = {
  'DEF-01': [
    'Record ID: DEF-01',
    'Dataset version: v1',
    'Supplier ID: S1',
    'Part ID: BC-BOLT',
    'Lot ID: 4471',
    'Status: recorded',
    'Claim: Rejected brake-caliper bolts',
  ].join('\n'),
  'SOP-01': [
    'Record ID: SOP-01',
    'Dataset version: v1',
    'Kind: sop',
    'Part ID: BC-BOLT',
    'Status: recorded',
    'Claim: Inspection procedure for brake-caliper bolts',
  ].join('\n'),
  'DEV-042': [
    'Record ID: DEV-042',
    'Dataset version: v1',
    'Kind: deviation',
    'Part ID: BC-BOLT',
    'Supplier ID: S1',
    'Lot ID: 4472',
    'Assembly ID: A-103',
    'Batch ID: B-202',
    'Status: approved',
    'Approver ID: QA-01 (fictional fixture identity)',
    'Approved at: 2026-12-15T10:00:00Z',
    'Effective from: 2026-12-17T00:00:00Z',
    'Effective until: 2026-12-17T23:59:59Z',
    'Claim: A-103 permits lot 4472. Installation unverified.',
  ].join('\n'),
  'CO-017': [
    'Record ID: CO-017',
    'Dataset version: v1',
    'Kind: change',
    'Part ID: BC-BOLT',
    'Supplier ID: S1',
    'Lot ID: 4472',
    'Assembly ID: A-103',
    'Batch ID: B-202',
    'Status: approved',
    'Approver ID: ENG-02 (fictional fixture identity)',
    'Approved at: 2026-12-16T10:00:00Z',
    'Effective from: 2026-12-17T00:00:00Z',
    'Effective until: 2026-12-17T23:59:59Z',
    'Claim: A-103 permits lot 4472. Installation unverified.',
  ].join('\n'),
  'NEG-01': [
    'Record ID: NEG-01',
    'Dataset version: v1',
    'Kind: sop',
    'Part ID: BC-BOLT-2',
    'Status: recorded',
    'Claim: Different part',
  ].join('\n'),
}

const documentError = (problem, field) => (error) =>
  error instanceof DocumentError && error.problem === problem && (field === undefined || error.field === field)

test('structured documents normalize all four primary records', () => {
  const defect = parseStructuredDocument(recordText['DEF-01'])
  assert.equal(defect.recordId, 'DEF-01')
  assert.equal(defect.kind, null)
  assert.equal(defect.partId, 'BC-BOLT')
  assert.equal(defect.lotId, '4471')
  assert.equal(defect.supplierId, 'S1')
  assert.equal(defect.status, 'recorded')
  assert.equal(defect.claim, 'Rejected brake-caliper bolts')

  const sop = parseStructuredDocument(recordText['SOP-01'])
  assert.equal(sop.kind, 'sop')
  assert.equal(sop.approval, null)

  for (const [id, by, at] of [
    ['DEV-042', 'QA-01', '2026-12-15T10:00:00Z'],
    ['CO-017', 'ENG-02', '2026-12-16T10:00:00Z'],
  ]) {
    const doc = parseStructuredDocument(recordText[id])
    assert.equal(doc.status, 'approved')
    assert.deepEqual(doc.approval, {by, at})
    assert.deepEqual(doc.effective, ['2026-12-17T00:00:00Z', '2026-12-17T23:59:59Z'])
    assert.equal(doc.assemblyId, 'A-103')
    assert.equal(doc.batchId, 'B-202')
    assert.equal(doc.lotId, '4472')
  }

  assert.equal(parseStructuredDocument(recordText['NEG-01']).partId, 'BC-BOLT-2')
})

test('structured documents reject contradictory duplicates but allow identical repeats', () => {
  assert.equal(
    parseStructuredDocument('Record ID: SOP-01\nDataset version: v1\nPart ID: BC-BOLT\nPart ID: BC-BOLT\nStatus: recorded\nClaim: c')
      .partId,
    'BC-BOLT'
  )
  assert.throws(
    () =>
      parseStructuredDocument(
        'Record ID: SOP-01\nDataset version: v1\nPart ID: BC-BOLT\nPart ID: BC-BOLT-2\nStatus: recorded\nClaim: c'
      ),
    documentError('conflicting-field', 'partId')
  )
})

test('structured documents reject missing and malformed fields', () => {
  for (const [text, problem, field] of [
    ['Record ID: SOP-01\nDataset version: v1\nStatus: recorded\nClaim: c', 'missing-field', 'partId'],
    ['Record ID: SOP-01\nDataset version: v1\nPart ID: BC BOLT\nStatus: recorded\nClaim: c', 'malformed-field', 'partId'],
    ['Record ID: nope\nDataset version: v1\nPart ID: BC-BOLT\nStatus: recorded\nClaim: c', 'malformed-field', 'recordId'],
    ['Record ID: SOP-01\nDataset version: 1\nPart ID: BC-BOLT\nStatus: recorded\nClaim: c', 'malformed-field', 'datasetVersion'],
    ['Record ID: SOP-01\nDataset version: v1\nPart ID: BC-BOLT\nStatus: recorded\nClaim: ', 'missing-field', 'claim'],
    ['Record ID: SOP-01\nDataset version: v1\nPart ID: BC-BOLT\nKind: incident\nStatus: recorded\nClaim: c', 'malformed-field', 'kind'],
  ]) {
    assert.throws(() => parseStructuredDocument(text), documentError(problem, field), text)
  }
})

test('structured documents reject invalid approval timestamps and effective windows', () => {
  const base =
    'Record ID: DEV-042\nDataset version: v1\nKind: deviation\nPart ID: BC-BOLT\nStatus: approved\nApprover ID: QA-01\nClaim: c\n'
  assert.throws(() => parseStructuredDocument(`${base}Approved at: 2026-02-30T10:00:00Z`), documentError('invalid-date', 'approvedAt'))
  assert.throws(
    () => parseStructuredDocument(`${base}Approved at: 2026-12-15T10:00:00Z\nEffective from: 2026-12-17T00:00:00Z`),
    documentError('invalid-window', 'effective')
  )
  assert.throws(
    () =>
      parseStructuredDocument(
        `${base}Approved at: 2026-12-15T10:00:00Z\nEffective from: 2026-12-18T00:00:00Z\nEffective until: 2026-12-17T00:00:00Z`
      ),
    documentError('invalid-window', 'effective')
  )
})

test('structured documents never claim approval without explicit metadata', () => {
  const base = 'Record ID: DEV-042\nDataset version: v1\nKind: deviation\nPart ID: BC-BOLT\nStatus: approved\nClaim: c'
  for (const extra of ['', '\nApprover ID: QA-01', '\nApproved at: 2026-12-15T10:00:00Z']) {
    const doc = parseStructuredDocument(base + extra)
    assert.equal(doc.status, 'recorded')
    assert.equal(doc.approval, null)
    assert.equal(doc.approvalDowngraded, true)
  }
  const unapproved = parseStructuredDocument(
    'Record ID: CO-017\nDataset version: v1\nKind: change\nPart ID: BC-BOLT\nStatus: recorded\nApprover ID: ENG-02\nApproved at: 2026-12-16T10:00:00Z\nClaim: c'
  )
  assert.equal(unapproved.status, 'recorded')
  assert.equal(unapproved.approval, null)
})

test('structured documents ignore prose and unsupported approval-like fields', () => {
  const doc = parseStructuredDocument(
    `${recordText['SOP-01']}\nAuthor: someone\nApproved: yes\nApprover: QA-99\nURL: https://example.invalid/evidence`
  )
  assert.equal(doc.approval, null)
  assert.equal(doc.status, 'recorded')
})

test('jira adapter rejects an issue that is not the requested key', async () => {
  const jira = createJiraAdapter(
    async () =>
      response(200, {
        id: '20002',
        key: 'RIQ-5',
        fields: {summary: 'Other', issuetype: {id: '10209'}, project: {id: '10202', key: 'RIQ'}},
      }),
    {canCreate: async () => true}
  )
  await assert.rejects(() => jira.getIssue('RIQ-4'), (error) => error instanceof JiraError && error.kind === 'invalid')
})

test('jira adapter rejects a project that is not the requested key', async () => {
  const jira = createJiraAdapter(async () => response(200, {id: '1', key: 'OTHER', name: 'Other'}), {
    canCreate: async () => true,
  })
  await assert.rejects(() => jira.getProject('RIQ'), (error) => error instanceof JiraError && error.kind === 'invalid')
})

test('jira source version uses valid metadata or a content digest, never the record id', async () => {
  const make = (description, updated) =>
    createJiraAdapter(
      async () =>
        response(200, {
          id: '20001',
          key: 'RIQ-4',
          fields: {
            issuetype: {id: '1'},
            project: {id: '1', key: 'RIQ'},
            description,
            ...(updated === undefined ? {} : {updated}),
          },
        }),
      {canCreate: async () => true}
    )
  const first = await make('Part ID: BC-BOLT').getIssue('RIQ-4')
  const same = await make('Part ID: BC-BOLT').getIssue('RIQ-4')
  const changed = await make('Part ID: BC-BOLT-2').getIssue('RIQ-4')
  assert.match(first.version, /^[a-f0-9]{64}$/)
  assert.equal(first.version, same.version)
  assert.notEqual(first.version, changed.version)
  assert.equal(first.version.includes('20001'), false)
  const stamped = await make('Part ID: BC-BOLT', '2026-12-17T10:00:00.000+0000').getIssue('RIQ-4')
  assert.equal(stamped.version, '2026-12-17T10:00:00.000+0000')
  const invalid = await make('Part ID: BC-BOLT', 'not-a-date').getIssue('RIQ-4')
  assert.match(invalid.version, /^[a-f0-9]{64}$/)
})

test('confluence adapter requires usable page version metadata', async () => {
  for (const version of [undefined, {number: 0}, {number: -1}, {number: 1.5}]) {
    const confluence = createConfluenceAdapter(async () =>
      response(200, {
        id: 123,
        title: 'Page',
        version,
        body: {storage: {representation: 'storage', value: '<p>x</p>'}},
      })
    )
    await assert.rejects(
      () => confluence.getPage('123'),
      (error) => error instanceof ConfluenceError && error.kind === 'unavailable',
      JSON.stringify(version)
    )
  }
})

test('confluence adapter rejects a page that is not the requested id', async () => {
  const wrong = {
    id: 999,
    title: 'Page',
    version: {number: 1},
    body: {storage: {representation: 'storage', value: '<p>text</p>'}},
  }
  const confluence = createConfluenceAdapter(async () => response(200, wrong))
  for (const read of [() => confluence.getPageMeta('123'), () => confluence.getPage('123')]) {
    await assert.rejects(read, (error) => error instanceof ConfluenceError && error.kind === 'invalid')
  }
})

const config = {
  projectKey: 'RIQ',
  issueTypeId: '10209',
  defectKey: 'RIQ-4',
  pageRefs: {sop: '4423681', deviation: '4096012', change: '4259890'},
  datasetVersion: 'v1',
}
const pageText = {
  4423681: recordText['SOP-01'],
  4096012: recordText['DEV-042'],
  4259890: recordText['CO-017'],
  4456449: recordText['NEG-01'],
}

const defectIssue = (overrides = {}) => ({
  id: '20001',
  key: 'RIQ-4',
  summary: 'Rejected brake-caliper bolts',
  issueTypeId: '10209',
  projectId: '10202',
  projectKey: 'RIQ',
  description: recordText['DEF-01'],
  descriptionComplete: true,
  updated: '2026-12-17T10:00:00.000+0000',
  version: '2026-12-17T10:00:00.000+0000',
  labels: ['recalliq', 'v1'],
  ...overrides,
})

const page = (id, text, version = 3) => ({
  id,
  title: 'Evidence page',
  version,
  updatedAt: '2026-12-17T10:00:00Z',
  path: `/spaces/RIQEV/pages/${id}`,
  spaceId: '4358146',
  source: 'confluence',
  mode: 'live',
  evidenceClass: 'contextual',
  representation: 'storage',
  text,
  complete: true,
})

function evidenceService({jira, confluence} = {}) {
  return createEvidenceService({
    jira: jira ?? {
      async getIssue(key) {
        return defectIssue({key})
      },
    },
    confluence: confluence ?? {
      async getPage(id) {
        return page(id, pageText[id] ?? recordText['SOP-01'])
      },
    },
  })
}

test('jira evidence with a truncated description is rejected', async () => {
  const padding = Array.from({length: 4000}, (_, index) => ({
    type: 'paragraph',
    content: [{type: 'text', text: `padding ${index} ${'x'.repeat(20)}`}],
  }))
  const adf = {
    type: 'doc',
    content: [
      {type: 'paragraph', content: [{type: 'text', text: recordText['DEF-01']}]},
      ...padding,
      {type: 'paragraph', content: [{type: 'text', text: 'Lot ID: 9999'}]},
    ],
  }
  const jira = createJiraAdapter(
    async () =>
      response(200, {
        id: '20001',
        key: 'RIQ-4',
        fields: {
          issuetype: {id: '10209'},
          project: {id: '10202', key: 'RIQ'},
          description: adf,
          updated: '2026-12-17T10:00:00.000+0000',
        },
      }),
    {canCreate: async () => true}
  )
  const result = await createEvidenceService({
    jira,
    confluence: {
      async getPage() {
        throw new ConfluenceError('unavailable')
      },
    },
  }).retrieve({...config, pageRefs: {}})
  assert.deepEqual(result.issues, [{slot: 'defect', state: 'invalid', reason: 'truncated'}])
})

test('Confluence storage extraction reports truncation', () => {
  const storage = [
    '<p>Record ID: SOP-01</p>',
    '<p>Dataset version: v1</p>',
    '<p>Kind: sop</p>',
    '<p>Part ID: BC-BOLT</p>',
    '<p>Status: recorded</p>',
    '<p>Claim: Inspection procedure</p>',
    `<p>${'x'.repeat(25000)}</p>`,
    '<p>Lot ID: 9999</p>',
  ].join('')
  const extracted = storageToText(storage)
  assert.equal(extracted.complete, false)
  assert.match(extracted.text, /Record ID: SOP-01/)
  assert.doesNotMatch(extracted.text, /Lot ID: 9999/)
})

test('confluence evidence with truncated storage is rejected', async () => {
  const storage = [
    '<p>Record ID: SOP-01</p>',
    '<p>Dataset version: v1</p>',
    '<p>Kind: sop</p>',
    '<p>Part ID: BC-BOLT</p>',
    '<p>Status: recorded</p>',
    '<p>Claim: Inspection procedure</p>',
    `<p>${'x'.repeat(25000)}</p>`,
    '<p>Lot ID: 9999</p>',
  ].join('')
  const confluence = createConfluenceAdapter(async () =>
    response(200, {
      id: 4423681,
      title: 'SOP',
      version: {number: 5},
      body: {storage: {representation: 'storage', value: storage}},
    })
  )
  const result = await evidenceService({confluence}).retrieve({...config, pageRefs: {sop: '4423681'}})
  assert.deepEqual(result.issues, [{slot: 'sop', state: 'invalid', reason: 'truncated'}])
})

test('documentary expectations are derived from fixture v1', () => {
  const expectations = documentaryExpectations()
  assert.deepEqual(expectations.get('DEF-01'), {
    kind: 'defect',
    partId: 'BC-BOLT',
    supplierId: 'S1',
    lotId: '4471',
    assemblyId: null,
    batchId: null,
  })
  assert.deepEqual(expectations.get('SOP-01'), {
    kind: 'sop',
    partId: 'BC-BOLT',
    supplierId: null,
    lotId: null,
    assemblyId: null,
    batchId: null,
  })
  for (const id of ['DEV-042', 'CO-017']) {
    const expected = expectations.get(id)
    assert.equal(expected.partId, 'BC-BOLT')
    assert.equal(expected.supplierId, 'S1')
    assert.equal(expected.lotId, '4472')
    assert.equal(expected.assemblyId, 'A-103')
    assert.equal(expected.batchId, 'B-202')
  }
  assert.equal(expectations.get('DEV-042').kind, 'deviation')
  assert.equal(expectations.get('CO-017').kind, 'change')
  assert.equal(expectations.has('NEG-01'), false)
})

test('evidence service rejects defect records that conflict with fixture v1', async () => {
  for (const description of [
    recordText['DEF-01'].replace('Record ID: DEF-01', 'Record ID: DEF-99'),
    recordText['DEF-01'].replace('Supplier ID: S1', 'Supplier ID: S2'),
    recordText['DEF-01'].replace('Lot ID: 4471', 'Lot ID: 9999'),
    recordText['DEF-01'].replace('Supplier ID: S1\n', ''),
  ]) {
    const result = await evidenceService({
      jira: {
        async getIssue(key) {
          return defectIssue({key, description})
        },
      },
    }).retrieve({...config, pageRefs: {}})
    assert.deepEqual(result.issues, [{slot: 'defect', state: 'invalid', reason: 'identity'}], description)
  }
})

test('evidence service rejects approval records that conflict with fixture v1 context', async () => {
  for (const text of [
    recordText['DEV-042'].replace('Assembly ID: A-103', 'Assembly ID: A-999'),
    recordText['DEV-042'].replace('Batch ID: B-202', 'Batch ID: B-999'),
    recordText['DEV-042'].replace('Supplier ID: S1', 'Supplier ID: S2'),
    recordText['DEV-042'].replace('Lot ID: 4472', 'Lot ID: 4471'),
    recordText['DEV-042'].replace('Assembly ID: A-103\n', ''),
  ]) {
    const result = await evidenceService({
      confluence: {
        async getPage(id) {
          return page(id, text)
        },
      },
    }).retrieve({...config, pageRefs: {deviation: '4096012'}})
    assert.deepEqual(result.issues, [{slot: 'deviation', state: 'invalid', reason: 'identity'}], text)
  }
})

test('evidence service normalizes the defect, SOP, deviation and change', async () => {
  const result = await evidenceService().retrieve(config)
  assert.deepEqual(result.issues, [])
  assert.equal(result.jira, 'live')
  assert.equal(result.confluence, 'live')
  assert.deepEqual(result.defect, {key: 'RIQ-4', projectId: '10202', projectKey: 'RIQ'})
  assert.deepEqual(result.sources.map((source) => source.id), ['DEF-01', 'SOP-01', 'DEV-042', 'CO-017'])
  assert.ok(result.sources.every((source) => source.mode === 'live'))

  const [defect, sop, deviation, change] = result.sources
  assert.deepEqual(
    {id: defect.id, kind: defect.kind, sourceId: defect.sourceId, version: defect.version, partId: defect.partId, lotId: defect.lotId},
    {
      id: 'DEF-01',
      kind: 'defect',
      sourceId: 'RIQ-4',
      version: '2026-12-17T10:00:00.000+0000',
      partId: 'BC-BOLT',
      lotId: '4471',
    }
  )
  assert.equal(sop.sourceId, '4423681')
  assert.equal(sop.version, '3')
  assert.deepEqual(deviation.approval, {by: 'QA-01', at: '2026-12-15T10:00:00Z'})
  assert.deepEqual(deviation.effective, ['2026-12-17T00:00:00Z', '2026-12-17T23:59:59Z'])
  assert.deepEqual(change.approval, {by: 'ENG-02', at: '2026-12-16T10:00:00Z'})
})

test('evidence sources never copy document-supplied links', async () => {
  const text = `${recordText['SOP-01']}\nURL: https://example.invalid/evil`
  const result = await evidenceService({
    confluence: {
      async getPage(id) {
        return page(id, text)
      },
    },
  }).retrieve({...config, pageRefs: {sop: '4423681'}})
  assert.equal(result.sources[0].url, undefined)
})

test('evidence service excludes the negative-control page by exact part identity', async () => {
  const result = await evidenceService({
    confluence: {async getPage(id) { return page(id, pageText[id]) }},
  }).retrieve({...config, pageRefs: {sop: '4456449'}})
  assert.deepEqual(result.sources.map((source) => source.id), ['DEF-01'])
  assert.deepEqual(result.issues, [{slot: 'sop', state: 'invalid', reason: 'identity'}])
  assert.equal(result.confluence, 'unavailable')
  const warnings = result.warnings.join(' ')
  assert.doesNotMatch(warnings, /4456449|NEG-01|Different part|BC-BOLT-2/)
})

test('evidence service keeps alternate-lot approvals as contextual evidence', async () => {
  const result = await evidenceService().retrieve(config)
  const deviation = result.sources.find((source) => source.id === 'DEV-042')
  assert.equal(deviation.lotId, '4472')
  assert.equal(classifySource(deviation), 'contextual')
  assert.ok(result.sources.every((source) => source.kind !== 'physical'))
  assert.equal(result.sources.some((source) => source.id === 'PR-103'), false)
})

test('evidence service rejects a defect from another project', async () => {
  const result = await evidenceService({
    jira: {async getIssue(key) { return defectIssue({key, projectKey: 'OTHER'}) }},
  }).retrieve(config)
  assert.deepEqual(result.issues[0], {slot: 'defect', state: 'invalid', reason: 'identity'})
  assert.equal(result.jira, 'unavailable')
  assert.equal(result.sources.length, 0)
})

test('evidence service rejects configured page identity mismatches', async () => {
  const result = await evidenceService({
    confluence: {async getPage() { return page('999', recordText['SOP-01']) }},
  }).retrieve({...config, pageRefs: {sop: '4423681'}})
  assert.deepEqual(result.issues, [{slot: 'sop', state: 'invalid', reason: 'identity'}])
  assert.deepEqual(result.sources.map((source) => source.id), ['DEF-01'])
})

test('evidence service supports partial Confluence availability', async () => {
  const result = await evidenceService({
    confluence: {
      async getPage(id) {
        if (id === '4096012') throw new ConfluenceError('forbidden')
        return page(id, pageText[id])
      },
    },
  }).retrieve(config)
  assert.equal(result.confluence, 'partial')
  assert.equal(result.jira, 'live')
  assert.deepEqual(result.sources.map((source) => source.id), ['DEF-01', 'SOP-01', 'CO-017'])
  assert.deepEqual(result.issues, [{slot: 'deviation', state: 'unavailable', reason: 'forbidden'}])
})

test('evidence service reports missing or inaccessible Confluence pages', async () => {
  for (const kind of ['forbidden', 'not_found', 'unavailable']) {
    const result = await evidenceService({
      confluence: {
        async getPage() {
          throw new ConfluenceError(kind)
        },
      },
    }).retrieve(config)
    assert.equal(result.confluence, 'unavailable', kind)
    assert.equal(result.jira, 'live', kind)
    assert.equal(result.sources.length, 1, kind)
    assert.ok(result.issues.every((issue) => issue.reason === kind), kind)
  }
})

test('evidence service rechecks permissions on every retrieval', async () => {
  let allowed = true
  let calls = 0
  const service = evidenceService({
    confluence: {
      async getPage(id) {
        calls++
        if (!allowed) throw new ConfluenceError('forbidden')
        return page(id, pageText[id])
      },
    },
  })
  const first = await service.retrieve({...config, pageRefs: {sop: '4423681'}})
  assert.equal(first.sources.length, 2)
  allowed = false
  const second = await service.retrieve({...config, pageRefs: {sop: '4423681'}})
  assert.equal(second.sources.length, 1)
  assert.equal(second.confluence, 'unavailable')
  assert.equal(calls, 2)
})

test('evidence service preserves consent-required errors', async () => {
  const consent = new NeedsAuthenticationError('consent required', 'jira')
  await assert.rejects(
    () =>
      evidenceService({
        jira: {
          async getIssue() {
            throw consent
          },
        },
      }).retrieve(config),
    (error) => error === consent
  )
  const confluenceConsent = new NeedsAuthenticationError('consent required', 'confluence')
  await assert.rejects(
    () =>
      evidenceService({
        confluence: {
          async getPage() {
            throw confluenceConsent
          },
        },
      }).retrieve({...config, pageRefs: {sop: '4423681'}}),
    (error) => error === confluenceConsent
  )
})

test('evidence service maps malformed product responses without leaking them', async () => {
  const jira = createJiraAdapter(async () => response(200, {fields: {}}), {canCreate: async () => true})
  const confluence = createConfluenceAdapter(async () => response(200, {}))
  const result = await evidenceService({jira, confluence}).retrieve({...config, pageRefs: {sop: '4423681'}})
  assert.equal(result.jira, 'unavailable')
  assert.equal(result.confluence, 'unavailable')
  assert.deepEqual(result.issues.map((issue) => issue.reason), ['unavailable', 'unavailable'])
})

test('evidence service rejects dataset version mismatches', async () => {
  const result = await evidenceService({
    confluence: {
      async getPage(id) {
        return page(id, recordText['SOP-01'].replace('Dataset version: v1', 'Dataset version: v2'))
      },
    },
  }).retrieve({...config, pageRefs: {sop: '4423681'}})
  assert.deepEqual(result.issues, [{slot: 'sop', state: 'invalid', reason: 'dataset'}])
})

test('evidence service rejects a mismatched logical id without discarding a valid record', async () => {
  const result = await evidenceService({
    confluence: {
      async getPage(id) {
        if (id === '4259890') return page(id, recordText['CO-017'].replace('Record ID: CO-017', 'Record ID: SOP-01'))
        return page(id, pageText[id])
      },
    },
  }).retrieve({...config, pageRefs: {sop: '4423681', change: '4259890'}})
  assert.equal(result.sources.some((source) => source.id === 'SOP-01'), true)
  assert.deepEqual(result.issues, [{slot: 'change', state: 'invalid', reason: 'identity'}])
})

test('structured documents preserve suffixed record identifiers', () => {
  const text = recordText['SOP-01'].replace('Record ID: SOP-01', 'Record ID: REC-103-A')
  assert.equal(parseStructuredDocument(text).recordId, 'REC-103-A')
})

test('evidence service rejects a page whose kind does not match its slot', async () => {
  for (const text of [recordText['CO-017'], recordText['SOP-01'].replace('Kind: sop\n', '')]) {
    const result = await evidenceService({
      confluence: {
        async getPage(id) {
          return page(id, text)
        },
      },
    }).retrieve({...config, pageRefs: {sop: '4423681'}})
    assert.deepEqual(result.issues, [{slot: 'sop', state: 'invalid', reason: 'document'}])
  }
})

test('evidence service rejects a defect part that differs from fixture v1', async () => {
  const result = await evidenceService({
    jira: {
      async getIssue(key) {
        return defectIssue({key, description: recordText['DEF-01'].replace('Part ID: BC-BOLT', 'Part ID: BC-BOLT-2')})
      },
    },
  }).retrieve({...config, pageRefs: {}})
  assert.deepEqual(result.issues, [{slot: 'defect', state: 'invalid', reason: 'identity'}])
})

test('evidence service rejects a defect with a dataset version mismatch', async () => {
  const result = await evidenceService({
    jira: {
      async getIssue(key) {
        return defectIssue({
          key,
          description: recordText['DEF-01'].replace('Dataset version: v1', 'Dataset version: v2'),
        })
      },
    },
  }).retrieve({...config, pageRefs: {}})
  assert.deepEqual(result.issues, [{slot: 'defect', state: 'invalid', reason: 'dataset'}])
})

test('evidence service reports an unanchored page distinctly when the defect is unavailable', async () => {
  const result = await evidenceService({
    jira: {
      async getIssue(key) {
        return defectIssue({key, description: 'Not evidence'})
      },
    },
  }).retrieve({...config, pageRefs: {sop: '4423681'}})
  assert.deepEqual(result.issues, [
    {slot: 'defect', state: 'invalid', reason: 'document'},
    {slot: 'sop', state: 'invalid', reason: 'anchor'},
  ])
  const warning = result.warnings.join(' ')
  assert.match(warning, /could not be matched because the Jira defect is unavailable/)
  assert.doesNotMatch(warning, /match the investigated part/)
})

test('evidence service rejects a malformed defect document', async () => {
  for (const description of ['', 'Record ID: DEF-01\nDataset version: v1\nPart ID: BC-BOLT']) {
    const result = await evidenceService({
      jira: {async getIssue(key) { return defectIssue({key, description}) }},
    }).retrieve({...config, pageRefs: {}})
    assert.deepEqual(result.issues, [{slot: 'defect', state: 'invalid', reason: 'document'}])
    assert.equal(result.sources.length, 0)
  }
})

test('evidence service rejects a defect document with a conflicting kind', async () => {
  const result = await evidenceService({
    jira: {
      async getIssue(key) {
        return defectIssue({key, description: `${recordText['DEF-01']}\nKind: sop`})
      },
    },
  }).retrieve({...config, pageRefs: {}})
  assert.deepEqual(result.issues, [{slot: 'defect', state: 'invalid', reason: 'document'}])
})

test('evidence service reads validated configuration from the installation store', async () => {
  const service = evidenceService()
  const result = await service.retrieveStored({readConfig: async () => ({mapping: config})})
  assert.deepEqual(result.sources.map((source) => source.id), ['DEF-01', 'SOP-01', 'DEV-042', 'CO-017'])
  assert.equal(await service.retrieveStored({readConfig: async () => null}), null)
  await assert.rejects(
    () =>
      service.retrieveStored({
        readConfig: async () => {
          throw new StoreError('INTEGRITY')
        },
      }),
    (error) => error instanceof StoreError && error.code === 'INTEGRITY'
  )
})

test('live evidence stays separate from the synthetic physical fixture', async () => {
  const result = await evidenceService().retrieve(config)
  assert.ok(result.sources.every((source) => source.mode === 'live'))
  const fixtureSources = fixture().sources
  assert.ok(fixtureSources.every((source) => source.mode === 'fixture'))
  const liveDefect = result.sources.find((source) => source.id === 'DEF-01')
  const fixtureDefect = fixtureSources.find((source) => source.id === 'DEF-01')
  assert.equal(liveDefect.mode, 'live')
  assert.equal(fixtureDefect.mode, 'fixture')
  assert.notEqual(liveDefect.sourceId, fixtureDefect.sourceId)
})

test('evidence service rejects a known logical id masquerading as a defect', async () => {
  const description = recordText['SOP-01'].replace('Kind: sop\n', '')
  const result = await evidenceService({
    jira: {async getIssue(key) { return defectIssue({key, description}) }},
  }).retrieve({...config, pageRefs: {}})
  assert.equal(result.jira, 'unavailable')
  assert.deepEqual(result.issues, [{slot: 'defect', state: 'invalid', reason: 'identity'}])
})

test('unsupported ADF child content cannot supply evidence fields', () => {
  const doc = {
    type: 'doc',
    content: [{type: 'mention', content: [{type: 'paragraph', content: [{type: 'text', text: recordText['DEF-01']}]}]}],
  }
  const result = adfToText(doc)
  assert.equal(result.complete, false)
  assert.doesNotMatch(result.text, /Record ID/)
})
