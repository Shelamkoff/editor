import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { access, copyFile, mkdir, mkdtemp } from 'node:fs/promises'
import { join } from 'node:path'
import test from 'node:test'
import { build } from 'vite'
import { connectToChromiumPage } from './chromium-debugging.mjs'
import { findChrome } from './environment.mjs'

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
  const profile = join(directory, 'native-insertion-profile')
  await mkdir(profile)
  const pageUrl = 'about:blank'
  const browser = spawn(findChrome(), [
    '--headless', '--disable-gpu', '--no-first-run', '--no-default-browser-check',
    '--disable-background-networking', '--remote-debugging-address=127.0.0.1',
    '--remote-debugging-port=0', '--user-data-dir=' + profile, pageUrl,
  ], { stdio: 'ignore', windowsHide: true })
  let debuggerPage
  try {
    await once(browser, 'spawn')
    debuggerPage = await connectToChromiumPage(profile, browser, pageUrl)
    const { frameTree } = await debuggerPage.send('Page.getFrameTree')
    await debuggerPage.send('Page.setDocumentContent', {
      frameId: frameTree.frame.id,
      html: '<!doctype html><meta charset="utf-8"><base href="file:///"><div id="editor"></div>',
    })
    await debuggerPage.evaluate(script.code + '\n//# sourceURL=rector-installed-fixture.js')
    const before = await debuggerPage.evaluate('nativeInsertionFixture.prepare()')
    await observe(debuggerPage, before)
  } finally {
    debuggerPage?.close()
    if (browser.pid && browser.exitCode === null && browser.signalCode === null) {
      const exited = once(browser, 'exit', { signal: AbortSignal.timeout(5000) })
      browser.kill()
      await exited
    }
  }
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
