// Real engine outputs for the UI tests. Nothing here is a hand-written
// classification: every count comes from the production fixture and engine.
import {fixture} from '../../../src/engine/fixture.ts'
import {classify, prepare} from '../../../src/engine/classify.ts'
import {rankGapsPrepared} from '../../../src/engine/rank.ts'
import {
  explain as engineExplain,
  investigate,
  investigateRevision,
  projectRanking,
  simulateRevision,
} from '../../../src/engine/investigate.ts'
import {createRevisionSnapshot} from '../../../src/engine/snapshot.ts'

export const dataset = fixture()
export const lot4471 = {supplierId: 'S1', partId: 'BC-BOLT', lotId: '4471', datasetVersion: 'v1'}
export const lot4472 = {supplierId: 'S1', partId: 'BC-BOLT', lotId: '4472', datasetVersion: 'v1'}
export const INV_4471 = 'INV-0123456789abcdef'
export const INV_4472 = 'INV-fedcba9876543210'

const meta = {
  investigationId: INV_4471,
  revision: 1,
  parent: null,
  at: '2026-12-18T00:00:00.000Z',
  reviewerId: null,
  reason: 'Baseline',
}

export const baseline4471 = investigate(dataset, lot4471, meta)
export const baseline4472 = investigate(dataset, lot4472, {
  ...meta,
  investigationId: INV_4472,
})

const classification1 = classify(dataset, lot4471)
const revision1 = createRevisionSnapshot(dataset, classification1, meta)
export const diffA = simulateRevision(dataset, revision1, {
  ref: {investigationId: INV_4471, revision: 1},
  gapId: 'EC-001',
  outcomeId: 'REC-103-A',
})
export const diffB = simulateRevision(dataset, revision1, {
  ref: {investigationId: INV_4471, revision: 1},
  gapId: 'EC-001',
  outcomeId: 'REC-103-B',
})

const classification2 = classify(dataset, lot4471, {activeRecordIds: ['REC-103-B']})
const revision2 = createRevisionSnapshot(dataset, classification2, {
  investigationId: INV_4471,
  revision: 2,
  parent: 1,
  at: '2026-12-18T01:00:00.000Z',
  reviewerId: 'user-1',
  reason: 'Verified consumption record',
})
const ranking2 = rankGapsPrepared(prepare(dataset), lot4471, {activeRecordIds: ['REC-103-B']})
export const snapshot2 = investigateRevision(revision2, projectRanking(ranking2))
export const historyReplies = [snapshot2, baseline4471]

export const explainB202 = engineExplain(dataset, revision1, {
  ref: {investigationId: INV_4471, revision: 1},
  batchId: 'B-202',
})

export const readyStatus = {
  ready: true,
  reviewer: true,
  reviewerCheck: 'verified',
  canCreate: true,
  jira: 'live',
  confluence: 'live',
  datasetVersion: 'v1',
}

export const notReadyStatus = {
  ready: false,
  reviewer: true,
  reviewerCheck: 'verified',
  canCreate: false,
  jira: 'unavailable',
  confluence: 'unavailable',
  datasetVersion: 'v1',
}

export const previewReply = {
  summary: 'TraceRivet evidence BC-BOLT lot 4471 EC-001',
  body: [
    'TraceRivet evidence verification request',
    'Target Jira project: RIQ (10001)',
    'Issue type: Bug (10000)',
    'Investigation: INV-0123456789abcdef revision 1',
    'Supplier / part / lot: S1 / BC-BOLT / 4471',
    'Selected subject: gap EC-001',
    'Gap population: 160 units (shipped 60, warehouse 100, unknown 0)',
    'Potentially affected: 160 units, including 60 shipped.',
    'An approved deviation or change order is contextual evidence only. It is never proof that the part was installed.',
    'Correlation: recalliq-0123456789abcdef',
  ].join('\n'),
  previewId: 'a'.repeat(48),
}

export const createdReply = {
  status: 'created',
  issueKey: 'RIQ-101',
  url: 'https://example.atlassian.net/browse/RIQ-101',
}

export const pendingReply = {
  status: 'pending',
  correlationId: 'recalliq-0123456789abcdef',
}
