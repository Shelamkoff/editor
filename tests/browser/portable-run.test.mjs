import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { ordinaryBrowserPages, trustedTypesPages, portableBrowserPages } from './ordinary-pages.mjs'
import { validatePortableResult } from './portable-result.mjs'

test('portable inventory partitions every ordinary page without dropping Chromium fixtures', async () => {
  assert.equal(new Set(ordinaryBrowserPages).size, ordinaryBrowserPages.length)
  assert.ok(portableBrowserPages.includes('roundtrip.html'))
  assert.ok(portableBrowserPages.includes('lifecycle.html'))
  assert.ok(portableBrowserPages.includes('security.html'))
  assert.ok(portableBrowserPages.includes('public-snapshots.html'))
  assert.equal(portableBrowserPages.length + trustedTypesPages.length, ordinaryBrowserPages.length)
  for (const page of ordinaryBrowserPages) {
    const html = await readFile(new URL(page, import.meta.url), 'utf8')
    assert.equal(trustedTypesPages.includes(page), html.includes('require-trusted-types-for'), page)
    assert.equal(portableBrowserPages.includes(page), !trustedTypesPages.includes(page), page)
  }
})

test('portable result refuses missing, empty, failed and contradictory fixture reports', () => {
  for (const [status, summary] of [['running', 'running'], ['fail', 'failure'], ['pass', ''], ['pass', null],
    ['pass', 'running'], ['pass', '[]'], ['pass', '[{"status":"FAIL"}]'], ['pass', '{"correct":false}']]) {
    assert.throws(() => validatePortableResult(status, summary))
  }
  for (const summary of ['[{"status":"PASS"}]', '{"plugins":21}', '{"correct":true}', 'completed']) {
    assert.doesNotThrow(() => validatePortableResult('pass', summary))
  }
})
