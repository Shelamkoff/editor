import test from 'node:test'
import assert from 'node:assert/strict'
import { getEventListeners } from 'node:events'
import { GalleryUploader } from './uploader.js'
import { controlledFileReader, observeCompletion } from '../../tests/helpers/controlledFileReader.js'

function files() {
  return ['first', 'second', 'third'].map(name => new File([name], name + '.png', { type: 'image/png' }))
}

const image = url => ({ url, caption: '' })
const fulfilled = { status: 'fulfilled', rejection: undefined, eventError: undefined }
const pendingResult = { status: 'pending', rejection: undefined, eventError: undefined }

function assertReleased(readers, signal, external) {
  for (const reader of readers) assert.deepEqual([reader.onload, reader.onerror, reader.onabort], [null, null, null])
  assert.deepEqual(getEventListeners(signal, 'abort'), [external])
}

test('GalleryUploader waits for every distinct reader and ignores duplicate events while the batch is pending', async () => {
  const { readers, document, controller } = controlledFileReader()
  const selected = files(), delivered = [], external = () => {}
  controller.signal.addEventListener('abort', external)
  const pending = new GalleryUploader({}).handle(selected, value => delivered.push(value), controller.signal, document)
  assert.deepEqual(readers.map(reader => reader.file), selected)
  const [first, second, third] = readers
  const duplicate = third.onload, lateError = second.onerror, lateLoad = second.onload
  assert.deepEqual(await observeCompletion(pending, () => {
    third.complete('data:image/png;base64,Aw==')
    third.result = 'data:image/png;base64,BA=='
    duplicate()
    second.onerror()
    lateError()
    second.result = 'data:image/png;base64,AgM='
    lateLoad()
  }), pendingResult)
  assert.deepEqual(delivered, [])
  assert.equal(typeof first.onload, 'function')
  assert.deepEqual(await observeCompletion(pending, () => first.complete('data:image/png;base64,AQ==')), fulfilled)
  assert.deepEqual(delivered, [[image('data:image/png;base64,AQ=='), image('data:image/png;base64,Aw==')]])
  assertReleased(readers, controller.signal, external)
})

test('GalleryUploader handles synchronous read failure and success without prematurely publishing a partial batch', async () => {
  const { readers, document, controller } = controlledFileReader()
  const selected = files(), delivered = [], external = () => {}
  controller.signal.addEventListener('abort', external)
  const BaseReader = document.defaultView.FileReader
  document.defaultView.FileReader = class extends BaseReader {
    readAsDataURL(file) {
      super.readAsDataURL(file)
      if (file === selected[0]) throw new Error('Cannot read first file')
      if (file === selected[1]) this.complete('data:image/png;base64,AgM=')
    }
  }
  const pending = new GalleryUploader({}).handle(selected, value => delivered.push(value), controller.signal, document)
  assert.deepEqual(readers.map(reader => reader.file), selected)
  assert.deepEqual(await observeCompletion(pending, () => {}), pendingResult)
  assert.deepEqual(delivered, [])
  assert.deepEqual(await observeCompletion(pending, () => readers[2].complete('data:image/png;base64,Aw==')), fulfilled)
  assert.deepEqual(delivered, [[image('data:image/png;base64,AgM='), image('data:image/png;base64,Aw==')]])
  assertReleased(readers, controller.signal, external)
})

test('GalleryUploader rejects constructor failure after partial success and retires only pending readers', async () => {
  const { readers, document, controller } = controlledFileReader()
  const selected = files(), delivered = [], aborts = [], external = () => {}
  controller.signal.addEventListener('abort', external)
  const failure = new Error('Third reader unavailable')
  const BaseReader = document.defaultView.FileReader
  let lateLoad
  document.defaultView.FileReader = class extends BaseReader {
    constructor() {
      if (readers.length === 2) throw failure
      super()
    }
    readAsDataURL(file) {
      super.readAsDataURL(file)
      if (file === selected[0]) this.complete('data:image/png;base64,AQ==')
      else lateLoad = this.onload
    }
    abort() { aborts.push(this.file) }
  }
  const pending = new GalleryUploader({}).handle(selected, value => delivered.push(value), controller.signal, document)
  const result = await observeCompletion(pending, () => {})
  assert.equal(result.status, 'rejected')
  assert.equal(result.rejection, failure)
  assert.equal(result.eventError, undefined)
  assert.deepEqual(readers.map(reader => reader.file), selected.slice(0, 2))
  assert.equal(typeof lateLoad, 'function')
  assert.deepEqual(aborts, [selected[1]])
  assertReleased(readers, controller.signal, external)
  readers[1].result = 'data:image/png;base64,AgM='
  lateLoad()
  assert.deepEqual(delivered, [])
  controller.abort()
  assert.deepEqual(aborts, [selected[1]])
})

test('GalleryUploader settles a wholly failed local batch without publishing and can retry', async () => {
  const { readers, document, controller } = controlledFileReader()
  const uploader = new GalleryUploader({})
  const selected = files(), delivered = [], external = () => {}
  controller.signal.addEventListener('abort', external)
  const pending = uploader.handle(selected, value => delivered.push(value), controller.signal, document)
  assert.deepEqual(readers.map(reader => reader.file), selected)
  assert.deepEqual(await observeCompletion(pending, () => {
    readers[0].onerror()
    readers[1].onabort()
    readers[2].complete('')
  }), fulfilled)
  assert.deepEqual(delivered, [])
  assertReleased(readers, controller.signal, external)
  const retry = uploader.handle([selected[1]], value => delivered.push(value), controller.signal, document)
  assert.equal(readers[3].file, selected[1])
  assert.deepEqual(await observeCompletion(retry, () => readers[3].complete('data:image/png;base64,AgM=')), fulfilled)
  assert.deepEqual(delivered, [[image('data:image/png;base64,AgM=')]])
  assertReleased(readers, controller.signal, external)
})
