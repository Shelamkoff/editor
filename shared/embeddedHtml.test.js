import test from 'node:test'
import assert from 'node:assert/strict'
import { getEventListeners } from 'node:events'
import { mountEmbeddedHtml } from './embeddedHtml.js'

// Model only the synchronous mounting boundary. Native srcdoc admission,
// layout and scriptless author content belong to the browser fixtures.
function fixture({ beforeSource, afterSource, beforeAppend, afterAppend, prepareSource } = {}) {
  const controller = new AbortController()
  const events = []
  const doc = { defaultView: { Event } }
  const frame = Object.assign(new EventTarget(), {
    ownerDocument: doc, parentNode: null, style: {}, attributes: new Map(),
    setAttribute(name, value) { this.attributes.set(name, String(value)) },
    remove() {
      events.push('remove')
      const parent = this.parentNode
      if (!parent) return
      parent.children.splice(parent.children.indexOf(this), 1)
      this.parentNode = null
    },
  })
  let source = ''
  Object.defineProperty(frame, 'srcdoc', {
    get() { return source },
    set(value) {
      events.push('source')
      beforeSource?.(controller)
      source = value
      afterSource?.(controller)
    },
  })
  Object.defineProperty(frame, 'isConnected', { get() { return this.parentNode !== null } })
  doc.createElement = name => {
    assert.equal(name, 'iframe')
    return frame
  }
  if (prepareSource) doc.defaultView.trustedTypes = {
    createPolicy(_name, policy) {
      return { createHTML(value) { prepareSource(controller); return policy.createHTML(value) } }
    },
  }
  const makeContainer = () => ({
    ownerDocument: doc, children: [],
    append(node) {
      if (node.parentNode) node.remove()
      node.parentNode = this
      this.children.push(node)
    },
  })
  const container = makeContainer(), foreign = makeContainer()
  const attach = container.append.bind(container)
  container.append = node => {
    events.push('append')
    beforeAppend?.(controller)
    attach(node)
    afterAppend?.(controller, node, foreign)
  }
  const mount = () => mountEmbeddedHtml(container, '<p>Author content</p>', {
    signal: controller.signal, minimumHeight: 100, title: 'Preview',
  })
  return { mount, controller, frame, container, foreign, events }
}

function assertReleased(h) {
  assert.deepEqual(h.container.children, [])
  assert.equal(h.frame.parentNode, null)
  assert.equal(getEventListeners(h.frame, 'load').length, 0)
  assert.equal(getEventListeners(h.controller.signal, 'abort').length, 0)
}

test('embedded HTML mounts its own frame and releases it once before admission', async () => {
  const h = fixture()
  const projection = h.mount()
  assert.equal(projection.element, h.frame)
  assert.deepEqual(h.container.children, [h.frame])
  assert.equal(h.frame.attributes.get('sandbox'), 'allow-same-origin')
  assert.equal(h.frame.title, 'Preview')
  assert.match(h.frame.style.cssText, /min-height:100px/)
  assert.ok(h.frame.srcdoc.startsWith('<!doctype html>'))
  assert.equal(getEventListeners(h.frame, 'load').length, 1)
  assert.equal(getEventListeners(h.controller.signal, 'abort').length, 1)
  projection.destroy()
  projection.destroy()
  assert.equal(await projection.ready, false)
  assert.deepEqual(h.events, ['source', 'append', 'remove'])
  assertReleased(h)
})

test('embedded HTML skips mounting after its source preparation retires the owner', async () => {
  const h = fixture({ prepareSource: controller => controller.abort() })
  const projection = h.mount()
  assert.equal(await projection.ready, false)
  assert.deepEqual(h.events, [], 'source preparation retired the projection before its DOM write')
  assertReleased(h)
})

test('embedded HTML skips append when assigning srcdoc retires the owner', async () => {
  const h = fixture({ afterSource: controller => controller.abort() })
  const projection = h.mount()
  assert.equal(await projection.ready, false)
  assert.deepEqual(h.events, ['source'])
  assertReleased(h)
})

for (const stage of ['beforeAppend', 'afterAppend']) {
  test('embedded HTML releases a frame when cancellation occurs ' + stage, async () => {
    const h = fixture({ [stage]: controller => controller.abort() })
    const projection = h.mount()
    assert.equal(await projection.ready, false)
    assertReleased(h)
    assert.deepEqual(h.events, ['source', 'append', 'remove'])
    projection.destroy()
    assert.deepEqual(h.events, ['source', 'append', 'remove'])
  })
}

test('embedded HTML releases a late attachment even when append throws after cancellation', () => {
  const failure = new Error('Host append failed')
  const h = fixture({ beforeAppend: controller => controller.abort(), afterAppend() { throw failure } })
  assert.throws(h.mount, error => error === failure)
  assertReleased(h)
  assert.deepEqual(h.events, ['source', 'append', 'remove'])
})

test('embedded HTML releases an ordinary failed append and preserves the initiating error', () => {
  const failure = new Error('Host append failed')
  const h = fixture({ afterAppend() { throw failure } })
  assert.throws(h.mount, error => error === failure)
  assertReleased(h)
  assert.deepEqual(h.events, ['source', 'append', 'remove'])
})

test('embedded HTML cannot remove a late frame adopted by another container', async () => {
  const h = fixture({
    beforeAppend: controller => controller.abort(),
    afterAppend(_controller, node, foreign) { foreign.append(node) },
  })
  const projection = h.mount()
  assert.equal(await projection.ready, false)
  assert.deepEqual(h.container.children, [])
  assert.deepEqual(h.foreign.children, [h.frame])
  assert.equal(h.frame.parentNode, h.foreign)
  assert.equal(getEventListeners(h.frame, 'load').length, 0)
  assert.equal(getEventListeners(h.controller.signal, 'abort').length, 0)
  projection.destroy()
  assert.deepEqual(h.foreign.children, [h.frame])
})

test('embedded HTML never mounts for an already aborted owner', async () => {
  const h = fixture()
  h.controller.abort()
  const projection = h.mount()
  assert.equal(await projection.ready, false)
  assert.deepEqual(h.events, [])
  assertReleased(h)
})
