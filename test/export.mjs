import {fixture} from '../src/engine/fixture.ts'
import {classify} from '../src/engine/classify.ts'
import {createRevisionSnapshot} from '../src/engine/snapshot.ts'
import {
  investigate,
  investigationSourceVersions,
  simulateRevision,
} from '../src/engine/investigate.ts'
import {writeFileSync} from 'node:fs'

const dataset = fixture()
const lot = {supplierId: 'S1', partId: 'BC-BOLT', lotId: '4471', datasetVersion: 'v1'}
const meta = {
  investigationId: 'demo-1',
  revision: 1,
  parent: null,
  at: '2026-12-18T04:30:00Z',
  reviewerId: null,
  reason: 'Baseline',
}
const ref = {investigationId: meta.investigationId, revision: meta.revision}
const out = (name, value) =>
  writeFileSync('examples/' + name + '.json', JSON.stringify(value, null, 2) + '\n')
const success = (data) => ({
  requestId: 'fixture-only',
  warnings: ['Synthetic fixture. No connected services.'],
  ok: true,
  data,
})

out('dataset', dataset)
const snapshot = investigate(dataset, lot, meta)
out('investigate', success(snapshot))

const classification = classify(dataset, lot)
const revision = createRevisionSnapshot(dataset, classification, {
  ...meta,
  sourceVersions: investigationSourceVersions(dataset, lot),
})
const gapId = snapshot.gaps[0].gapId
for (const candidate of dataset.candidates) {
  out(
    'simulate-' + candidate.id,
    success(simulateRevision(dataset, revision, {ref, gapId, outcomeId: candidate.id}))
  )
}
