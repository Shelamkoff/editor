import assert from 'node:assert/strict'
import test from 'node:test'
import { runStaticFixture } from './static-fixture.mjs'

test('destroying during editor:ready stops outstanding ready callbacks and releases the holder', async t => {
  const result = await runStaticFixture(t, new URL('./editor-lifecycle-fixture.js', import.meta.url))
  assert.deepEqual(result, {
    events: ['first:ready', 'first:destroyed', 'next:ready', 'next:onReady'],
    readyAfterDestroy: false,
    holderCleared: true,
    remounted: true,
  })
})
