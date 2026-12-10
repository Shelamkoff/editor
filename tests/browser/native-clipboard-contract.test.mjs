import test from 'node:test'
import assert from 'node:assert/strict'
import { Buffer } from 'node:buffer'
import { assertClipboardEvent, assertRectorHtmlCarrier, assertRectorRichTextExport, assertStandardHtmlOnly } from './native-clipboard-contract.mjs'

function htmlWitness(fragment, presentation) {
  const value = Buffer.from(fragment, 'utf8').toString('base64')
  return { html: '<span data-rector-clipboard="' + value + '"></span>' + presentation, carriers: [{ valid: true, value }] }
}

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

test('rich-text export evidence rejects stale, malformed or missing canonical fragment data', () => {
  const html = '<b>Alpha</b> Bravo'
  const fragment = '{"version":2,"parts":[{"kind":"rich-text","html":"<b>Alpha</b> Bravo"}]}'
  const event = { formats: ['text/plain', 'text/html', 'application/x-rector-fragment'],
    ...htmlWitness(fragment, html), fragment }
  assert.doesNotThrow(() => assertRectorRichTextExport(event, html))
  for (const invalid of [
    { ...event, formats: ['text/plain', 'text/html'] },
    { ...event, html: '' }, { ...event, fragment: '' }, { ...event, fragment: '{' },
    { ...event, fragment: '{"version":1,"parts":[{"kind":"rich-text","html":"<b>Alpha</b> Bravo"}]}' },
    { ...event, fragment: '{"version":2,"parts":[{"kind":"rich-text","html":"Alpha Bravo"}]}' },
    { ...event, fragment: '{"version":2,"parts":[{"kind":"rich-text","html":"<b>Alpha</b> Bravo","id":"source"}]}' },
  ]) assert.throws(() => assertRectorRichTextExport(invalid, html))
})

test('standard HTML-only transfer evidence cannot be satisfied by a private clipboard fragment', () => {
  const event = { formats: ['text/plain', 'text/html'], html: '<b>External</b>', fragment: '', carriers: [] }
  assert.doesNotThrow(() => assertStandardHtmlOnly(event))
  for (const invalid of [
    { ...event, formats: ['text/plain'] }, { ...event, html: '' },
    { ...event, formats: [...event.formats, 'application/x-rector-fragment'] },
    { ...event, fragment: '{"version":2,"parts":[]}' }, { ...event, fragment: null },
    { ...event, ...htmlWitness('{"version":2,"parts":[]}', '<b>External</b>') },
  ]) assert.throws(() => assertStandardHtmlOnly(invalid))
})

test('source-side HTML export preserves authored formatting independently of the private format', () => {
  const html = '<b>Alpha</b> Bravo'
  const options = { standardHtml: html }
  const fragment = '{"version":2,"parts":[{"kind":"rich-text","html":"<b>Alpha</b> Bravo"}]}'
  const event = { formats: ['text/plain', 'text/html', 'application/x-rector-fragment'],
    ...htmlWitness(fragment, html), fragment }
  assert.doesNotThrow(() => assertRectorRichTextExport(event, html, options))
  for (const incorrectHtml of ['Alpha Bravo', '<i>Alpha</i> Bravo', '<b>Other</b> Bravo', '<b>Alpha Bravo</b>']) {
    assert.throws(() => assertRectorRichTextExport({ ...event, ...htmlWitness(fragment, incorrectHtml) }, html, options),
      /Standard HTML clipboard representation differed from the authored selection/)
  }
  // Native paste can wrap HTML in transport-specific markup. The exact
  // source-side serialization check is not a requirement on the OS transport.
  assert.doesNotThrow(() => assertRectorRichTextExport({ ...event, html: '<div>' + event.html + '</div>' }, html))
})

test('HTML carrier evidence independently rejects missing, duplicate and corrupted canonical data', () => {
  const fragment = '{"version":2,"parts":[{"kind":"rich-text","html":"<b>Alpha</b> Bravo"}]}'
  const expected = JSON.parse(fragment)
  const event = { formats: ['text/plain', 'text/html'], ...htmlWitness(fragment, '<b>Alpha</b> Bravo') }
  assert.doesNotThrow(() => assertRectorHtmlCarrier(event, expected, { standardHtml: '<b>Alpha</b> Bravo' }))
  for (const invalid of [
    { ...event, carriers: [] },
    { ...event, carriers: [...event.carriers, ...event.carriers] },
    { ...event, carriers: [{ ...event.carriers[0], valid: false }] },
    { ...event, carriers: [{ valid: true, value: '%%%' }] },
    { ...event, ...htmlWitness('{"version":2,"parts":[{"kind":"rich-text","html":"Wrong"}]}', '<b>Alpha</b> Bravo') },
  ]) assert.throws(() => assertRectorHtmlCarrier(invalid, expected))
})
