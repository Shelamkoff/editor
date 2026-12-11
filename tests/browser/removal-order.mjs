import assert from 'node:assert/strict'
import test from 'node:test'
import { runStaticFixture } from './static-fixture.mjs'

test('compound removal collapses the original block slots in document order', async t => {
  const result = await runStaticFixture(t, new URL('./removal-order-fixture.js', import.meta.url))
  assert.deepEqual(result, {
    afterRemoval: {
      document: ['a', 'c', 'e'],
      rendered: ['A', 'spacer:30px', 'C', 'spacer:50px', 'E'],
      canUndo: true,
    },
    undone: true,
    afterUndo: {
      document: ['a', 'b', 'c', 'd', 'e'],
      rendered: ['A', 'B', 'C', 'D', 'E'],
      canUndo: false,
    },
  })
})
