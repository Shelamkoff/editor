import assert from 'node:assert/strict'
import { access, copyFile } from 'node:fs/promises'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import test from 'node:test'
import { runStaticFixture } from './static-fixture.mjs'

test('installed Core preserves canonical copied blocks when only HTML survives transport', async t => {
  const consumer = process.cwd()
  await access(join(consumer, 'node_modules/@shelamkoff/rector-core/package.json'))
  const entry = join(consumer, 'clipboard-carrier-fallback-fixture.js')
  await copyFile(new URL('./clipboard-carrier-fallback-fixture.js', import.meta.url), entry)
  const result = await runStaticFixture(t, pathToFileURL(entry))
  assert.deepEqual(result, {
    copyPrevented: true,
    pastePrevented: true,
    privateWritten: true,
    formatsAfterTransport: ['text/html'],
    metadataVisible: false,
    source: [{ text: 'Visible', marker: 'source-metadata' }],
    destination: [
      { text: 'Destination', marker: 'target-metadata' },
      { text: 'Visible', marker: 'source-metadata' },
    ],
  })
})
