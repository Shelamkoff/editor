import assert from 'node:assert/strict'
import test from 'node:test'
import { createRawPlugin } from './index.js'

function fixture() {
  const pending = new Map(), cancelled = [], callbacks = []
  let nextId = 0
  const document = {
    defaultView: {
      requestAnimationFrame(callback) {
        callbacks.push(callback)
        pending.set(++nextId, callback)
        return nextId
      },
      cancelAnimationFrame(id) { cancelled.push(id); pending.delete(id) },
    },
    createElement() {
      const element = new EventTarget()
      return Object.assign(element, {
        style: {}, classList: { toggle() {} }, setAttribute() {}, append() {},
        focus() {}, scrollHeight: 73, ownerDocument: document,
      })
    },
  }
  const controller = new AbortController()
  const runtime = createRawPlugin({ injectStyles: false }).setup({ ownerDocument: document, t: (_key, fallback) => fallback })
  const instance = runtime.create({ html: '<p>Hello</p>' }, {
    ownerDocument: document, signal: controller.signal, isReadOnly: () => false,
  })
  return { instance, runtime, controller, pending, cancelled, callbacks }
}

test('Raw coalesces initial and repeated resize requests and cancels pending work on destroy', () => {
  const f = fixture()
  assert.equal(f.pending.size, 1)
  f.instance.setReadOnly(false)
  assert.equal(f.pending.size, 1)
  assert.equal(f.callbacks.length, 1)
  const textarea = f.instance.editableFields()[0].element
  const callback = f.callbacks[0]
  f.instance.destroy()
  f.instance.destroy()
  f.instance.setReadOnly(false)
  assert.deepEqual(f.cancelled, [1])
  assert.equal(f.pending.size, 0)
  callback()
  assert.equal(textarea.style.height, undefined)
  f.runtime.destroy()
})

test('Raw cancels resize on lifetime abort, even before instance disposal', () => {
  const f = fixture()
  const textarea = f.instance.editableFields()[0].element
  f.controller.abort()
  assert.deepEqual(f.cancelled, [1])
  f.callbacks[0]()
  assert.equal(textarea.style.height, undefined)
  f.instance.destroy()
  assert.deepEqual(f.cancelled, [1])
  f.runtime.destroy()
})
