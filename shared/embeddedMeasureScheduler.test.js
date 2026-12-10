import test from 'node:test'
import assert from 'node:assert/strict'
import { createEmbeddedMeasureScheduler } from './embeddedMeasureScheduler.js'

// Model the owning browser's timer port, not time or layout. Deliver retained
// callbacks deliberately to verify that the measurement owner rejects them.
function fixture() {
  let nextId = 0, live = true, measurements = 0
  let beforeSchedule, afterSchedule, duringMeasure, beforeClear
  const pending = new Map(), callbacks = new Map(), cleared = []
  const host = {
    setTimeout(callback, delay) {
      assert.equal(this, host)
      assert.equal(delay, 0)
      const id = nextId++
      callbacks.set(id, callback)
      beforeSchedule?.(id)
      pending.set(id, callback)
      afterSchedule?.(id)
      return id
    },
    clearTimeout(id) {
      assert.equal(this, host)
      cleared.push(id)
      beforeClear?.(id)
      pending.delete(id)
    },
  }
  const scheduler = createEmbeddedMeasureScheduler(host, () => live, () => {
    measurements++
    duringMeasure?.()
  })
  const deliver = id => {
    assert.ok(pending.has(id), 'expected a scheduled timer')
    const callback = pending.get(id)
    pending.delete(id)
    callback()
  }
  return {
    scheduler, pending, callbacks, cleared, deliver,
    measurements: () => measurements,
    beforeSchedule(callback) { beforeSchedule = callback },
    afterSchedule(callback) { afterSchedule = callback },
    duringMeasure(callback) { duringMeasure = callback },
    beforeClear(callback) { beforeClear = callback },
    retire() { live = false; scheduler.destroy() },
    loseOwnership() { live = false },
  }
}

test('embedded measurement coalesces requests and admits fresh work after delivery', () => {
  const h = fixture()
  h.scheduler.request()
  h.scheduler.request()
  assert.deepEqual([...h.pending.keys()], [0])
  h.deliver(0)
  assert.equal(h.measurements(), 1)
  h.scheduler.request()
  assert.deepEqual([...h.pending.keys()], [1])
  h.deliver(1)
  assert.equal(h.measurements(), 2)
  assert.deepEqual([...h.pending.keys()], [])
  h.retire()
  assert.deepEqual(h.cleared, [])
})

for (const stage of ['beforeSchedule', 'afterSchedule']) {
  test('embedded measurement releases a timer returned after retirement ' + stage, () => {
    const h = fixture()
    h[stage](() => h.retire())
    h.scheduler.request()
    assert.deepEqual([...h.pending.keys()], [], 'a provisional timer survived retirement')
    assert.deepEqual(h.cleared, [0])
    h.callbacks.get(0)()
    assert.equal(h.measurements(), 0)
    h.scheduler.request()
    h.retire()
    assert.deepEqual(h.cleared, [0])
    assert.equal(h.callbacks.size, 1)
  })
}

test('embedded measurement reserves its slot before invoking the host scheduler', () => {
  const h = fixture()
  h.beforeSchedule(() => {
    h.beforeSchedule(undefined)
    h.scheduler.request()
  })
  h.scheduler.request()
  assert.deepEqual([...h.pending.keys()], [0], 'reentrant scheduling duplicated a live timer')
  h.deliver(0)
  assert.equal(h.measurements(), 1)
  h.retire()
})

test('embedded measurement ignores repeated delivery without releasing a successor', () => {
  const h = fixture()
  h.scheduler.request()
  const retired = h.callbacks.get(0)
  h.duringMeasure(() => h.scheduler.request())
  h.deliver(0)
  assert.equal(h.measurements(), 1)
  assert.deepEqual([...h.pending.keys()], [1])
  retired()
  assert.equal(h.measurements(), 1)
  h.scheduler.request()
  assert.deepEqual([...h.pending.keys()], [1], 'stale delivery lost the successor timer')
  h.duringMeasure(undefined)
  h.deliver(1)
  assert.equal(h.measurements(), 2)
  assert.deepEqual([...h.pending.keys()], [])
  h.retire()
})

test('embedded measurement retries after a scheduler failure without admitting the failed callback', () => {
  const h = fixture()
  const failure = new Error('Scheduling failed')
  h.beforeSchedule(() => { throw failure })
  assert.throws(() => h.scheduler.request(), error => error === failure)
  assert.deepEqual([...h.pending.keys()], [])
  h.beforeSchedule(undefined)
  h.scheduler.request()
  assert.deepEqual([...h.pending.keys()], [1])
  h.callbacks.get(0)()
  assert.equal(h.measurements(), 0, 'a failed acquisition retained callback authority')
  h.deliver(1)
  assert.equal(h.measurements(), 1)
  h.retire()
})

test('embedded measurement retirement precedes cancellation even with a retained callback', () => {
  const h = fixture()
  h.scheduler.request()
  h.beforeClear(id => h.callbacks.get(id)())
  h.scheduler.destroy()
  assert.equal(h.measurements(), 0)
  assert.deepEqual([...h.pending.keys()], [])
  h.scheduler.destroy()
  h.scheduler.request()
  assert.deepEqual(h.cleared, [0])
  assert.equal(h.callbacks.size, 1)
})

test('embedded measurement does not execute after loss of the document without explicit disposal', () => {
  const h = fixture()
  h.scheduler.request()
  h.loseOwnership()
  h.deliver(0)
  assert.equal(h.measurements(), 0)
  h.scheduler.request()
  assert.deepEqual([...h.pending.keys()], [])
  h.retire()
})
