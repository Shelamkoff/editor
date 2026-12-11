import assert from 'node:assert/strict'
import { access, copyFile } from 'node:fs/promises'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import test from 'node:test'
import { runStaticFixture } from './static-fixture.mjs'

test('installed Core applies and releases content styles in the owning document', async t => {
  const consumer = process.cwd()
  await access(join(consumer, 'node_modules/@shelamkoff/rector-core/package.json'))
  const entry = join(consumer, 'content-styles-fixture.js')
  await copyFile(new URL('./content-styles-fixture.js', import.meta.url), entry)
  const result = await runStaticFixture(t, pathToFileURL(entry))

  const outsideColor = 'rgb(12, 13, 14)'
  const second = 'rgb(70, 40, 100)'
  const foreign = 'rgb(80, 110, 30)'
  assert.deepEqual(result, {
    before: {
      colors: ['rgb(25, 50, 75)', second, foreign, outsideColor],
      adopted: [3, 1],
      canonicalClass: 'accent',
      ordinaryClass: false,
    },
    afterFirst: { adopted: [2, 1], colors: [second, foreign, outsideColor] },
    final: { appStillOwned: true, foreignAdopted: 0, outsideColor },
  })
})
