import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'

const production = [
  'errors',
  'types',
  'population',
  'validate',
  'graph',
  'classify',
  'simulate',
  'rank',
  'snapshot',
  'index',
]

test('production engine modules do not import the oracle or Forge dependencies', () => {
  for (const name of production) {
    const source = readFileSync(`src/engine/${name}.ts`, 'utf8')
    assert.doesNotMatch(source, /from ['"]\.\/reference(?:\.ts)?['"]/, name)
    assert.doesNotMatch(source, /@forge\//, name)
    assert.doesNotMatch(source, /from ['"]node:/, name)
  }
})

test('the reference oracle stays independent of the production engine', () => {
  const source = readFileSync('src/engine/reference.ts', 'utf8')
  for (const name of ['errors', 'population', 'validate', 'graph', 'classify', 'simulate', 'rank', 'snapshot']) {
    assert.doesNotMatch(source, new RegExp(`from ['"]\\./${name}(?:\\.ts)?['"]`))
  }
})
