import test from 'node:test'
import assert from 'node:assert/strict'
import { createBrowserErrorLedger } from './browser-error-ledger.mjs'

const browserEvent = (type, fields) => Object.assign(new Event(type, { cancelable: true }), fields)

test('browser error observations retain phase, realm and source without suppressing delivery', () => {
  const parent = new EventTarget(), child = new EventTarget()
  const ledger = createBrowserErrorLedger()
  ledger.observe(parent, 'main document')
  ledger.observe(child, 'foreign document')
  ledger.observe(child, 'duplicate registration')
  const loop = browserEvent('error', { message: 'ResizeObserver loop completed with undelivered notifications.' })
  try {
    ledger.phase('move renderer')
    assert.equal(child.dispatchEvent(loop), true)
    assert.equal(loop.defaultPrevented, false)
    ledger.phase('destroy renderer')
    const rejection = browserEvent('unhandledrejection', { reason: 'late rejection' })
    assert.equal(parent.dispatchEvent(rejection), true)
    const result = ledger.snapshot()
    assert.deepEqual(result, [
      { phase: 'move renderer', realm: 'foreign document', type: 'error', message: loop.message },
      { phase: 'destroy renderer', realm: 'main document', type: 'unhandledrejection', message: 'late rejection' },
    ])
    result[0].phase = 'changed'
    assert.equal(ledger.snapshot()[0].phase, 'move renderer')
  } finally { ledger.dispose() }
})

test('disposing the diagnostic listener releases each document and cannot be reopened', () => {
  const ledger = createBrowserErrorLedger(), target = new EventTarget()
  ledger.observe(target, 'main document')
  target.dispatchEvent(browserEvent('error', { message: 'first', filename: 'fixture.js', lineno: 7, colno: 2 }))
  ledger.dispose()
  ledger.dispose()
  ledger.observe(target, 'retired')
  target.dispatchEvent(browserEvent('error', { message: 'late' }))
  assert.deepEqual(ledger.snapshot(), [
    { phase: 'initialization', realm: 'main document', type: 'error', message: 'first', filename: 'fixture.js', line: 7, column: 2 },
  ])
})
