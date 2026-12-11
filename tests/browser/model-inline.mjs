import assert from 'node:assert/strict'
import { copyFile, mkdtemp } from 'node:fs/promises'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import test from 'node:test'
import { runStaticFixture } from './static-fixture.mjs'

test('installed Model parses inline marks into a fragment from the supplied document', async t => {
  const directory = await mkdtemp(join(process.cwd(), 'model-inline-'))
  const entry = join(directory, 'model-inline-fixture.js')
  await copyFile(new URL('./model-inline-fixture.js', import.meta.url), entry)
  assert.deepEqual(await runStaticFixture(t, pathToFileURL(entry)), {
    fragment: true,
    nodes: ['A', ['b', 'B'], 'C'],
    empty: 0,
  })
})
