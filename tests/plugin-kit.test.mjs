import test from 'node:test'
import assert from 'node:assert/strict'
import * as kit from '@shelamkoff/rector-model/plugin-kit'

test('plugin-kit exposes sanitised HTML and rich-text utilities without trusted HTML sinks', () => {
  for (const key of ['sanitizeHtml', 'setSanitizedHtml', 'insertSanitizedHtml',
    'canonicalizeRichText', 'normalizeRichText', 'setSafeUrlAttribute']) {
    assert.equal(typeof kit[key], 'function', key)
  }
  for (const key of ['setTrustedHtml', 'insertTrustedHtml']) {
    assert.equal(Object.hasOwn(kit, key), false, key)
  }
})
