import assert from 'node:assert/strict'
import test from 'node:test'
import { runStaticFixture } from './static-fixture.mjs'

test('createEditor checks native inline paste RegExp identity before reading pattern properties', async t => {
  const result = await runStaticFixture(t, new URL('./inline-paste-pattern-fixture.js', import.meta.url))
  const error = { name: 'TypeError', message: 'Inline paste patterns must be RegExp values' }
  assert.deepEqual(result, {
    local: { error: null, setups: 1, reads: { source: 1, flags: 1 } },
    foreign: { error: null, setups: 1, reads: { source: 1, flags: 1 } },
    foreignIsLocal: false,
    prototypeObject: { error, setups: 0 },
    forged: { error, setups: 0, reads: { source: 0, flags: 0 } },
    ordinary: { error, setups: 0, reads: { source: 0, flags: 0 } },
  })
})
