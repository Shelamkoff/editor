import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { mkdtemp, realpath, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { basename, dirname, join } from 'node:path'
import test from 'node:test'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { promisify } from 'node:util'
import { build } from 'vite'
import { editorRoot, findChrome } from './environment.mjs'

const runBrowser = promisify(execFile)

test('createEditor historyMaxBytes retains the latest whole edit for undo and redo', async t => {
  const parent = await realpath(tmpdir())
  const directory = await mkdtemp(join(parent, 'rector-history-browser-'))
  t.after(async () => {
    const resolved = await realpath(directory)
    assert.equal(dirname(resolved), parent)
    assert.match(basename(resolved), /^rector-history-browser-/)
    await rm(resolved, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 })
  })

  // Bundle the public source entry with the fixture so a local HTML page
  // can run it as a classic script without a server or external downloads.
  const bundle = await build({
    configFile: false,
    root: fileURLToPath(editorRoot),
    publicDir: false,
    logLevel: 'silent',
    build: {
      write: false,
      minify: false,
      lib: {
        entry: fileURLToPath(new URL('./history-budget-fixture.js', import.meta.url)),
        formats: ['iife'],
        name: 'RectorHistoryFixture',
      },
    },
  })
  const script = [bundle].flat().flatMap(result => result.output)
    .find(asset => asset.type === 'chunk' && asset.isEntry)
  assert.ok(script, 'The fixture bundle must contain an entry script')
  await writeFile(join(directory, 'fixture.js'), script.code)
  const page = join(directory, 'fixture.html')
  await writeFile(page,
    '<!doctype html><meta charset="utf-8"><div id="editor"></div><output id="result"></output>' +
    '<script src="./fixture.js"></script>',
  )

  const { stdout } = await runBrowser(findChrome(), [
    '--headless', '--disable-gpu', '--no-first-run', '--no-default-browser-check',
    '--disable-background-networking', '--user-data-dir=' + join(directory, 'profile'),
    '--dump-dom', pathToFileURL(page).href,
  ], { encoding: 'utf8', timeout: 30000, windowsHide: true })
  const result = /<output id="result">([^<]+)<\/output>/.exec(stdout)
  assert.ok(result, 'The Chromium fixture must finish and report the observed history')
  assert.deepEqual(JSON.parse(result[1]), {
    afterEdits: 'C',
    undo: [true, 'B'],
    undoAtLimit: [false, 'B'],
    redo: [true, 'C'],
    redoAtEnd: [false, 'C'],
  })
})
