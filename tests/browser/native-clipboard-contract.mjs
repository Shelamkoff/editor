import assert from 'node:assert/strict'
import { Buffer } from 'node:buffer'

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

/** Inspect the actual HTML carrier against an independent literal fragment.
 * Source HTML must also preserve the ordinary presentation exactly. */
export function assertRectorHtmlCarrier(event, expected, { standardHtml } = {}) {
  assert.ok(Array.isArray(event.formats) && event.formats.includes('text/html'), 'HTML format is missing')
  assert.ok(typeof event.html === 'string' && event.html.trim(), 'Standard HTML clipboard representation was missing')
  assert.ok(Array.isArray(event.carriers) && event.carriers.length === 1, 'Expected exactly one HTML clipboard carrier')
  const carrier = event.carriers[0]
  assert.equal(carrier.valid, true, 'HTML clipboard carrier is not an empty HTML span')
  assert.ok(typeof carrier.value === 'string' && carrier.value, 'HTML clipboard carrier has no payload')
  const bytes = Buffer.from(carrier.value, 'base64')
  assert.equal(bytes.toString('base64'), carrier.value, 'Invalid HTML clipboard base64')
  assert.deepEqual(JSON.parse(bytes.toString('utf8')), expected, 'HTML clipboard carrier did not describe the authored fragment')
  if (standardHtml !== undefined) {
    assert.equal(event.html, '<span data-rector-clipboard="' + carrier.value + '"></span>' + standardHtml,
      'Standard HTML clipboard representation differed from the authored selection')
  }
}

/** Check the canonical private wire payload independently of the HTML carrier. */
export function assertRectorRichTextExport(event, html, { standardHtml } = {}) {
  assert.ok(Array.isArray(event.formats), 'Clipboard format inventory is unavailable')
  for (const format of ['text/plain', 'text/html', 'application/x-rector-fragment']) {
    assert.ok(event.formats.includes(format), 'Missing clipboard format: ' + format)
  }
  const expected = { version: 2, parts: [{ kind: 'rich-text', html }] }
  assert.deepEqual(JSON.parse(event.fragment), expected, 'Private fragment did not describe the actual authored rich text')
  assertRectorHtmlCarrier(event, expected, { standardHtml })
}

/** A real HTML fallback test must prove that the private path was absent. */
export function assertStandardHtmlOnly(event) {
  assert.ok(Array.isArray(event.formats) && event.formats.includes('text/plain') && event.formats.includes('text/html'),
    'Standard HTML and plain text must both be available')
  assert.ok(!event.formats.includes('application/x-rector-fragment'), 'Unexpected private format can bypass HTML import')
  assert.equal(event.fragment, '', 'Standard HTML case must not carry a private fragment')
  assert.deepEqual(event.carriers, [], 'Standard external HTML must not carry a canonical fragment')
  assert.ok(typeof event.html === 'string' && event.html.trim(), 'Standard HTML payload is missing')
}
