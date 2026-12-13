import assert from 'node:assert/strict'
import { readdir, readFile } from 'node:fs/promises'
import { join } from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import ts from 'typescript'
import { allPackages, corePackage, modelPackage } from '../.vitepress/theme/packages.mjs'

// TypeScript does not report stale type links in the documentation attached to declarations.
test('JSDoc examples and type references in the shipped declarations resolve for consumers', async () => {
  const modules = fileURLToPath(new URL('../node_modules/', import.meta.url))
  const options = { moduleResolution: ts.ModuleResolutionKind.Bundler }
  const missing = []
  for (const name of allPackages) {
    const root = join(modules, name, [corePackage, modelPackage].includes(name) ? 'dist' : 'src')
    const files = await readdir(root, { recursive: true })
    for (const path of files.filter(path => path.endsWith('.d.ts'))) {
      const file = join(root, path)
      const text = await readFile(file, 'utf8')
      for (const [doc] of text.matchAll(/\/\*\*[\s\S]*?\*\//g)) {
        for (const [, specifier] of doc.matchAll(/\bimport\(['"]([^'"]+)['"]\)/g)) {
          if (!ts.resolveModuleName(specifier, file, options, ts.sys).resolvedModule) {
            missing.push({ name, path, specifier })
          }
        }
      }
    }
  }
  assert.deepEqual(missing, [])
})
