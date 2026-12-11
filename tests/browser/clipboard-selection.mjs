import assert from 'node:assert/strict'
import { access, copyFile } from 'node:fs/promises'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import test from 'node:test'
import { runStaticFixture } from './static-fixture.mjs'

test('installed Core replaces a whole-block selection in document order and Undo restores it', async t => {
  const consumer = process.cwd()
  await access(join(consumer, 'node_modules/@shelamkoff/rector-core/package.json'))
  const entry = join(consumer, 'clipboard-selection-fixture.js')
  await copyFile(new URL('./clipboard-selection-fixture.js', import.meta.url), entry)
  const result = await runStaticFixture(t, pathToFileURL(entry))

  const block = (id, text) => ({ id, type: 'text', dataVersion: 1, data: { text } })
  const before = block('before', 'Before')
  const after = block('after', 'After')
  const original = [before, block('first', 'First selected'), block('second', 'Second selected'), after]

  assert.equal(result.fixtureError, undefined)
  assert.deepEqual(result.selected, ['first', 'second'])
  assert.equal(result.canUndoBeforePaste, false)
  assert.equal(result.pastePrevented, true)
  const replacementId = result.pasted[1]?.id
  assert.ok(replacementId && !original.some(record => record.id === replacementId))
  assert.deepEqual(result.pasted, [before, block(replacementId, 'Replacement'), after])
  assert.equal(result.undo, true)
  assert.deepEqual(result.restored, original)
  assert.equal(result.canUndoAfterUndo, false)
})
