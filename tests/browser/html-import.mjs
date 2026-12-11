import assert from 'node:assert/strict'
import { access, copyFile } from 'node:fs/promises'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import test from 'node:test'
import { runStaticFixture } from './static-fixture.mjs'

test('installed Core imports formatted HTML and a nested quote in one undoable Paste', async t => {
  const consumer = process.cwd()
  await access(join(consumer, 'node_modules/@shelamkoff/rector-core/package.json'))
  const entry = join(consumer, 'html-import-fixture.js')
  await copyFile(new URL('./html-import-fixture.js', import.meta.url), entry)
  const result = await runStaticFixture(t, pathToFileURL(entry))

  const sibling = { type: 'text', content: ['Sibling'] }
  const lead = ['L', ['b', 'Lead'], 'R']
  const quote = [['i', 'Excerpt']]
  assert.deepEqual(result, {
    selected: 'old',
    formats: ['text/html', 'text/plain'],
    pastePrevented: true,
    pasted: [{ type: 'text', content: lead }, { type: 'quote', content: quote }, sibling],
    live: [['p', ...lead], ['blockquote', ...quote], ['p', 'Sibling']],
    undo: true,
    restored: [{ type: 'text', content: ['LoldR'] }, sibling],
    canUndoAfterUndo: false,
  })
})
