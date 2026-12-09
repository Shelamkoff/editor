import test from 'node:test'
import assert from 'node:assert/strict'
import { assertClipboardEvent } from './native-clipboard-contract.mjs'

const event = { type: 'paste', target: 'destination', trusted: true, prevented: true, text: 'External text' }
const expected = { type: 'paste', target: 'destination', prevented: true, text: 'External text' }

test('native clipboard evidence requires exactly one trusted event at the intended owner', () => {
  assert.equal(assertClipboardEvent([event], 0, expected), event)
  for (const events of [[], [event, event], [{ ...event, trusted: false }],
    [{ ...event, target: 'source' }], [{ ...event, type: 'copy' }],
    [{ ...event, prevented: false }], [{ ...event, text: 'stale text' }]]) {
    assert.throws(() => assertClipboardEvent(events, 0, expected))
  }
  assert.equal(assertClipboardEvent([{ type: 'copy' }, event], 1, expected), event)
})
