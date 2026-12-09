import assert from 'node:assert/strict'

/** Validate the observable effect of one physical clipboard action. */
export function assertClipboardEvent(events, previousCount, expected) {
  assert.equal(events.length, previousCount + 1, 'Expected exactly one clipboard event for the native action')
  const event = events[previousCount]
  assert.equal(event.trusted, true, 'Clipboard event was not trusted')
  for (const [key, value] of Object.entries(expected)) {
    assert.deepEqual(event[key], value, `Unexpected clipboard ${key}`)
  }
  return event
}

/** Interpret an independent native transfer; never substitute for the Rector test. */
export function inspectClipboardTransport(events, payload) {
  assertClipboardEvent(events.slice(0, 1), 0, { ...payload, type: 'copy', target: 'probe-source', prevented: true })
  const pasted = assertClipboardEvent(events, 1, { type: 'paste', target: 'probe-destination', prevented: false, text: payload.text })
  assert.ok(typeof pasted.html === 'string' && pasted.html.includes(payload.text), 'Independent native HTML transfer failed')
  assert.equal(typeof pasted.fragment, 'string', 'Custom clipboard format was not observable')
  return { customMime: pasted.fragment === payload.fragment ? 'preserved' : pasted.fragment === '' ? 'stripped' : 'altered' }
}
