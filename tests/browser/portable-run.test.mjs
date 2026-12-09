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

test('page results refuse incomplete, malformed and contradictory reports', () => {
  const invalid = ['', null, 'running', '[]', '[{}]', '[null]', 'null', 'true', '42', '{}',
    '{"failed":1}', 'Error: unresolved browser failure', 'completed', '[{"status":"PASS"}]',
    '[{"name":"a","status":"FAIL"}]', '[{"name":"a","status":"PASS","error":"late failure"}]',
    '[{"name":"a","status":"PASS"},{"name":"a","status":"PASS"}]',
    '[{"name":"a","status":"PASS","complete":false}]',
    '[{"name":"a","status":"PASS","observations":[{"status":"FAIL"}]}]']
  for (const summary of invalid) assert.throws(() => validatePortableResult('pass', summary), undefined, String(summary))
  const valid = '[{"name":"a","status":"PASS"}]'
  assert.doesNotThrow(() => validatePortableResult('pass', valid))
  assert.throws(() => validatePortableResult('fail', valid))
})

test('terminal reports must account for every scheduled case and uncaught error', () => {
  const summary = '[{"name":"a","status":"PASS"}]'
  const progress = { total: 1, completed: 1, active: null }
  assert.doesNotThrow(() => validatePortableResult('pass', summary, { progress, pageErrors: [] }))
  for (const incomplete of [{ total: 2, completed: 1, active: 'b' }, { total: 2, completed: 2, active: null },
    { total: 1, completed: 1, active: 'a' }, { total: 0, completed: 0, active: null }]) {
    assert.throws(() => validatePortableResult('pass', summary, { progress: incomplete }))
  }
  assert.throws(() => validatePortableResult('pass', summary, { pageErrors: ['Unhandled failure'] }))
})

test('legacy reports are accepted only for the fixture that owns their schema', () => {
  const summary = JSON.stringify({ created: 1, revoked: 1 })
  assert.doesNotThrow(() => validatePortableResult('pass', summary, { page: 'attaches-abort-urls.html' }))
  assert.throws(() => validatePortableResult('pass', summary, { page: 'history.html' }))
  assert.throws(() => validatePortableResult('pass', summary))
  assert.throws(() => validatePortableResult('pass', '{"created":2,"revoked":1}', { page: 'attaches-abort-urls.html' }))
  assert.throws(() => validatePortableResult('pass', '[{"name":"a","status":"PASS"}]', { page: 'attaches-abort-urls.html' }))
  assert.throws(() => validatePortableResult('pass', '{"correct":true}', { page: 'harness-contract.html' }))
  assert.throws(() => validatePortableResult('pass', '{"total":1,"passed":1,"results":[],"errors":[]}', { page: 'poll-state-contracts.html' }))
})

test('terminal markers from earlier navigation cannot satisfy the current fixture', async () => {
  const { readTerminalBrowserResult } = await import('./portable-result.mjs')
  const url = 'http://localhost/tests/browser/native-table.html?test-filter=edit'
  const pass = { url, status: 'pass', summary: '[{"name":"edit","status":"PASS"}]' }
  assert.equal(readTerminalBrowserResult(url, { ...pass, url: 'http://localhost/tests/browser/previous.html' }), null)
  assert.equal(readTerminalBrowserResult(url, { ...pass, url: url.split('?')[0] }), null)
  assert.equal(readTerminalBrowserResult(url, { ...pass, status: 'running' }), null)
  assert.equal(readTerminalBrowserResult(url, pass), pass.summary)
  assert.throws(() => readTerminalBrowserResult(url, { ...pass, status: 'fail' }))
  assert.throws(() => readTerminalBrowserResult(url, { ...pass, summary: '[]' }))
})

test('a Carousel report cannot pass with missing or nonempty native error observations', () => {
  const report = { operations: ['renderer'], mutations: 1, browserErrors: [] }
  const check = value => validatePortableResult('pass', JSON.stringify(value), { page: 'carousel.html' })
  assert.doesNotThrow(() => check(report))
  assert.throws(() => check({ operations: report.operations, mutations: report.mutations }))
  assert.throws(() => check({ ...report, browserErrors: [{ phase: 'resize', realm: 'foreign document', message: 'ResizeObserver loop' }] }))
})

// The diagnostic fixture intentionally contains failures. Its self-reported
// booleans alone cannot prove that the correct failures were actually seen.
function harnessReport() {
  const cases = [
    ['unexpected DOM handler exception', 'FAIL', 'Error: unexpected event'],
    ['unexpected rejected promise', 'FAIL', 'Error: unexpected rejection'],
    ['synchronous assertion failure', 'FAIL', 'Error: assertion witness'],
    ['expected event is observed', 'PASS'],
    ['missing expected event is a failure', 'FAIL', 'Expected browser error was not raised: /never raised/'],
    ['wrong event cannot satisfy an expectation', 'FAIL', 'Error: wrong message\nExpected browser error was not raised: /expected message/'],
    ['one expectation does not swallow two events', 'FAIL', 'Error: same message'],
    ['later clean case is independent', 'PASS'],
    ['synthetic clipboard transport retains text, HTML, private formats and files through dispatch', 'PASS'],
  ]
  return { correct: true, messagesRetained: true,
    want: cases.map(([, status]) => status),
    outcomes: cases.map(([name, status, error]) => ({ name, status, ...(error ? { error } : {}) })),
    clipboardProbes: ['paste', 'copy', 'cut'].map(type => ({ type, sameTransfer: true, text: true, html: true,
      privateFormat: true, file: true, writable: true, usable: true, error: null })),
  }
}

const checkHarness = value => validatePortableResult('pass', JSON.stringify(value), { page: 'harness-contract.html' })

test('harness diagnostic requires the exact named cases and retained error witnesses', () => {
  assert.doesNotThrow(() => checkHarness(harnessReport()))
  for (const index of [0, 1, 2, 4, 5, 6]) {
    const report = harnessReport()
    report.outcomes[index].error = 'Unrelated failure'
    assert.throws(() => checkHarness(report), /Incomplete or invalid fixture result/)
  }
  const wrongName = harnessReport()
  wrongName.outcomes[0].name = 'Unrelated case'
  assert.throws(() => checkHarness(wrongName), /Incomplete or invalid fixture result/)
  const wrongExpectation = harnessReport()
  wrongExpectation.outcomes[5].error = 'Error: wrong message'
  assert.throws(() => checkHarness(wrongExpectation), /Incomplete or invalid fixture result/)
})

test('harness diagnostic requires coherent probe observations but permits a recorded browser limitation', () => {
  const report = harnessReport()
  report.clipboardProbes[0] = { type: 'paste', sameTransfer: false, text: false, html: false,
    privateFormat: false, file: false, writable: true, usable: false, error: null }
  assert.doesNotThrow(() => checkHarness(report))
  for (const alter of [probe => { delete probe.text }, probe => { probe.file = 'yes' },
    probe => { probe.sameTransfer = false }, probe => { probe.error = 'Probe failed' }]) {
    const invalid = harnessReport()
    alter(invalid.clipboardProbes[1])
    assert.throws(() => checkHarness(invalid), /Incomplete or invalid fixture result/)
  }
})
