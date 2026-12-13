import assert from 'node:assert/strict'
import { access, copyFile, mkdtemp } from 'node:fs/promises'
import { join } from 'node:path'
import test from 'node:test'
import { build } from 'vite'
import { withChromiumFixture } from './chromium-debugging.mjs'

async function withInstalledEditor(observe) {
  const consumer = process.cwd()
  await access(join(consumer, 'node_modules/@shelamkoff/rector-core/package.json'))
  const directory = await mkdtemp(join(consumer, 'native-browser-'))
  const entry = join(directory, 'native-insertion-fixture.js')
  await copyFile(new URL('./native-insertion-fixture.js', import.meta.url), entry)
  const bundle = await build({
    configFile: false,
    root: consumer,
    publicDir: false,
    logLevel: 'silent',
    build: {
      write: false,
      minify: false,
      lib: { entry, formats: ['iife'], name: 'RectorNativeInsertion' },
    },
  })
  const script = [bundle].flat().flatMap(result => result.output)
    .find(asset => asset.type === 'chunk' && asset.isEntry)
  assert.ok(script, 'The fixture bundle must contain an entry script')
  await withChromiumFixture(join(directory, 'profile'), script.code, async page => {
    const before = await page.evaluate('nativeInsertionFixture.prepare()')
    await observe(page, before)
  })
}

test('installed Core saves one trusted browser insertion and replays it', async () => {
  await withInstalledEditor(async (debuggerPage, before) => {
    assert.deepEqual(before, { text: 'AB', history: [false, false] })
    await debuggerPage.send('Input.insertText', { text: 'X' })
    const result = await debuggerPage.evaluate('nativeInsertionFixture.finish()')
    assert.deepEqual(result.events, [
      { type: 'beforeinput', trusted: true, inputType: 'insertText', data: 'X' },
      { type: 'input', trusted: true, inputType: 'insertText', data: 'X' },
    ])
    assert.deepEqual(result.afterInput, { text: 'AXB', history: [true, false] })
    assert.deepEqual(result.afterUndo, { undone: true, text: 'AB', history: [false, true] })
    assert.deepEqual(result.afterRedo, { redone: true, text: 'AXB', history: [true, false] })
  })
})

test('retyping selected text preserves the exact block and leaves history empty', async () => {
  await withInstalledEditor(async page => {
    const before = await page.evaluate('nativeInsertionFixture.block()')
    await page.evaluate('nativeInsertionFixture.selectFirstCharacter()')
    await page.send('Input.insertText', { text: 'A' })
    const after = await page.evaluate('nativeInsertionFixture.block()')
    const result = await page.evaluate('nativeInsertionFixture.finish()')
    assert.ok(result.events.some(event => event.type === 'input' && event.trusted && event.data === 'A'))
    assert.deepEqual(after, before)
    assert.deepEqual(result.afterInput.history, [false, false])
  })
})

test('installed Core commits one browser IME composition and restores it through history', async () => {
  await withInstalledEditor(async (page, before) => {
    assert.deepEqual(before, { text: 'AB', history: [false, false] })
    for (const text of ['に', '日本']) {
      await page.send('Input.dispatchKeyEvent', {
        type: 'rawKeyDown', key: 'Process', windowsVirtualKeyCode: 229,
      })
      await page.send('Input.imeSetComposition', {
        text, selectionStart: text.length, selectionEnd: text.length,
      })
      await page.send('Input.dispatchKeyEvent', {
        type: 'keyUp', key: 'Process', windowsVirtualKeyCode: 229,
      })
      const preedit = await page.evaluate('new Promise(resolve => requestAnimationFrame(() => resolve(nativeInsertionFixture.snapshot())))')
      assert.deepEqual(preedit, { text: 'AB', history: [false, false], visible: 'A' + text + 'B' })
    }
    await page.send('Input.insertText', { text: '日本' })
    const result = await page.evaluate('nativeInsertionFixture.finish()')
    const starts = result.compositions.filter(event => event.type === 'compositionstart')
    const updates = result.compositions.filter(event => event.type === 'compositionupdate')
    const ends = result.compositions.filter(event => event.type === 'compositionend')
    assert.deepEqual(starts.map(event => event.trusted), [true])
    assert.ok(updates.some(event => event.trusted && event.data === '日本'))
    assert.deepEqual(ends.map(event => event.data), ['日本'])
    assert.deepEqual(result.afterInput, { text: 'A日本B', history: [true, false] })
    assert.deepEqual(result.afterUndo, { undone: true, text: 'AB', history: [false, true] })
    assert.deepEqual(result.afterRedo, { redone: true, text: 'A日本B', history: [true, false] })
  })
})

test('installed Core leaves history intact when the host cancels historyUndo beforeinput', async () => {
  await withInstalledEditor(async (page, before) => {
    assert.deepEqual(before, { text: 'AB', history: [false, false] })
    await page.send('Input.insertText', { text: 'X' })
    const cancelled = await page.evaluate('nativeInsertionFixture.cancelNativeUndo()')
    assert.deepEqual(cancelled, { dispatched: false, defaultPrevented: true })
    const result = await page.evaluate('nativeInsertionFixture.finish()')
    assert.deepEqual(result.afterInput, { text: 'AXB', history: [true, false] })
    assert.deepEqual(result.afterUndo, { undone: true, text: 'AB', history: [false, true] })
    assert.deepEqual(result.afterRedo, { redone: true, text: 'AXB', history: [true, false] })
  })
})
