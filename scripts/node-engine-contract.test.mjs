import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'

const root = new URL('../', import.meta.url)
const manifest = JSON.parse(await readFile(new URL('package.json', root), 'utf8'))
const guide = await readFile(new URL('docs/guide/getting-started.md', root), 'utf8')
const guideRu = await readFile(new URL('docs/ru/guide/getting-started.md', root), 'utf8')

test('Node engine contract matches the Vite 7 build floor in both guides', () => {
  const range = manifest.engines.node
  assert.equal(range, '^20.19.0 || >=22.12.0')
  const documentedRange = `Node.js \`${range}\``
  assert.ok(guide.includes(documentedRange), 'English guide must list the package engine range')
  assert.ok(guideRu.includes(documentedRange), 'Russian guide must list the package engine range')
})
