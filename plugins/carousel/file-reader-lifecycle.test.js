import test from 'node:test'
import assert from 'node:assert/strict'
import { getEventListeners } from 'node:events'
import { createCarouselPlugin } from './index.js'
import { observeCompletion } from '../../tests/helpers/controlledFileReader.js'

function setup({ throwOnStart = false } = {}) {
  const readers = []
  let readerStarted
  const started = new Promise(resolve => { readerStarted = resolve })
  class Reader {
    result = null
    onload = null
    onerror = null
    onabort = null
    abortCalls = 0
    constructor() {
      readers.push(this)
      readerStarted(this)
    }
    readAsDataURL(file) {
      this.file = file
      if (throwOnStart) throw new Error('cannot read this file')
    }
    abort() {
      this.abortCalls++
      // A FileReader adapter may settle without sending an abort event.
    }
    complete(value = 'data:image/png;base64,AA==') {
      this.result = value
      this.onload?.()
    }
  }
  const controller = new AbortController()
  const ownerDocument = { defaultView: { FileReader: Reader, AbortController } }
  let generatedIds = 0
  const context = {
    ownerDocument,
    signal: controller.signal,
    createId(prefix) { generatedIds++; return prefix + '-' + generatedIds },
  }
  const paste = createCarouselPlugin({ injectStyles: false }).capabilities.paste
  const input = { kind: 'file', file: new File([Uint8Array.of(2, 3)], 'image.png', { type: 'image/png' }) }
  return {
    readers, controller, context, paste, input, started,
    get generatedIds() { return generatedIds },
  }
}

test('Carousel file import rejects an already aborted signal without starting a reader', async () => {
  const h = setup()
  h.controller.abort()
  const promise = h.paste.resolve(h.input, h.context)
  const result = await observeCompletion(promise, () => {})
  assert.equal(result.status, 'rejected', 'an already aborted paste must not await an orphan FileReader')
  assert.equal(h.readers.length, 0, 'canceled import opened a FileReader')
  assert.equal(getEventListeners(h.controller.signal, 'abort').length, 0)
  assert.equal(h.generatedIds, 0)
})

test('Carousel reader abort settles even without an onabort event and prevents late import', async () => {
  const h = setup()
  const promise = h.paste.resolve(h.input, h.context)
  const reader = await h.started
  assert.equal(h.readers.length, 1)
  const staleOnLoad = reader.onload
  assert.equal(typeof staleOnLoad, 'function')
  const reason = new Error('Paste ownership retired')
  const result = await observeCompletion(promise, () => h.controller.abort(reason))
  assert.deepEqual(result, { status: 'rejected', rejection: reason, eventError: undefined },
    'abort must settle pending image conversion with the original cancellation reason')
  assert.equal(reader.abortCalls, 1)
  assert.deepEqual([reader.onload, reader.onerror, reader.onabort], [null, null, null])
  assert.equal(getEventListeners(h.controller.signal, 'abort').length, 0)
  reader.result = 'data:image/png;base64,AQ=='
  staleOnLoad?.()
  assert.equal(h.generatedIds, 0, 'late FileReader load resurrected a canceled paste')
})

test('Carousel synchronous read failure removes the abort lease and rejects the import', async () => {
  const h = setup({ throwOnStart: true })
  await assert.rejects(h.paste.resolve(h.input, h.context), /cannot read this file/)
  assert.equal(h.readers.length, 1)
  assert.equal(getEventListeners(h.controller.signal, 'abort').length, 0,
    'failed FileReader retained an AbortSignal callback and its owning document')
  assert.deepEqual([h.readers[0].onload, h.readers[0].onerror, h.readers[0].onabort], [null, null, null])
  h.controller.abort()
  assert.equal(h.readers[0].abortCalls, 0)
})

test('Carousel successful import removes FileReader callbacks and creates one canonical ID', async () => {
  const h = setup()
  const pending = h.paste.resolve(h.input, h.context)
  const reader = await h.started
  assert.equal(reader.file, h.input.file, 'the reader must receive the caller-selected File')
  const late = reader.onload
  assert.equal(typeof late, 'function')
  const src = 'data:image/png;base64,AgM='
  const result = await observeCompletion(pending, () => reader.complete(src))
  assert.deepEqual(result, { status: 'fulfilled', rejection: undefined, eventError: undefined })
  const imported = await pending
  assert.equal(imported.kind, 'block')
  assert.deepEqual(imported.data.slides, [
    { id: 'slide-1', type: 'image', src, alt: 'image.png', caption: '' },
  ])
  assert.equal(h.generatedIds, 1)
  assert.equal(getEventListeners(h.controller.signal, 'abort').length, 0)
  assert.deepEqual([reader.onload, reader.onerror, reader.onabort], [null, null, null])
  reader.result = 'data:image/png;base64,Aw=='
  late?.()
  assert.equal(h.generatedIds, 1)
})

test('Carousel cancels image import before its file reader is loaded', async () => {
  const h = setup()
  const pending = h.paste.resolve(h.input, h.context)
  h.controller.abort()
  await assert.rejects(pending, { name: 'AbortError' })
  assert.equal(h.readers.length, 0)
  assert.equal(getEventListeners(h.controller.signal, 'abort').length, 0)
  assert.equal(h.generatedIds, 0)
})


test('Carousel asynchronous file read failure rejects with the original error and retires the reader', async () => {
  const h = setup()
  const pending = h.paste.resolve(h.input, h.context)
  const reader = await h.started
  const lateLoad = reader.onload
  const lateError = reader.onerror
  assert.equal(typeof lateLoad, 'function')
  assert.equal(typeof lateError, 'function')
  const failure = new DOMException('The selected file is not readable', 'NotReadableError')
  reader.error = failure
  const result = await observeCompletion(pending, () => reader.onerror())
  assert.equal(result.status, 'rejected')
  assert.equal(result.rejection, failure, 'a read failure must preserve its original cause')
  assert.equal(result.eventError, undefined)
  assert.equal(h.generatedIds, 0)
  assert.equal(getEventListeners(h.controller.signal, 'abort').length, 0)
  assert.deepEqual([reader.onload, reader.onerror, reader.onabort], [null, null, null])
  h.controller.abort()
  assert.equal(reader.abortCalls, 0, 'a failed read must not retain an abort lease')
  reader.result = 'data:image/png;base64,AgM='
  const repeated = await observeCompletion(pending, () => { lateLoad(); lateError() })
  assert.equal(repeated.eventError, undefined)
  assert.equal(repeated.rejection, failure)
  assert.equal(h.generatedIds, 0, 'a retired reader must not import a slide')
})
