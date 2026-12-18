// Test-only resolver: backend source uses extensionless relative imports so
// the Forge webpack bundler can resolve them. Node's native TypeScript loader
// requires explicit extensions, so tests map extensionless specifiers to .ts.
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
