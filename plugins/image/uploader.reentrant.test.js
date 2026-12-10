import test from 'node:test'
import assert from 'node:assert/strict'
import { getEventListeners } from 'node:events'
import { ImageUploader } from './uploader.js'
import { controlledFileReader, observeCompletion } from '../../tests/helpers/controlledFileReader.js'

for (const throws of [false, true]) {
  test(`ImageUploader delivers a completed local read once even when the consumer ${throws ? 'reenters and throws' : 'reenters'}`, async () => {
    const { readers, document, file, controller } = controlledFileReader()
    const external = () => {}
    controller.signal.addEventListener('abort', external)
    const delivered = []
    let queuedLoad
    const pending = new ImageUploader({}).handle(file, value => {
      delivered.push(value)
      if (delivered.length === 1) {
        readers[0].result = 'data:image/png;base64,AgM='
        queuedLoad()
        if (throws) throw new Error('Consumer failed after delivery')
      }
    }, controller.signal, document)
    assert.equal(readers.length, 1)
    const [reader] = readers
    assert.equal(reader.file, file)
    queuedLoad = reader.onload
    assert.equal(typeof queuedLoad, 'function')
    const outcome = await observeCompletion(pending, () => reader.complete('data:image/png;base64,AQ=='))
    assert.deepEqual(outcome, { status: 'fulfilled', rejection: undefined, eventError: undefined })
    assert.deepEqual(delivered, [{ url: 'data:image/png;base64,AQ==' }], 'a completed read must not publish twice')
    assert.deepEqual([reader.onload, reader.onerror, reader.onabort], [null, null, null])
    assert.deepEqual(getEventListeners(controller.signal, 'abort'), [external])
    queuedLoad()
    assert.deepEqual(delivered, [{ url: 'data:image/png;base64,AQ==' }])
  })
}

test('ImageUploader releases its read before the consumer can cancel the completed task', async () => {
  const { readers, document, file, controller } = controlledFileReader()
  let aborts = 0
  const delivered = []
  const pending = new ImageUploader({}).handle(file, value => {
    delivered.push(value)
    controller.abort()
  }, controller.signal, document)
  const [reader] = readers
  assert.equal(reader.file, file)
  reader.abort = () => { aborts++; reader.onabort?.() }
  const outcome = await observeCompletion(pending, () => reader.complete('data:image/png;base64,AQ=='))
  assert.deepEqual(outcome, { status: 'fulfilled', rejection: undefined, eventError: undefined })
  assert.deepEqual(delivered, [{ url: 'data:image/png;base64,AQ==' }])
  assert.equal(controller.signal.aborted, true)
  assert.equal(aborts, 0, 'cancellation must not target an already completed read')
  assert.deepEqual([reader.onload, reader.onerror, reader.onabort], [null, null, null])
  assert.equal(getEventListeners(controller.signal, 'abort').length, 0)
})
