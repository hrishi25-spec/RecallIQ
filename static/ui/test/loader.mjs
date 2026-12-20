// Test-only loader: esbuild (already installed through Vite) transpiles TS/TSX
// for native `node --test`, extensionless imports resolve like the Forge
// bundler, and SVG assets become inert string modules.
import {readFile} from 'node:fs/promises'
import {transform} from 'esbuild'

export async function resolve(specifier, context, nextResolve) {
  try {
    return await nextResolve(specifier, context)
  } catch (error) {
    if (!specifier.startsWith('.') || /\.[a-z]+$/i.test(specifier)) throw error
    for (const extension of ['.ts', '.tsx', '.js']) {
      try {
        return await nextResolve(specifier + extension, context)
      } catch {
        // Try the next extension.
      }
    }
    throw error
  }
}

export async function load(url, context, nextLoad) {
  if (url.endsWith('.svg')) {
    return {format: 'module', source: 'export default "iris-bevel.svg"', shortCircuit: true}
  }
  if (url.endsWith('.ts') || url.endsWith('.tsx')) {
    const source = await readFile(new URL(url), 'utf8')
    const result = await transform(source, {
      loader: url.endsWith('.tsx') ? 'tsx' : 'ts',
      format: 'esm',
      target: 'node22',
      jsx: 'automatic',
      sourcefile: url,
    })
    return {format: 'module', source: result.code, shortCircuit: true}
  }
  return nextLoad(url, context)
}
