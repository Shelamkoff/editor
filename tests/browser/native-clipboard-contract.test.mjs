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

test('native transport diagnosis distinguishes a missing custom format from a complete transfer', async () => {
  const { inspectClipboardTransport } = await import('./native-clipboard-contract.mjs')
  const payload = { text: 'Independent clipboard witness', html: '<b>Independent clipboard witness</b>', fragment: '{"witness":"independent"}' }
  const copied = { ...payload, type: 'copy', target: 'probe-source', trusted: true, prevented: true }
  const pasted = { ...payload, type: 'paste', target: 'probe-destination', trusted: true, prevented: false }
  assert.equal(inspectClipboardTransport([copied, pasted], payload).customMime, 'preserved')
  assert.equal(inspectClipboardTransport([copied, { ...pasted, fragment: '' }], payload).customMime, 'stripped')
  assert.equal(inspectClipboardTransport([copied, { ...pasted, fragment: 'different' }], payload).customMime, 'altered')
  for (const events of [[copied], [copied, { ...pasted, trusted: false }],
    [copied, { ...pasted, text: 'stale clipboard' }], [copied, { ...pasted, html: '' }],
    [{ ...copied, fragment: '' }, pasted], [copied, { ...pasted, fragment: null }]]) {
    assert.throws(() => inspectClipboardTransport(events, payload))
  }
})
