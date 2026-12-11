import assert from 'node:assert/strict'
import { mkdtemp, realpath, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { basename, dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import test from 'node:test'
import { build } from 'vite'
import { withChromiumFixture } from './chromium-debugging.mjs'
import { editorRoot } from './environment.mjs'

test('cross-block conversion preserves a linked inline widget when its target would discard it', async t => {
  const parent = await realpath(tmpdir())
  const directory = await mkdtemp(join(parent, 'rector-selection-reference-'))
  t.after(async () => {
    const resolved = await realpath(directory)
    assert.equal(dirname(resolved), parent)
    assert.match(basename(resolved), /^rector-selection-reference-/)
    await rm(resolved, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 })
  })

  const bundle = await build({
    configFile: false,
    root: fileURLToPath(editorRoot),
    publicDir: false,
    logLevel: 'silent',
    build: {
      write: false,
      minify: false,
      lib: {
        entry: fileURLToPath(new URL('./selection-inline-reference-fixture.js', import.meta.url)),
        formats: ['iife'],
        name: 'RectorSelectionInlineReference',
      },
    },
  })
  const script = [bundle].flat().flatMap(result => result.output)
    .find(asset => asset.type === 'chunk' && asset.isEntry)
  assert.ok(script, 'The fixture bundle must contain an entry script')
  await withChromiumFixture(join(directory, 'profile'), script.code, async page => {
    const { start, end } = await page.evaluate('conversionReferenceFixture.prepare()')
    await page.send('Input.dispatchMouseEvent', { type: 'mouseMoved', ...start })
    await page.send('Input.dispatchMouseEvent', { type: 'mousePressed', ...start, button: 'left', buttons: 1, clickCount: 1 })
    await page.send('Input.dispatchMouseEvent', { type: 'mouseMoved', ...end, button: 'left', buttons: 1 })
    await page.send('Input.dispatchMouseEvent', { type: 'mouseReleased', ...end, button: 'left', clickCount: 1 })
    const before = await page.evaluate('conversionReferenceFixture.selected()')
    assert.equal(before.selector?.hit, true, 'Selected content must expose the type picker')
    assert.equal(before.marker, 'Keep this marker')
    assert.match(before.selection, /Middle/)
    assert.equal(before.canUndo, false)
    const click = async point => {
      const { x, y } = point
      await page.send('Input.dispatchMouseEvent', { type: 'mousePressed', x, y, button: 'left', clickCount: 1 })
      await page.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x, y, button: 'left', clickCount: 1 })
    }
    await click(before.selector)
    const target = await page.evaluate('conversionReferenceFixture.target()')
    assert.equal(target?.hit, true, 'A target without widget support must be available to choose')
    await click(target)
    const after = await page.evaluate('conversionReferenceFixture.finish()')
    assert.equal(after.trustedChoice, true)
    assert.deepEqual(after, { blocks: before.blocks, canUndo: false, conversions: [],
      marker: 'Keep this marker', trustedChoice: true })
  })
})