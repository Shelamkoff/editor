import assert from 'node:assert/strict'
import { mkdtemp, realpath, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { basename, dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import test from 'node:test'
import { build } from 'vite'
import { withChromiumFixture } from './chromium-debugging.mjs'
import { editorRoot } from './environment.mjs'

test('the desktop block toolbar leaves author controls clickable at the viewport edge', async t => {
  const parent = await realpath(tmpdir())
  const profile = await mkdtemp(join(parent, 'rector-toolbar-gutter-'))
  t.after(async () => {
    const target = await realpath(profile)
    assert.equal(dirname(target), parent)
    assert.match(basename(target), /^rector-toolbar-gutter-/)
    await rm(target, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 })
  })
  const bundle = await build({
    configFile: false,
    root: fileURLToPath(editorRoot),
    publicDir: false,
    logLevel: 'silent',
    build: {
      write: false,
      lib: {
        entry: fileURLToPath(new URL('./toolbar-viewport-gutter-fixture.js', import.meta.url)),
        formats: ['iife'],
        name: 'RectorToolbarGutter',
      },
    },
  })
  const entry = [bundle].flat().flatMap(result => result.output)
    .find(asset => asset.type === 'chunk' && asset.isEntry)
  assert.ok(entry)
  await withChromiumFixture(profile, entry.code, async page => {
    await page.send('Emulation.setDeviceMetricsOverride', {
      width: 1100, height: 900, deviceScaleFactor: 1, mobile: false,
    })
    for (const width of ['760px', '100%']) {
      const hover = await page.evaluate('toolbarGutter.prepare(' + JSON.stringify(width) + ')')
      await page.send('Input.dispatchMouseEvent', { type: 'mouseMoved', ...hover })
      const before = await page.evaluate('toolbarGutter.action()')
      assert.equal(before.toolbarVisible, true, 'A visible toolbar is required')
      assert.equal(before.hitsPreview, true, width + ' holder intercepted by ' + before.interceptedBy)
      await page.send('Input.dispatchMouseEvent', { type: 'mousePressed', button: 'left', clickCount: 1, ...before.position })
      await page.send('Input.dispatchMouseEvent', { type: 'mouseReleased', button: 'left', clickCount: 1, ...before.position })
      assert.equal(await page.evaluate('toolbarGutter.readClicks()'), 1)
    }
    await page.evaluate('toolbarGutter.dispose()')
  })
})
