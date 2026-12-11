import assert from 'node:assert/strict'
import test from 'node:test'
import { runStaticFixture } from './static-fixture.mjs'

test('failed inline runtime registration revokes its owner before any disposer runs', async t => {
  const result = await runStaticFixture(t, new URL('./extension-setup-rollback-fixture.js', import.meta.url))
  assert.deepEqual(result, {
    failure: {
      name: 'TypeError',
      message: 'Inline definition "incomplete" runtime create must be a function',
    },
    events: ['abort', 'incomplete:true', 'second:true', 'first:true', 'block:true'],
    popupMounted: false,
    popupCleanups: 1,
    holderRestored: true,
    remounted: true,
  })
})
