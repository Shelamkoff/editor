import assert from 'node:assert/strict'
import { mkdtemp, realpath, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { basename, dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import test from 'node:test'
import { build } from 'vite'
import { withChromiumFixture } from './chromium-debugging.mjs'
import { editorRoot } from './environment.mjs'

test('Escape leaves replacement text after the Slash query is gone', async t => {
  const parent = await realpath(tmpdir())
  const directory = await mkdtemp(join(parent, 'rector-stale-slash-'))
  t.after(async () => {
    const resolved = await realpath(directory)
    assert.equal(dirname(resolved), parent)
    assert.match(basename(resolved), /^rector-stale-slash-/)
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
        entry: fileURLToPath(new URL('./stale-slash-fixture.js', import.meta.url)),
        formats: ['iife'],
        name: 'RectorStaleSlash',
      },
    },
  })
  const script = [bundle].flat().flatMap(result => result.output)
    .find(asset => asset.type === 'chunk' && asset.isEntry)
  assert.ok(script, 'The fixture bundle must contain an entry script')
  await withChromiumFixture(join(directory, 'profile'), script.code, async debuggerPage => {
    await debuggerPage.evaluate('staleSlashFixture.prepare()')
    await debuggerPage.send('Input.insertText', { text: '/old' })
    assert.deepEqual(await debuggerPage.evaluate('staleSlashFixture.snapshot()'), {
      text: ['/old'], target: 'a', offset: 4, shown: true, entries: ['Old quote'],
    })
    const replacement = await debuggerPage.evaluate('staleSlashFixture.replace()')
    assert.deepEqual(replacement.text, ['keep'])
    assert.equal(replacement.offset, 4)
    const key = { key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 }
    await debuggerPage.send('Input.dispatchKeyEvent', { type: 'keyDown', ...key })
    await debuggerPage.send('Input.dispatchKeyEvent', { type: 'keyUp', ...key })
    const result = await debuggerPage.evaluate('staleSlashFixture.finish()')
    assert.equal(result.trustedEscape, true)
    assert.deepEqual(result, {
      text: ['keep'], target: 'a', offset: 4, shown: false, entries: [], edits: [], trustedEscape: true,
    })
  })
})