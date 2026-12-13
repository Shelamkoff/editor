import assert from 'node:assert/strict'
import test from 'node:test'
import { getEventListeners } from 'node:events'
import { createRawPlugin } from './index.js'

function fixture() {
  const pending = new Map(), cancelled = [], callbacks = []
  let nextId = 0
  let beforeSchedule, beforeFrameAppend, afterFrameRemove
  const elements = []
  function remove() {
    const parent = this.parentNode
    if (!parent) return
    parent.childNodes.splice(parent.childNodes.indexOf(this), 1)
    this.parentNode = null
    if (this.tagName === 'iframe') afterFrameRemove?.(this)
  }
  const document = {
    createTextNode(value) {
      return { nodeType: 3, ownerDocument: document, parentNode: null, textContent: String(value), remove }
    },
    defaultView: {
      requestAnimationFrame(callback) {
        callbacks.push(callback)
        const id = ++nextId
        beforeSchedule?.(id)
        pending.set(id, callback)
        return id
      },
      cancelAnimationFrame(id) { cancelled.push(id); pending.delete(id) },
    },
    createElement(tagName) {
      const element = Object.assign(new EventTarget(), {
        nodeType: 1, tagName, style: {}, attributes: new Map(), childNodes: [], parentNode: null, remove,
        classList: { toggle() {} },
        setAttribute(name, value) { this.attributes.set(name, String(value)) },
        querySelector(tag) { return this.children.find(node => node.tagName === tag) ?? null },
        append(...nodes) {
          for (const value of nodes) {
            const node = typeof value === 'string' ? document.createTextNode(value) : value
            if (node.tagName === 'iframe') beforeFrameAppend?.(node)
            if (node.parentNode) node.remove()
            node.parentNode = this
            this.childNodes.push(node)
          }
        },
        focus() {}, scrollHeight: 73, ownerDocument: document,
      })
      Object.defineProperties(element, {
        children: { get() { return this.childNodes.filter(node => node.nodeType === 1) } },
        innerHTML: {
          get() { return this.html ?? '' },
          set(value) {
            this.html = String(value)
            for (const node of [...this.childNodes]) node.remove()
            if (this.html.startsWith('<svg ')) this.append(document.createElement('svg'))
          },
        },
      })
      elements.push(element)
      return element
    },
  }
  const controller = new AbortController()
  const runtime = createRawPlugin({ injectStyles: false }).setup({ ownerDocument: document, t: (_key, fallback) => fallback })
  const instance = runtime.create({ html: '<p>Hello</p>' }, {
    ownerDocument: document, signal: controller.signal, isReadOnly: () => false,
  })
  const textarea = instance.editableFields()[0].element
  const preview = elements.find(node => node.className === 'oe-raw__preview')
  const toggle = elements.find(node => node.className?.split(' ').includes('oe-raw__toggle'))
  return {
    instance, runtime, controller, pending, cancelled, callbacks, textarea, preview, toggle,
    frames: () => elements.filter(node => node.tagName === 'iframe'),
    beforeSchedule(callback) { beforeSchedule = callback },
    beforeFrameAppend(callback) { beforeFrameAppend = callback },
    afterFrameRemove(callback) { afterFrameRemove = callback },
    clickToggle() { toggle.dispatchEvent(new Event('click')) },
    runFrame(id) {
      const callback = pending.get(id)
      assert.ok(callback, 'expected a live resize request')
      pending.delete(id)
      callback()
    },
    destroy() { instance.destroy(); controller.abort(); runtime.destroy() },
  }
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


// The DOM fixture does not admit a child document: these cases exercise
// the actual Raw/embeddedHtml mounting boundary and host frame scheduling.
test('Raw coalesces live resize work and measures the current textarea', t => {
  const f = fixture()
  t.after(() => f.destroy())
  f.textarea.scrollHeight = 121
  f.instance.setReadOnly(false)
  assert.deepEqual([...f.pending.keys()], [1])
  f.runFrame(1)
  assert.equal(f.textarea.style.height, '121px')
  f.textarea.scrollHeight = 198
  f.textarea.dispatchEvent(new Event('input'))
  assert.equal(f.textarea.style.height, '198px')
  assert.equal(f.pending.size, 0)
})

test('Raw retired resize delivery cannot measure or release the successor after a preview round trip', t => {
  const f = fixture()
  t.after(() => f.destroy())
  const old = f.callbacks[0]
  f.clickToggle()
  assert.equal(f.preview.children.length, 1)
  assert.deepEqual(f.cancelled, [1])
  assert.equal(f.pending.size, 0)
  const retiredFrame = f.preview.children[0]
  f.clickToggle()
  assert.deepEqual(f.preview.children, [])
  assert.equal(getEventListeners(retiredFrame, 'load').length, 0)
  assert.deepEqual([...f.pending.keys()], [2])
  f.textarea.scrollHeight = 146
  const height = f.textarea.style.height
  old()
  assert.equal(f.textarea.style.height, height, 'retired resize changed the current textarea')
  f.instance.setReadOnly(false)
  assert.deepEqual([...f.pending.keys()], [2], 'retired delivery released a live reservation')
  f.runFrame(2)
  assert.equal(f.textarea.style.height, '146px')
  assert.equal(f.pending.size, 0)
})

test('Raw cancels a resize handle returned after its lifetime was retired during scheduling', t => {
  const f = fixture()
  t.after(() => f.destroy())
  f.runFrame(1)
  f.beforeSchedule(() => f.controller.abort())
  f.instance.setReadOnly(false)
  assert.equal(f.controller.signal.aborted, true)
  assert.deepEqual(f.cancelled, [2])
  assert.equal(f.pending.size, 0)
  const height = f.textarea.style.height
  f.textarea.scrollHeight = 200
  f.callbacks[1]()
  assert.equal(f.textarea.style.height, height)
})

for (const retirement of ['focus', 'destroy']) {
  test('Raw disposes a provisional preview when ' + retirement + ' retires it during mounting', t => {
    const f = fixture()
    t.after(() => f.destroy())
    f.beforeFrameAppend(() => {
      f.beforeFrameAppend(undefined)
      if (retirement === 'focus') f.instance.focus()
      else f.instance.destroy()
    })
    f.clickToggle()
    assert.equal(f.frames().length, 1)
    const retiredFrame = f.frames()[0]
    assert.deepEqual(f.preview.children, [], 'retired preview remained attached')
    assert.equal(retiredFrame.parentNode, null)
    assert.equal(getEventListeners(retiredFrame, 'load').length, 0)
    assert.deepEqual(f.instance.read(), { html: '<p>Hello</p>' })
    if (retirement === 'focus') {
      assert.equal(f.toggle.attributes.get('aria-pressed'), 'false')
      assert.equal(f.textarea.style.display, '')
      assert.equal(f.pending.size, 1)
      f.clickToggle()
      assert.deepEqual(f.preview.children, [f.frames()[1]])
      assert.equal(getEventListeners(f.frames()[1], 'load').length, 1)
    }
    f.destroy()
    assert.deepEqual(f.preview.children, [])
    assert.equal(f.pending.size, 0)
  })
}

test('Raw retains the newer preview created while an obsolete preview mounts', t => {
  const f = fixture()
  t.after(() => f.destroy())
  f.beforeFrameAppend(() => {
    f.beforeFrameAppend(undefined)
    f.instance.update({ html: '<p>Newer content</p>' })
  })
  f.clickToggle()
  assert.equal(f.frames().length, 2)
  const [retiredFrame, currentFrame] = f.frames()
  assert.deepEqual(f.instance.read(), { html: '<p>Newer content</p>' })
  assert.deepEqual(f.preview.children, [currentFrame])
  assert.equal(getEventListeners(retiredFrame, 'load').length, 0)
  assert.equal(getEventListeners(currentFrame, 'load').length, 1)
  f.clickToggle()
  assert.deepEqual(f.preview.children, [])
  assert.equal(getEventListeners(currentFrame, 'load').length, 0)
})

test('Raw preserves a successor preview created during predecessor cleanup', t => {
  const f = fixture()
  t.after(() => f.destroy())
  f.clickToggle()
  const original = f.frames()[0]
  f.afterFrameRemove(() => {
    f.afterFrameRemove(undefined)
    f.instance.update({ html: '<p>Newest content</p>' })
  })
  f.instance.update({ html: '<p>Intermediate content</p>' })
  assert.deepEqual(f.instance.read(), { html: '<p>Newest content</p>' })
  assert.equal(f.frames().length, 2, 'obsolete replacement must not mount after a successor')
  assert.equal(getEventListeners(original, 'load').length, 0)
  assert.deepEqual(f.preview.children, [f.frames()[1]])
  // Instance disposal itself must release the projection, before the core
  // aborts its lifetime signal. Otherwise the signal masks lost ownership.
  f.instance.destroy()
  assert.equal(f.controller.signal.aborted, false)
  assert.deepEqual(f.preview.children, [])
  assert.equal(getEventListeners(f.frames()[1], 'load').length, 0)
})
