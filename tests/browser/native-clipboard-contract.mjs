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

/** Check the canonical wire payload against an independent authored literal,
 * not by encoding it with the same production codec under test. The simple
 * authored copy/cut fixture also supplies its independent standard HTML
 * expectation; native paste can add transport-specific wrappers. */
export function assertRectorRichTextExport(event, html, { standardHtml } = {}) {
  assert.ok(Array.isArray(event.formats), 'Clipboard format inventory is unavailable')
  for (const format of ['text/plain', 'text/html', 'application/x-rector-fragment']) {
    assert.ok(event.formats.includes(format), 'Missing clipboard format: ' + format)
  }
  assert.ok(typeof event.html === 'string' && event.html.trim(), 'Standard HTML clipboard representation was missing')
  if (standardHtml !== undefined) {
    assert.equal(event.html, standardHtml, 'Standard HTML clipboard representation differed from the authored selection')
  }
  assert.deepEqual(JSON.parse(event.fragment), { version: 2, parts: [{ kind: 'rich-text', html }] },
    'Private fragment did not describe the actual authored rich text')
}

/** A real HTML fallback test must prove that the private path was absent. */
export function assertStandardHtmlOnly(event) {
  assert.ok(Array.isArray(event.formats) && event.formats.includes('text/plain') && event.formats.includes('text/html'),
    'Standard HTML and plain text must both be available')
  assert.ok(!event.formats.includes('application/x-rector-fragment'), 'Unexpected private format can bypass HTML import')
  assert.equal(event.fragment, '', 'Standard HTML case must not carry a private fragment')
  assert.ok(typeof event.html === 'string' && event.html.trim(), 'Standard HTML payload is missing')
}
