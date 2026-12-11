import assert from 'node:assert/strict'
import { access, copyFile } from 'node:fs/promises'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import test from 'node:test'
import { runStaticFixture } from './static-fixture.mjs'

test('installed Core preserves a rich-text Paste across a native Paste in a registered plain-text field', async t => {
  const consumer = process.cwd()
  await access(join(consumer, 'node_modules/@shelamkoff/rector-core/package.json'))
  const entry = join(consumer, 'clipboard-paste-ownership-fixture.js')
  await copyFile(new URL('./clipboard-paste-ownership-fixture.js', import.meta.url), entry)
  const result = await runStaticFixture(t, pathToFileURL(entry))
  assert.deepEqual(result, {
    nestedDispatched: true,
    nestedPrevented: false,
    outerPrevented: true,
    data: ['AXB', 'Native'],
    canUndo: true,
  })
})
