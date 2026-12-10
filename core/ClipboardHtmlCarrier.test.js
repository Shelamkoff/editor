import test from 'node:test'
import assert from 'node:assert/strict'
import { Buffer } from 'node:buffer'
import { writeClipboardHtmlCarrier, readClipboardHtmlCarrier } from './ClipboardHtmlCarrier.js'

test('standard HTML carries the complete canonical bytes without altering the visible projection', () => {
  const canonical = JSON.stringify({ version: 2, parts: [{ kind: 'rich-text', html: 'Кириллица 日本語 🦎 <b>&"</b>\ud800' }] })
  const presentation = '<b>Visible &amp; text</b>'
  const expected = `<span data-rector-clipboard="${Buffer.from(canonical, 'utf8').toString('base64')}"></span>${presentation}`
  assert.equal(writeClipboardHtmlCarrier(canonical, presentation), expected)
})

test('a large canonical payload is not truncated at encoding chunk boundaries', () => {
  const canonical = JSON.stringify({ version: 2, parts: [{ kind: 'rich-text', html: '🦎'.repeat(40000) }] })
  const expected = `<span data-rector-clipboard="${Buffer.from(canonical, 'utf8').toString('base64')}"></span>`
  assert.equal(writeClipboardHtmlCarrier(canonical, ''), expected)
})

test('ordinary HTML and absent HTML do not require a parser or allocate a carrier', () => {
  const ownerDocument = { createElement() { throw new Error('ordinary HTML must not be parsed twice') } }
  assert.equal(readClipboardHtmlCarrier('<p>Ordinary HTML</p>', ownerDocument), null)
  assert.equal(readClipboardHtmlCarrier('', ownerDocument), null)
})
