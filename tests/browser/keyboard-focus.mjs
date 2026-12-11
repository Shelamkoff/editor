import assert from 'node:assert/strict'
import { mkdtemp, realpath, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { basename, dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import test from 'node:test'
import { build } from 'vite'
import { withChromiumFixture } from './chromium-debugging.mjs'
import { editorRoot } from './environment.mjs'

test('boundary arrows keep a newer caret chosen by a current-block observer', async t => {
  const parent = await realpath(tmpdir())
  const directory = await mkdtemp(join(parent, 'rector-keyboard-focus-'))
  t.after(async () => {
    const resolved = await realpath(directory)
    assert.equal(dirname(resolved), parent)
    assert.match(basename(resolved), /^rector-keyboard-focus-/)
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
        entry: fileURLToPath(new URL('./keyboard-focus-fixture.js', import.meta.url)),
        formats: ['iife'],
        name: 'RectorKeyboardFocus',
      },
    },
  })
  const script = [bundle].flat().flatMap(result => result.output)
    .find(asset => asset.type === 'chunk' && asset.isEntry)
  assert.ok(script, 'The fixture bundle must contain an entry script')
  await withChromiumFixture(join(directory, 'profile'), script.code, async debuggerPage => {
    const offsets = {}

    for (const { key, code, id, edge, field, start, caret } of [
      { key: 'ArrowDown', code: 40, id: 'a', edge: 'end', field: 'First', start: 5, caret: 2 },
      { key: 'ArrowUp', code: 38, id: 'c', edge: 'start', field: 'Last', start: 0, caret: 4 },
    ]) {
      const args = [id, edge, caret].map(value => JSON.stringify(value)).join(',')
      assert.deepEqual(await debuggerPage.evaluate('keyboardFocusFixture.prepare(' + args + ')'),
        { currentId: id, field, offsets: [start, start] })
      const keyEvent = { key, code: key, windowsVirtualKeyCode: code }
      await debuggerPage.send('Input.dispatchKeyEvent', { type: 'keyDown', ...keyEvent })
      await debuggerPage.send('Input.dispatchKeyEvent', { type: 'keyUp', ...keyEvent })
      const result = await debuggerPage.evaluate('keyboardFocusFixture.result()')
      assert.deepEqual(result.observedKey, { key, trusted: true, handled: true })
      assert.deepEqual(result.accepted, [true])
      assert.equal(result.currentId, 'b')
      assert.equal(result.field, 'Middle')
      offsets[key] = result.offsets
      assert.deepEqual(result.blocks, ['First', 'Middle', 'Last'])
      assert.equal(result.canUndo, false)
    }
    await debuggerPage.evaluate('keyboardFocusFixture.destroy()')
    assert.deepEqual(offsets, { ArrowDown: [2, 2], ArrowUp: [4, 4] }, 'Both arrows must preserve the observer-selected caret')
  })
})
