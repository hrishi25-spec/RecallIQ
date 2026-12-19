import {register} from 'node:module'
import {writeFileSync} from 'node:fs'

// Backend source uses extensionless relative imports for the Forge bundler.
// Register the same test resolver so this script still runs under bare Node.
register('./loader.mjs', import.meta.url)
const {fixture} = await import('../src/engine/fixture.ts')
const {classify} = await import('../src/engine/classify.ts')
const {createRevisionSnapshot} = await import('../src/engine/snapshot.ts')
const {investigate, investigationSourceVersions, simulateRevision} = await import(
  '../src/engine/investigate.ts'
)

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
