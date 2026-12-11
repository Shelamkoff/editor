import assert from 'node:assert/strict'
import { access, copyFile, mkdtemp } from 'node:fs/promises'
import { join } from 'node:path'
import test from 'node:test'
import { build } from 'vite'
import { withChromiumFixture } from './chromium-debugging.mjs'

test('installed Core keeps a pasted file Blob readable while Undo leaves it only in Redo history', async () => {
  const consumer = process.cwd()
  await access(join(consumer, 'node_modules/@shelamkoff/rector-core/package.json'))
  const directory = await mkdtemp(join(consumer, 'clipboard-media-history-'))
  const entry = join(directory, 'clipboard-media-history-fixture.js')
  await copyFile(new URL('./clipboard-media-history-fixture.js', import.meta.url), entry)
  const bundle = await build({
    configFile: false,
    root: consumer,
    publicDir: false,
    logLevel: 'silent',
    build: { write: false, minify: false, lib: { entry, formats: ['iife'], name: 'RectorClipboardMediaHistory' } },
  })
  const script = [bundle].flat().flatMap(result => result.output)
    .find(asset => asset.type === 'chunk' && asset.isEntry)
  assert.ok(script, 'The fixture bundle must contain an entry script')
  const result = await withChromiumFixture(join(directory, 'profile'), script.code,
    page => page.evaluate('observeMediaHistory()'),
  )

  const contents = 'file from editor paste'
  assert.deepEqual(result, {
    prevented: true,
    commit: { action: 'commit', origin: 'user' },
    savedTypes: ['text', 'media'],
    initial: contents,
    undo: true,
    afterUndo: ['text'],
    redoAvailable: true,
    retainedByRedo: contents,
    redo: true,
    sameAfterRedo: true,
    restored: contents,
    secondUndo: true,
    branchText: 'Independent edit',
    canRedoAfterBranch: false,
    inaccessibleAfterBranch: true,
  })
})
