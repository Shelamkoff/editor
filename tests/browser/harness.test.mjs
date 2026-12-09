import test from 'node:test'
import assert from 'node:assert/strict'
import { getEventListeners } from 'node:events'
import { setImmediate } from 'node:timers/promises'

let serial = 0
// Keep the real harness, timers, event registration and result publication.
// This minimal page port does not simulate browser layout or editor behavior.
async function page(t, filter = '') {
  const window = new EventTarget()
  const result = { textContent: '' }
  const document = { body: { dataset: { status: 'running' } }, querySelector(selector) {
    assert.equal(selector, '#result')
    return result
  } }
  const location = new URL('http://localhost/tests/browser/audit.html' + filter)
  for (const [name, value] of Object.entries({ window, document, location })) {
    const original = Object.getOwnPropertyDescriptor(globalThis, name)
    Object.defineProperty(globalThis, name, { value, configurable: true, writable: true })
    t.after(() => original ? Object.defineProperty(globalThis, name, original) : delete globalThis[name])
  }
  const harness = await import('./regressions/harness.js?instance=' + ++serial)
  return { harness, window, result, document }
}

for (const filter of ['', '?test-filter=missing']) {
  test(`a browser fixture without selected cases reports failure (${filter || 'empty registration'})`, async t => {
    const h = await page(t, filter)
    if (filter) h.harness.test('available case', () => assert.fail('unselected case ran'))
    await h.harness.run()
    assert.equal(h.document.body.dataset.status, 'fail')
    assert.deepEqual(h.window.__auditResults, [])
    assert.deepEqual(h.window.__auditProgress, { total: 0, completed: 0, active: null, caseStartedAt: null })
    assert.match(JSON.parse(h.result.textContent).error, /No matching audit cases/)
  })
}

test('a timed-out case cannot overlap any successor on the same page', async t => {
  const h = await page(t), calls = []
  let release
  const pending = new Promise(resolve => { release = resolve })
  h.harness.test('first case', () => calls.push('first'))
  h.harness.test('noncooperative case', async () => {
    calls.push('pending')
    await pending
    calls.push('late continuation')
  })
  h.harness.test('successor', () => calls.push('successor'))
  try {
    await h.harness.run({ caseTimeoutMs: 25 })
    assert.deepEqual(calls, ['first', 'pending'])
    assert.equal(h.document.body.dataset.status, 'fail')
    const results = JSON.parse(h.result.textContent)
    assert.equal(results.length, 2)
    assert.deepEqual(results[0], { name: 'first case', status: 'PASS' })
    assert.equal(results[1].name, 'noncooperative case')
    assert.equal(results[1].status, 'FAIL')
    assert.match(results[1].error, /Audit case timed out: noncooperative case/)
    assert.match(results[1].error, /1 remaining case/)
    assert.deepEqual(h.window.__auditResults, results)
    const { total, completed, active } = h.window.__auditProgress
    assert.deepEqual({ total, completed, active }, { total: 3, completed: 2, active: null })
    for (const name of ['error', 'unhandledrejection']) assert.equal(getEventListeners(h.window, name).length, 0)
  } finally { release(); await setImmediate() }
  assert.deepEqual(calls, ['first', 'pending', 'late continuation'])
  assert.equal(h.document.body.dataset.status, 'fail')
})

test('a completed assertion failure is isolated and does not suppress later independent cases', async t => {
  const h = await page(t), calls = []
  h.harness.test('ordinary failure', () => { calls.push('failed'); throw new Error('ordinary assertion') })
  h.harness.test('successor', () => calls.push('successor'))
  await h.harness.run({ caseTimeoutMs: 25 })
  assert.deepEqual(calls, ['failed', 'successor'])
  assert.equal(h.document.body.dataset.status, 'fail')
  const [failed, succeeded] = JSON.parse(h.result.textContent)
  assert.equal(failed.status, 'FAIL')
  assert.match(failed.error, /ordinary assertion/)
  assert.deepEqual(succeeded, { name: 'successor', status: 'PASS' })
  assert.equal(h.window.__auditProgress.completed, 2)
})
