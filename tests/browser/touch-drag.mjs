import assert from 'node:assert/strict'
import { mkdtemp, realpath, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { basename, dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import test from 'node:test'
import { build } from 'vite'
import { withChromiumFixture } from './chromium-debugging.mjs'
import { editorRoot } from './environment.mjs'

test('a touch drag on a scrollable page reorders blocks with one Undo', async t => {
  const parent = await realpath(tmpdir())
  const directory = await mkdtemp(join(parent, 'rector-touch-drag-'))
  t.after(async () => {
    const resolved = await realpath(directory)
    assert.equal(dirname(resolved), parent)
    assert.match(basename(resolved), /^rector-touch-drag-/)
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
        entry: fileURLToPath(new URL('./touch-drag-fixture.js', import.meta.url)),
        formats: ['iife'],
        name: 'RectorTouchDrag',
      },
    },
  })
  const script = [bundle].flat().flatMap(result => result.output)
    .find(asset => asset.type === 'chunk' && asset.isEntry)
  assert.ok(script, 'The fixture bundle must contain an entry script')
  await withChromiumFixture(join(directory, 'profile'), script.code, async page => {
    await page.send('Emulation.setDeviceMetricsOverride', {
      width: 760, height: 360, deviceScaleFactor: 1, mobile: false,
    })
    await page.send('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 1 })
    const before = await page.evaluate('touchDragFixture.prepare()')
    assert.equal(before.scrollable, true)
    assert.equal(before.hit, true)
    assert.deepEqual(before.order, ['A', 'B', 'C', 'D'])

    await page.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [before.start] })
    await page.send('Input.dispatchTouchEvent', {
      type: 'touchMove', touchPoints: [{ x: before.start.x, y: before.start.y + 25 }],
    })
    await page.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [before.drop] })
    assert.deepEqual(await page.evaluate('touchDragFixture.order()'), ['A', 'B', 'C', 'D'])
    await page.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] })

    const result = await page.evaluate('touchDragFixture.finish()')
    assert.deepEqual(result.after, {
      order: ['B', 'C', 'A', 'D'], currentId: 'A', focus: 'A', canUndo: true, commits: ['block.move'],
    }, 'The drag must commit on release. Pointer events: ' + JSON.stringify(result.pointers))
    assert.deepEqual(result.pointers, [{ type: 'pointerup', trusted: true, pointerType: 'touch' }])
    assert.equal(result.undone, true)
    assert.deepEqual(result.afterUndo, ['A', 'B', 'C', 'D'])
    assert.equal(result.redone, true)
    assert.deepEqual(result.afterRedo, ['B', 'C', 'A', 'D'])
  })
})