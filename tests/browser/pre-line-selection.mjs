import assert from 'node:assert/strict'
import { access, copyFile, mkdtemp } from 'node:fs/promises'
import { join } from 'node:path'
import test from 'node:test'
import { build } from 'vite'
import { withChromiumFixture } from './chromium-debugging.mjs'

test('installed Core preserves spaces and the caret after an authored break in pre-line content', async () => {
  const consumer = process.cwd()
  await access(join(consumer, 'node_modules/@shelamkoff/rector-core/package.json'))
  const directory = await mkdtemp(join(consumer, 'pre-line-browser-'))
  const entry = join(directory, 'pre-line-selection-fixture.js')
  await copyFile(new URL('./pre-line-selection-fixture.js', import.meta.url), entry)
  const bundle = await build({
    configFile: false,
    root: consumer,
    publicDir: false,
    logLevel: 'silent',
    build: {
      write: false,
      minify: false,
      lib: { entry, formats: ['iife'], name: 'RectorPreLineSelection' },
    },
  })
  const script = [bundle].flat().flatMap(result => result.output)
    .find(asset => asset.type === 'chunk' && asset.isEntry)
  assert.ok(script, 'The fixture bundle must contain an entry script')

  await withChromiumFixture(join(directory, 'profile'), script.code, async page => {
    assert.deepEqual(await page.evaluate('preLineSelectionFixture.prepare()'), {
      content: ['A', ['b', ['br']], 'B'],
      whiteSpace: 'pre-line',
      focused: true,
      afterBreak: true,
      collapsed: true,
    })

    const input = ' X  Y'
    await page.send('Input.insertText', { text: input })
    const result = await page.evaluate('preLineSelectionFixture.finish()')
    assert.deepEqual(result.beforeInput, { trusted: true, inputType: 'insertText', data: input })
    const expected = ['A', ['b', ['br'], '\u00a0X\u00a0 Y'], 'B']
    assert.deepEqual(result.live, expected, 'The authored break and visible spaces remain inside the mark')
    assert.deepEqual(result.saved, expected, 'Saving retains the break, the mark, and its visible spaces')
    const beforeCaret = ['A', ['b', ['br'], '\u00a0X\u00a0 Y']]
    assert.deepEqual(result.caret, { anchor: beforeCaret, focus: beforeCaret, collapsed: true })
  })
})
