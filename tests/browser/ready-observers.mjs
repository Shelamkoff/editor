import assert from 'node:assert/strict'
import test from 'node:test'
import { runStaticFixture } from './static-fixture.mjs'

test('observer failures leave the active ready delivery and onReady intact', async t => {
  const result = await runStaticFixture(t, new URL('./ready-observers-fixture.js', import.meta.url))
  assert.deepEqual(result, {
    events: ['first', 'throwing', 'rejecting', 'selected before unsubscribe', 'last', 'onReady'],
    diagnostics: [
      { code: 'command.failed', operation: 'event:editor:ready', errorName: 'Error', frozen: true },
      { code: 'command.failed', operation: 'event:editor:ready', errorName: 'UnknownError', frozen: true },
    ],
    ready: true,
  })
})
