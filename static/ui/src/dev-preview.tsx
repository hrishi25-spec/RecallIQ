// Development-only harness. It is not an entry point of the Forge build: Vite
// production builds only index.html. It renders the real App with a mocked
// resolver client so the approved layout can be inspected without live writes.
import {createRoot} from 'react-dom/client'
import type {Failure, Reply, Status} from '../../../src/shared/contracts'
import {App} from './App'
import type {Client} from './types'
import {fixture} from '../../../src/engine/fixture'
import {classify, prepare} from '../../../src/engine/classify'
import {rankGapsPrepared} from '../../../src/engine/rank'
import {
  explain as engineExplain,
  investigate,
  investigateRevision,
  projectRanking,
  simulateRevision,
} from '../../../src/engine/investigate'
import {createRevisionSnapshot} from '../../../src/engine/snapshot'
import './styles/tokens.css'
import './styles/app.css'

const dataset = fixture()
const lot4471 = {supplierId: 'S1', partId: 'BC-BOLT', lotId: '4471', datasetVersion: 'v1'}
const lot4472 = {supplierId: 'S1', partId: 'BC-BOLT', lotId: '4472', datasetVersion: 'v1'}
const INV = 'INV-0123456789abcdef'
const meta = {
  investigationId: INV,
  revision: 1,
  parent: null,
  at: '2026-12-18T00:00:00.000Z',
  reviewerId: null,
  reason: 'Baseline',
}
const baseline = investigate(dataset, lot4471, meta)
const control = investigate(dataset, lot4472, {...meta, investigationId: 'INV-fedcba9876543210'})
const revision1 = createRevisionSnapshot(dataset, classify(dataset, lot4471), meta)
const revision2 = createRevisionSnapshot(dataset, classify(dataset, lot4471, {activeRecordIds: ['REC-103-B']}), {
  ...meta,
  revision: 2,
  parent: 1,
  at: '2026-12-18T01:00:00.000Z',
  reviewerId: 'user-1',
  reason: 'Verified consumption record',
})
const ranking2 = rankGapsPrepared(prepare(dataset), lot4471, {activeRecordIds: ['REC-103-B']})
const head2 = investigateRevision(revision2, projectRanking(ranking2))

const ready: Status = {ready: true, reviewer: true, canCreate: true, jira: 'live', confluence: 'live', datasetVersion: 'v1'}
const notReady: Status = {
  ready: false,
  reviewer: true,
  canCreate: false,
  jira: 'unavailable',
  confluence: 'unavailable',
  datasetVersion: 'v1',
}
const params = new URLSearchParams(location.search)
const mode = params.get('mode') ?? 'ready'

function reply<T>(data: T, warnings: string[] = []): Reply<T> {
  return {requestId: 'preview', warnings, ok: true, data}
}
function failure(code: Failure, recovery: string): Reply<never> {
  return {requestId: 'preview', warnings: [], ok: false, code, recovery}
}

const client: Client = {
  async call(name, input) {
    switch (name) {
      case 'status':
        return reply(ready)
      case 'setupDemo':
        return reply(ready)
      case 'investigate':
        if (mode === 'error') return failure('FORBIDDEN', 'You do not have access to the configured Jira project.')
        return reply((input as {lotId: string}).lotId === '4472' ? control : baseline)
      case 'simulate':
        return reply(
          simulateRevision(dataset, revision1, input as Parameters<typeof simulateRevision>[2])
        )
      case 'explain':
        return reply(
          engineExplain(dataset, revision1, input as Parameters<typeof engineExplain>[2])
        )
      case 'history':
        return reply({revisions: [baseline]})
      case 'commitEvidence':
        return reply({snapshot: head2, diff: simulateRevision(dataset, revision1, {ref: {investigationId: INV, revision: 1}, gapId: 'EC-001', outcomeId: 'REC-103-B'})})
      case 'previewAction':
        return reply({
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
            'Required evidence: Verified consumption record',
            'An approved deviation or change order is contextual evidence only. It is never proof that the part was installed.',
            'Correlation: recalliq-0123456789abcdef',
          ].join('\n'),
          previewId: 'a'.repeat(48),
        })
      case 'createAction':
        return reply({status: 'pending', correlationId: 'recalliq-0123456789abcdef'})
      default:
        throw new Error(`unexpected ${name}`)
    }
  },
}

const setup = mode === 'setup'
const error = mode === 'error'
createRoot(document.getElementById('root')!).render(
  <>
    <div
      style={{
        padding: '7px 14px',
        background: '#FFF2D9',
        color: '#62400E',
        font: '700 12px Inter, system-ui, sans-serif',
        textAlign: 'center',
        borderBottom: '1px solid #E2C58A',
      }}
    >
      Local design preview · mocked resolver client · no live writes
    </div>
    <App
      client={client}
      initialStatus={setup ? notReady : ready}
      initialLot={setup ? undefined : error ? {...lot4471, lotId: '9999'} : lot4471}
      initialProjectKey="RIQ"
    />
  </>
)
