import assert from 'node:assert/strict'
import { access, copyFile, mkdtemp } from 'node:fs/promises'
import { join } from 'node:path'
import test from 'node:test'
import { build } from 'vite'
import { withChromiumFixture } from './chromium-debugging.mjs'

test('installed Core restores action-panel selection on Escape and retires its obsolete owner', async () => {
  const consumer = process.cwd()
  await access(join(consumer, 'node_modules/@shelamkoff/rector-core/package.json'))
  const directory = await mkdtemp(join(consumer, 'inline-panel-browser-'))
  const entry = join(directory, 'inline-action-panel-fixture.js')
  await copyFile(new URL('./inline-action-panel-fixture.js', import.meta.url), entry)
  const bundle = await build({
    configFile: false,
    root: consumer,
    publicDir: false,
    logLevel: 'silent',
    build: {
      write: false,
      minify: false,
      lib: { entry, formats: ['iife'], name: 'RectorInlineActionPanel' },
    },
  })
  const script = [bundle].flat().flatMap(result => result.output)
    .find(asset => asset.type === 'chunk' && asset.isEntry)
  assert.ok(script, 'The fixture bundle must contain an entry script')

  await withChromiumFixture(join(directory, 'profile'), script.code, async page => {
    const observe = expression => page.evaluate('inlineActionPanelFixture.' + expression)
    const click = async kind => {
      const { x, y } = await observe('buttonPoint(' + JSON.stringify(kind) + ')')
      const mouse = { x, y, button: 'left', clickCount: 1 }
      await page.send('Input.dispatchMouseEvent', { ...mouse, type: 'mousePressed' })
      await page.send('Input.dispatchMouseEvent', { ...mouse, type: 'mouseReleased' })
    }
    const selected = { focused: true, text: 'lph', offsets: [4, 1] }
    assert.deepEqual(await observe('prepare()'), selected)

    await click('toolbar')
    assert.deepEqual(await observe('opened()'), { total: 1, attached: true, focused: true, text: 'lph' })
    const escape = { key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 }
    await page.send('Input.dispatchKeyEvent', { ...escape, type: 'keyDown' })
    await page.send('Input.dispatchKeyEvent', { ...escape, type: 'keyUp' })
    assert.deepEqual(await observe('dismissed()'), {
      panelGone: true,
      escape: { key: 'Escape', trusted: true, handled: true },
      author: selected,
      saved: 'Alpha tail',
      history: [false, false],
    }, 'Escape restores the focused author range without creating history')

    await click('toolbar')
    assert.deepEqual(await observe('opened()'), { total: 2, attached: true, focused: true, text: 'lph' })
    assert.deepEqual(await observe('tryRetiredPanel()'), {
      rangeRetired: true,
      restored: false,
      mutationDenied: true,
      staleWrites: 0,
      retiredDetached: true,
      successorAttached: true,
      successorFocused: true,
    }, 'The retired action panel cannot remove or steal focus from its successor')

    await click('apply')
    assert.deepEqual(await observe('finish()'), {
      applications: [{ trusted: true, text: 'lph' }],
      applied: { text: 'A<b>lph</b>a tail', history: [true, false] },
      undo: { undone: true, text: 'Alpha tail', history: [false, true] },
    })
  })
})
