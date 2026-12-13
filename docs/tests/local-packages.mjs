import assert from 'node:assert/strict'
import { readFile, realpath } from 'node:fs/promises'
import { dirname, join, resolve } from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import { allPackages } from '../.vitepress/theme/packages.mjs'

const docs = fileURLToPath(new URL('../', import.meta.url))
const root = resolve(docs, '..')
const siblings = resolve(root, '../rector-packages')
const internal = new Map([
  ['rector-core', root],
  ['rector-model', join(root, 'packages/model')],
  ['rector-renderer', join(root, 'packages/renderer')],
  ['rector-inline-tools', join(root, 'packages/inline-tools')],
])
const manifest = async dir => JSON.parse(await readFile(join(dir, 'package.json'), 'utf8'))

async function installedFrom(dir, name) {
  for (let at = dir; at !== dirname(at); at = dirname(at)) {
    try {
      return await realpath(join(at, 'node_modules', name))
    } catch (error) {
      if (error.code !== 'ENOENT') throw error
    }
  }
  assert.fail('Missing ' + name + ' from ' + dir)
}

test('the demo and each transitive dependency resolve a single local checkout per package', async () => {
  const declared = (await manifest(docs)).dependencies
  const pending = new Set(allPackages)
  const seen = new Set()
  for (const name of pending) {
    const repo = name.slice('@shelamkoff/'.length)
    const source = internal.get(repo) ?? join(siblings, repo)
    assert.ok(declared[name]?.startsWith('file:'), name + ' must use a local directory')
    assert.equal(resolve(docs, declared[name].slice(5)), source, name)
    assert.equal(await installedFrom(docs, name), source, name)
    assert.ok(!seen.has(source), 'Duplicate source ' + source)
    seen.add(source)
    const pkg = await manifest(source)
    assert.equal(pkg.name, name)
    for (const dependency of Object.keys({ ...pkg.peerDependencies, ...pkg.dependencies })) {
      if (!dependency.startsWith('@shelamkoff/')) continue
      pending.add(dependency)
      assert.equal(await installedFrom(source, dependency), await installedFrom(docs, dependency),
        name + ' resolves a different ' + dependency)
    }
  }
  assert.deepEqual([...pending].sort(), Object.keys(declared).filter(name => name.startsWith('@shelamkoff/')).sort())
})
