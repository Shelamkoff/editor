import test from 'node:test'
import assert from 'node:assert/strict'
import { getEventListeners } from 'node:events'
import { observeCompletion } from '../../tests/helpers/controlledFileReader.js'
import { readDataUrl } from './readDataUrl.js'

function fixture({ onConstruct, onAbort, onRead } = {}) {
  const controller = new AbortController()
  const readers = [], reads = [], aborts = []
  const external = () => {}
  controller.signal.addEventListener('abort', external)
  class Reader {
    static LOADING = 1
    readyState = 0
    result = null
    error = null
    onload = null
    onerror = null
    onabort = null
    constructor() {
      readers.push(this)
      onConstruct?.(controller)
    }
    readAsDataURL(file) {
      reads.push(file)
      this.readyState = Reader.LOADING
      onRead?.(this)
    }
    abort() {
      aborts.push(this)
      this.readyState = 2
      onAbort?.(this)
    }
  }
  const file = new Blob(['selected file'], { type: 'image/png' })
  const ownerDocument = { defaultView: { FileReader: Reader } }
  const read = () => readDataUrl(file, controller.signal, ownerDocument)
  const assertReleased = reader => {
    assert.deepEqual([reader.onload, reader.onerror, reader.onabort], [null, null, null])
    assert.deepEqual(getEventListeners(controller.signal, 'abort'), [external], 'retain unrelated signal subscribers')
  }
  return { controller, readers, reads, aborts, file, read, assertReleased, external }
}

async function assertRejected(pending, action, reason) {
  const result = await observeCompletion(pending, action)
  assert.equal(result.status, 'rejected')
  assert.equal(result.rejection, reason, 'the original error object must own the rejection')
  assert.equal(result.eventError, undefined)
}

for (const timing of ['before construction', 'during construction']) {
  test(`file read rejects cancellation ${timing} without starting IO`, async () => {
    const reason = new Error('Retired before reading')
    const h = fixture({ onConstruct: timing === 'during construction' ? controller => controller.abort(reason) : undefined })
    if (timing === 'before construction') h.controller.abort(reason)
    const pending = h.read()
    await assertRejected(pending, () => {}, reason)
    assert.equal(h.readers.length, timing === 'during construction' ? 1 : 0)
    assert.deepEqual(h.reads, [])
    assert.deepEqual(h.aborts, [])
    if (h.readers.length) h.assertReleased(h.readers[0])
    else assert.deepEqual(getEventListeners(h.controller.signal, 'abort'), [h.external])
  })
}

test('independent readers return their own results and release only their own callbacks', async () => {
  const first = fixture(), second = fixture()
  const a = first.read(), b = second.read()
  const [readerA] = first.readers, [readerB] = second.readers
  assert.equal(first.reads[0], first.file)
  assert.equal(second.reads[0], second.file)
  assert.equal(first.readers.length, 1)
  assert.equal(second.readers.length, 1)
  const reason = new Error('First operation canceled')
  await assertRejected(a, () => first.controller.abort(reason), reason)
  first.assertReleased(readerA)
  assert.deepEqual(first.aborts, [readerA])
  assert.deepEqual(await observeCompletion(b, () => {}), {
    status: 'pending', rejection: undefined, eventError: undefined,
  })
  const lateLoad = readerB.onload, lateError = readerB.onerror
  readerB.result = 'data:image/png;base64,AgM='
  readerB.readyState = 2
  assert.deepEqual(await observeCompletion(b, () => readerB.onload()), {
    status: 'fulfilled', rejection: undefined, eventError: undefined,
  })
  assert.equal(await b, 'data:image/png;base64,AgM=')
  second.assertReleased(readerB)
  readerB.result = 'data:image/png;base64,AA=='
  readerB.error = new Error('Retired event')
  lateLoad()
  lateError()
  second.controller.abort()
  assert.deepEqual(second.aborts, [])
  assert.equal(await b, 'data:image/png;base64,AgM=')
})

for (const behavior of ['no abort event', 'synchronous abort event', 'throwing abort']) {
  test(`canceling a loading reader settles with the exact cancellation reason (${behavior})`, async () => {
    const h = fixture({ onAbort(reader) {
      if (behavior === 'synchronous abort event') reader.onabort()
      if (behavior === 'throwing abort') throw new Error('Adapter failed to abort')
    } })
    const pending = h.read(), [reader] = h.readers
    assert.equal(h.reads[0], h.file)
    const lateLoad = reader.onload, lateError = reader.onerror, lateAbort = reader.onabort
    const reason = new Error('Canceled operation')
    await assertRejected(pending, () => h.controller.abort(reason), reason)
    assert.deepEqual(h.aborts, [reader])
    h.assertReleased(reader)
    reader.result = 'data:image/png;base64,AA=='
    reader.error = new Error('Late read failure')
    await assertRejected(pending, () => { lateLoad(); lateError(); lateAbort() }, reason)
    assert.deepEqual(h.aborts, [reader])
    h.assertReleased(reader)
  })
}

test('cancellation after native read completion but before its load callback does not abort a finished reader', async () => {
  const h = fixture()
  const pending = h.read(), [reader] = h.readers
  const lateLoad = reader.onload
  reader.readyState = 2
  reader.result = 'data:image/png;base64,AA=='
  const reason = new Error('Canceled before delivery')
  await assertRejected(pending, () => h.controller.abort(reason), reason)
  assert.deepEqual(h.aborts, [], 'only a loading reader may be aborted')
  await assertRejected(pending, lateLoad, reason)
  h.assertReleased(reader)
})

test('a native reader abort without a task cancellation rejects and releases the subscription', async () => {
  const h = fixture()
  const pending = h.read(), [reader] = h.readers
  reader.readyState = 2
  const result = await observeCompletion(pending, () => reader.onabort())
  assert.equal(result.status, 'rejected')
  assert.ok(result.rejection instanceof Error)
  assert.equal(result.eventError, undefined)
  assert.equal(h.controller.signal.aborted, false)
  h.assertReleased(reader)
  h.controller.abort()
  assert.deepEqual(h.aborts, [])
})

test('a synchronous read failure preserves its error and allows a later read on the same signal', async () => {
  const failure = new Error('Cannot read this file')
  let first = true
  const h = fixture({ onRead() {
    if (first) { first = false; throw failure }
  } })
  const pending = h.read(), [reader] = h.readers
  await assertRejected(pending, () => {}, failure)
  assert.deepEqual(h.reads, [h.file])
  h.assertReleased(reader)
  const retry = h.read(), second = h.readers[1]
  assert.equal(h.reads[1], h.file)
  second.result = 'data:image/png;base64,AgM='
  second.readyState = 2
  second.onload()
  assert.equal(await retry, 'data:image/png;base64,AgM=')
  h.assertReleased(second)
  h.controller.abort()
  assert.deepEqual(h.aborts, [])
})

for (const hasError of [false, true]) {
  test(`native read failure releases its callbacks (${hasError ? 'original error' : 'missing error'})`, async () => {
    const h = fixture()
    const pending = h.read(), [reader] = h.readers
    const reason = new DOMException('Selected file became unreadable', 'NotReadableError')
    const lateLoad = reader.onload
    reader.readyState = 2
    if (hasError) reader.error = reason
    const result = await observeCompletion(pending, () => reader.onerror())
    assert.equal(result.status, 'rejected')
    assert.equal(result.eventError, undefined)
    if (hasError) assert.equal(result.rejection, reason)
    else assert.ok(result.rejection instanceof Error)
    h.assertReleased(reader)
    reader.result = 'data:image/png;base64,AA=='
    await assertRejected(pending, lateLoad, result.rejection)
    h.controller.abort()
    assert.deepEqual(h.aborts, [])
  })
}
