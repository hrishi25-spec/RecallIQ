import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {parseStructuredDocument} from '../src/platform/documents.ts'
import {documentaryExpectations} from '../src/platform/demo.ts'

const templates = {
  'DEF-01': 'defect',
  'SOP-01': 'sop',
  'DEV-042': 'deviation',
  'CO-017': 'change',
}

test('judge source templates parse and match the documented fixture identities', () => {
  const expectations = documentaryExpectations()
  for (const [id, kind] of Object.entries(templates)) {
    const text = readFileSync(new URL(`../docs/judge-sources/${id}.txt`, import.meta.url), 'utf8')
    const document = parseStructuredDocument(text)
    const expected = expectations.get(id)
    assert.ok(expected, id)
    assert.equal(document.recordId, id)
    assert.equal(document.kind, kind)
    assert.equal(document.datasetVersion, 'v1')
    assert.equal(document.partId, expected.partId)
    if (expected.supplierId !== null) assert.equal(document.supplierId, expected.supplierId)
    if (expected.lotId !== null) assert.equal(document.lotId, expected.lotId)
    if (expected.assemblyId !== null) assert.equal(document.assemblyId, expected.assemblyId)
    if (expected.batchId !== null) assert.equal(document.batchId, expected.batchId)
    if (kind === 'deviation' || kind === 'change') {
      assert.equal(document.status, 'approved')
      assert.ok(document.approval)
    }
  }
})
