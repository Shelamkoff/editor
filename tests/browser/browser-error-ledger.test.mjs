import test from 'node:test'
import assert from 'node:assert/strict'
import { getEventListeners } from 'node:events'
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
  const ledger = createBrowserErrorLedger()
  const parent = new EventTarget(), child = new EventTarget(), later = new EventTarget()
  const external = () => {}
  parent.addEventListener('error', external)
  const targets = [parent, child, later]
  const types = ['error', 'unhandledrejection']
  const listeners = target => types.map(type => getEventListeners(target, type))
  const baseline = targets.map(listeners)
  try {
    ledger.observe(parent, 'main document')
    ledger.observe(child, 'foreign document')
    ledger.observe(child, 'duplicate registration')
    for (const [index, target] of [parent, child].entries()) {
      for (const [event, registered] of listeners(target).entries()) {
        assert.equal(registered.length, baseline[index][event].length + 1)
      }
    }
    parent.dispatchEvent(browserEvent('error', { message: 'first', filename: 'fixture.js', lineno: 7, colno: 2 }))
    ledger.dispose()
    ledger.dispose()
    assert.deepEqual(targets.map(listeners), baseline, 'disposal must release subscriptions, not just ignore events')
    ledger.observe(parent, 'retired')
    ledger.observe(later, 'new document after disposal')
    assert.deepEqual(targets.map(listeners), baseline, 'a retired ledger must not acquire subscriptions')
    for (const target of targets) {
      target.dispatchEvent(browserEvent('error', { message: 'late' }))
      target.dispatchEvent(browserEvent('unhandledrejection', { reason: 'late rejection' }))
    }
    assert.deepEqual(ledger.snapshot(), [
      { phase: 'initialization', realm: 'main document', type: 'error', message: 'first', filename: 'fixture.js', line: 7, column: 2 },
    ])
  } finally { ledger.dispose() }
})
