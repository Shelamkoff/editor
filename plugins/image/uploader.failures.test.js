import test from 'node:test'
import assert from 'node:assert/strict'
import { getEventListeners } from 'node:events'
import { ImageUploader } from './uploader.js'
import { controlledFileReader, observeCompletion } from '../../tests/helpers/controlledFileReader.js'

for (const mode of ['local', 'remote']) {
  test(`ImageUploader ${mode} contains application errors without an uncaught event`, async () => {
    const { readers, document, file, controller } = controlledFileReader()
    const uploader = new ImageUploader(mode === 'remote'
      ? { uploadFile: async () => ({ url: 'https://example.test/pixel.png' }) } : {})
    let applied = 0
    const pending = uploader.handle(file, () => { applied++; throw new Error('mutation failed') }, controller.signal, document)
    assert.deepEqual(await observeCompletion(pending, () => readers[0]?.complete()), {
      status: 'fulfilled', rejection: undefined, eventError: undefined,
    })
    assert.equal(applied, 1, 'the successful provider must reach the throwing application callback')
    assert.equal(getEventListeners(controller.signal, 'abort').length, 0)
  })
}

test('ImageUploader releases event handlers after completion and does not reapply a queued load', async () => {
  const { readers, document, file, controller } = controlledFileReader()
  let calls = 0
  const pending = new ImageUploader({}).handle(file, () => { calls++ }, controller.signal, document)
  const late = readers[0].onload
  readers[0].complete()
  await pending
  late()
  assert.equal(calls, 1)
  assert.deepEqual([readers[0].onload, readers[0].onerror, readers[0].onabort], [null, null, null])
  assert.equal(getEventListeners(controller.signal, 'abort').length, 0)
})

test('ImageUploader failure does not prevent a subsequent successful upload', async () => {
  const { readers, document, file } = controlledFileReader()
  const uploader = new ImageUploader({})
  const first = uploader.handle(file, () => { throw new Error('apply failed') }, undefined, document)
  const actual = await observeCompletion(first, () => readers[0].complete())
  assert.equal(actual.eventError, undefined)
  assert.equal(actual.status, 'fulfilled')
  let result
  const second = uploader.handle(file, value => { result = value }, undefined, document)
  readers[1].complete()
  await second
  assert.deepEqual(result, { url: 'data:image/png;base64,AA==' })
})

for (const event of ['abort', 'error']) {
  test(`ImageUploader ${event} completes without applying data or a late load`, async () => {
    const { readers, document, file, controller } = controlledFileReader()
    let calls = 0
    const pending = new ImageUploader({}).handle(file, () => { calls++ }, controller.signal, document)
    const late = readers[0].onload
    if (event === 'abort') controller.abort()
    else readers[0].onerror()
    await pending
    readers[0].result = 'data:image/png;base64,AA=='
    late()
    assert.equal(calls, 0)
    assert.equal(getEventListeners(controller.signal, 'abort').length, 0)
  })
}

test('ImageUploader rejects unsafe URLs without calling the application', async () => {
  const { readers, document, file } = controlledFileReader()
  let calls = 0
  const pending = new ImageUploader({}).handle(file, () => { calls++ }, undefined, document)
  readers[0].complete('javascript:alert(1)')
  await pending
  assert.equal(calls, 0)
})

test('ImageUploader abort settles and releases callbacks when FileReader emits no onabort', async () => {
  const { readers, document, file, controller } = controlledFileReader()
  const uploader = new ImageUploader({})
  let applied = 0
  const pending = uploader.handle(file, () => { applied++ }, controller.signal, document)
  const reader = readers[0]
  let aborted = 0
  reader.abort = () => { aborted++ }
  const captured = reader.onload
  const actual = await observeCompletion(pending, () => controller.abort())
  assert.deepEqual(actual, { status: 'fulfilled', rejection: undefined, eventError: undefined },
    'canceled image upload remained pending when native reader omitted onabort')
  assert.equal(aborted, 1)
  assert.equal(applied, 0)
  assert.equal(getEventListeners(controller.signal, 'abort').length, 0)
  assert.deepEqual([reader.onload, reader.onerror, reader.onabort], [null, null, null])
  captured?.()
  assert.equal(applied, 0)
})

test('ImageUploader settles cancellation triggered during FileReader construction', async () => {
  const { readers, document, file, controller } = controlledFileReader()
  const BaseReader = document.defaultView.FileReader
  document.defaultView.FileReader = class extends BaseReader {
    constructor() {
      super()
      // A browser-side adapter or editor teardown can revoke the owning
      // instance while its reader is being acquired.
      controller.abort()
    }
  }
  let delivered = 0
  const pending = new ImageUploader({}).handle(file, () => { delivered++ }, controller.signal, document)
  const result = await observeCompletion(pending, () => {})
  assert.deepEqual(result, { status: 'fulfilled', rejection: undefined, eventError: undefined },
    'synchronously revoked reader acquired a listener after its abort event')
  assert.equal(readers.length, 1)
  assert.equal(delivered, 0)
  assert.equal(getEventListeners(controller.signal, 'abort').length, 0)
  assert.deepEqual([readers[0].onload, readers[0].onerror, readers[0].onabort], [null, null, null])
})

test('ImageUploader delivers the selected file and signal to the provider and preserves its authored result', async () => {
  const { readers, document, file, controller } = controlledFileReader()
  const calls = [], delivered = []
  const uploader = new ImageUploader({ uploadFile: async (actual, context) => {
    calls.push([actual, context.signal])
    return { url: 'https://example.test/selected.png', alt: 'Photo caption' }
  } })
  await uploader.handle(file, value => delivered.push(value), controller.signal, document)
  assert.equal(calls.length, 1)
  assert.equal(calls[0][0], file)
  assert.equal(calls[0][1], controller.signal)
  assert.deepEqual(delivered, [{ url: 'https://example.test/selected.png', alt: 'Photo caption' }])
  assert.equal(readers.length, 0, 'remote upload must not acquire a local file reader')
})

for (const outcome of ['fulfilled', 'rejected']) {
  test(`ImageUploader ignores a remote ${outcome} result after cancellation and accepts a new upload`, async () => {
    const { document, file, controller } = controlledFileReader()
    const delivered = [], calls = []
    let resolve, reject
    const result = new Promise((yes, no) => { resolve = yes; reject = no })
    const uploader = new ImageUploader({ uploadFile: (actual, context) => {
      calls.push([actual, context.signal])
      return calls.length === 1 ? result : Promise.resolve({ url: '/new.png' })
    } })
    const pending = uploader.handle(file, value => delivered.push(value), controller.signal, document)
    assert.equal(calls.length, 1)
    assert.equal(calls[0][1], controller.signal)
    controller.abort()
    assert.equal(calls[0][1].aborted, true)
    if (outcome === 'fulfilled') resolve({ url: '/retired.png', alt: 'Retired' })
    else reject(new Error('Canceled provider'))
    await pending
    assert.deepEqual(delivered, [], 'canceled upload published a result')
    await uploader.handle(file, value => delivered.push(value), controller.signal, document)
    assert.equal(calls.length, 1, 'already canceled request invoked the provider')
    const next = new AbortController()
    await uploader.handle(file, value => delivered.push(value), next.signal, document)
    assert.equal(calls.length, 2)
    assert.equal(calls[1][1], next.signal)
    assert.deepEqual(delivered, [{ url: '/new.png', alt: undefined }])
  })
}

test('ImageUploader does not publish an invalid remote result and can retry', async () => {
  const { document, file } = controlledFileReader()
  const delivered = []
  const results = [{ url: '' }, null, { url: 'javascript:alert(1)' }, { url: '/accepted.png', alt: 42 }]
  const uploader = new ImageUploader({ uploadFile: async () => results.shift() })
  for (let index = 0; index < 3; index++) {
    await uploader.handle(file, value => delivered.push(value), undefined, document)
    assert.deepEqual(delivered, [])
  }
  await uploader.handle(file, value => delivered.push(value), undefined, document)
  assert.deepEqual(delivered, [{ url: '/accepted.png', alt: undefined }])
})

test('ImageUploader reads the actual file supplied by the caller', async () => {
  const { readers, document, file } = controlledFileReader()
  const delivered = []
  const pending = new ImageUploader({}).handle(file, value => delivered.push(value), undefined, document)
  assert.equal(readers.length, 1)
  assert.equal(readers[0].file, file)
  readers[0].complete('data:image/png;base64,AQ==')
  await pending
  assert.deepEqual(delivered, [{ url: 'data:image/png;base64,AQ==' }])
})
