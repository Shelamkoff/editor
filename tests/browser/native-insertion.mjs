import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { access, copyFile, mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import test from 'node:test'
import { build } from 'vite'
import { connectToChromiumPage } from './chromium-debugging.mjs'
import { findChrome } from './environment.mjs'

test('installed Core saves one trusted browser insertion and replays it', async () => {
  const consumer = process.cwd()
  await access(join(consumer, 'node_modules/@shelamkoff/rector-core/package.json'))
  const entry = join(consumer, 'native-insertion-fixture.js')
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
  await writeFile(join(consumer, 'native-insertion.js'), script.code)
  const page = join(consumer, 'native-insertion.html')
  await writeFile(page,
    '<!doctype html><meta charset="utf-8"><div id="editor"></div><script src="./native-insertion.js"></script>',
  )

  const profile = join(consumer, 'native-insertion-profile')
  await mkdir(profile)
  const pageUrl = pathToFileURL(page).href
  const browser = spawn(findChrome(), [
    '--headless', '--disable-gpu', '--no-first-run', '--no-default-browser-check',
    '--disable-background-networking', '--remote-debugging-address=127.0.0.1',
    '--remote-debugging-port=0', '--user-data-dir=' + profile, pageUrl,
  ], { stdio: 'ignore', windowsHide: true })
  let debuggerPage
  try {
    await once(browser, 'spawn')
    debuggerPage = await connectToChromiumPage(profile, browser, pageUrl)
    const before = await debuggerPage.evaluate(
      '(async () => { if (document.readyState !== "complete") await new Promise(resolve => ' +
      'window.addEventListener("load", resolve, { once: true })); return nativeInsertionFixture.prepare() })()',
    )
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
  } finally {
    debuggerPage?.close()
    if (browser.pid && browser.exitCode === null && browser.signalCode === null) {
      const exited = once(browser, 'exit', { signal: AbortSignal.timeout(5000) })
      browser.kill()
      await exited
    }
  }
})
