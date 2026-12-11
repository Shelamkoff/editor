import assert from 'node:assert/strict'
import test from 'node:test'
import { runStaticFixture } from './static-fixture.mjs'

test('createEditor historyMaxBytes retains the latest whole edit for undo and redo', async t => {
  const result = await runStaticFixture(t, new URL('./history-budget-fixture.js', import.meta.url))
  assert.deepEqual(result, {
    afterEdits: 'C',
    undo: [true, 'B'],
    undoAtLimit: [false, 'B'],
    redo: [true, 'C'],
    redoAtEnd: [false, 'C'],
  })
})
