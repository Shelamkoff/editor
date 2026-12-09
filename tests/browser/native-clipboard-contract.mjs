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
