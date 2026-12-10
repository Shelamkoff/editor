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

// First-document admission is exercised with real EventTarget/AbortSignal
// and the production dynamic-import boundary. No HTML parser or layout is
// simulated: retire the admitted resource before the child initializer runs.
function admissionFixture() {
  const h = fixture()
  const child = { URL: 'about:srcdoc' }
  const observers = []
  h.frame.contentDocument = child
  h.frame.hasAttribute = name => name === 'srcdoc' && !!h.frame.srcdoc
  h.frame.ownerDocument.defaultView.MutationObserver = class {
    constructor(callback) {
      this.callback = callback
      this.target = null
      this.disconnects = 0
      observers.push(this)
    }
    observe(target) { this.target = target }
    disconnect() { this.target = null; this.disconnects++ }
  }
  return { ...h, child, observers, load() { h.frame.dispatchEvent(new Event('load')) } }
}

// A non-admitted load must settle readiness rather than leave a permanently
// pending projection. The sentinel also makes regressions fail without hanging.
const readiness = projection => Promise.race([
  projection.ready,
  new Promise(resolve => setImmediate(() => resolve('pending'))),
])

test('embedded HTML retires a connected frame whose loaded document is unavailable', async () => {
  const h = admissionFixture()
  const projection = h.mount()
  try {
    h.frame.contentDocument = null
    h.load()
    assert.equal(await readiness(projection), false)
    assertReleased(h)
    assert.deepEqual(h.observers, [])
  } finally { projection.destroy() }
})

for (const replacement of ['source', 'document']) {
  test('embedded HTML rejects a loaded ' + replacement + ' other than its initial document', async () => {
    const h = admissionFixture()
    const projection = h.mount()
    try {
      if (replacement === 'source') h.frame.srcdoc = '<p>Replacement document</p>'
      else h.frame.contentDocument = { URL: 'about:blank' }
      h.load()
      assert.equal(await readiness(projection), false)
      assertReleased(h)
      assert.deepEqual(h.observers, [])
    } finally { projection.destroy() }
  })
}

test('embedded HTML does not acquire observers when reading the loaded document retires its owner', async () => {
  const h = admissionFixture()
  const projection = h.mount()
  try {
    let reads = 0, validationReads = 0
    Object.defineProperty(h.frame, 'contentDocument', { get() {
      reads++
      h.controller.abort()
      return h.child
    } })
    const hasAttribute = h.frame.hasAttribute
    h.frame.hasAttribute = name => { validationReads++; return hasAttribute(name) }
    h.load()
    assert.equal(reads, 1, 'admission reread the document after retirement')
    assert.equal(validationReads, 0, 'retired admission inspected the source')
    assert.equal(await readiness(projection), false)
    assertReleased(h)
    assert.deepEqual(h.observers, [], 'retired admission acquired an observer')
  } finally { projection.destroy() }
})

test('embedded HTML never admits a replacement document returned during first-document capture', async () => {
  const h = admissionFixture()
  const projection = h.mount()
  try {
    // The first read observes the expected document, then the platform
    // replaces it. Even another about:srcdoc document is not the first owner.
    let current = h.child, replacementReads = 0
    const replacement = { get URL() { replacementReads++; return 'about:srcdoc' } }
    Object.defineProperty(h.frame, 'contentDocument', { get() {
      const observed = current
      current = replacement
      return observed
    } })
    h.load()
    assert.equal(replacementReads, 0, 'admission inspected a replacement document')
    assert.deepEqual(h.observers, [], 'replacement document acquired the original admission')
    assert.equal(await readiness(projection), false)
    assertReleased(h)
  } finally { projection.destroy() }
})

test('embedded HTML releases the admitted observer when retired before asynchronous initialization', async () => {
  const h = admissionFixture()
  const projection = h.mount()
  try {
    h.load()
    assert.equal(h.observers.length, 1)
    const [observer] = h.observers
    assert.equal(observer.target, h.container)
    h.controller.abort()
    assert.equal(await readiness(projection), false)
    assert.equal(observer.target, null)
    assert.equal(observer.disconnects, 1)
    assertReleased(h)
    observer.callback([{ removedNodes: [h.frame] }])
    projection.destroy()
    assert.equal(observer.disconnects, 1)
  } finally { projection.destroy() }
})

test('embedded HTML retires an admitted document when a subsequent load replaces it', async () => {
  const h = admissionFixture()
  const projection = h.mount()
  try {
    h.load()
    assert.equal(h.observers.length, 1)
    const [observer] = h.observers
    h.frame.contentDocument = { URL: 'about:srcdoc' }
    h.load()
    assert.equal(await readiness(projection), false)
    assert.equal(observer.disconnects, 1)
    assert.equal(h.observers.length, 1)
    assertReleased(h)
  } finally { projection.destroy() }
})

// Registration itself is an acquisition boundary. Use real EventTargets and
// check their retained listeners, including failures after native registration.
for (const registration of ['load', 'abort']) {
  test('embedded HTML releases listeners when ' + registration + ' registration fails after acquisition', () => {
    const h = fixture()
    const target = registration === 'load' ? h.frame : h.controller.signal
    const add = target.addEventListener
    const failure = new Error('Listener registration failed')
    target.addEventListener = function (type, listener, options) {
      add.call(this, type, listener, options)
      if (type === registration) throw failure
    }
    assert.throws(h.mount, error => error === failure)
    assert.deepEqual(h.events, [], 'failed registration must not mount the frame')
    assertReleased(h)
  })
}

test('embedded HTML cancels admission if abort happens before its listener is registered', async () => {
  const h = fixture()
  const add = h.controller.signal.addEventListener
  h.controller.signal.addEventListener = function (type, listener, options) {
    if (type === 'abort') h.controller.abort()
    // Native AbortSignal does not deliver a previous abort to a new listener.
    return add.call(this, type, listener, options)
  }
  const projection = h.mount()
  try {
    assert.equal(h.controller.signal.aborted, true)
    assert.equal(await readiness(projection), false)
    assert.deepEqual(h.events, [])
    assertReleased(h)
  } finally { projection.destroy() }
})

test('embedded HTML releases listeners when registration both aborts and throws', () => {
  const h = fixture()
  const add = h.controller.signal.addEventListener
  const failure = new Error('Cancelled registration failed')
  h.controller.signal.addEventListener = function (type, listener, options) {
    if (type === 'abort') h.controller.abort()
    add.call(this, type, listener, options)
    if (type === 'abort') throw failure
  }
  assert.throws(h.mount, error => error === failure)
  assert.deepEqual(h.events, [])
  assertReleased(h)
})

test('embedded HTML skips source preparation when abort is delivered during registration', async () => {
  let prepares = 0
  const h = fixture({ prepareSource() { prepares++ } })
  const add = h.controller.signal.addEventListener
  h.controller.signal.addEventListener = function (type, listener, options) {
    add.call(this, type, listener, options)
    if (type === 'abort') h.controller.abort()
  }
  const projection = h.mount()
  try {
    assert.equal(await readiness(projection), false)
    assert.equal(prepares, 0, 'retired admission started preparing its source')
    assert.deepEqual(h.events, [])
    assertReleased(h)
  } finally { projection.destroy() }
})

for (const disposal of ['explicit destroy', 'owner abort']) {
  test('embedded HTML releases independent resources after observer cleanup fails during ' + disposal, async () => {
    const h = admissionFixture()
    const projection = h.mount()
    const failure = new Error('Observer cleanup failed')
    let notifications = 0
    h.frame.addEventListener('error', () => notifications++)
    try {
      h.load()
      assert.equal(h.observers.length, 1)
      const [observer] = h.observers
      assert.equal(observer.target, h.container)
      const disconnect = observer.disconnect.bind(observer)
      observer.disconnect = () => { disconnect(); throw failure }
      if (disposal === 'explicit destroy') {
        assert.throws(projection.destroy, error => error === failure)
        assert.equal(notifications, 0)
      } else {
        h.controller.abort()
        assert.equal(notifications, 1)
      }
      assert.equal(await readiness(projection), false)
      assertReleased(h)
      assert.equal(observer.target, null)
      projection.destroy()
      observer.callback([{ removedNodes: [h.frame] }])
      assert.equal(observer.disconnects, 1)
      assert.equal(notifications, disposal === 'owner abort' ? 1 : 0)
    } finally { projection.destroy() }
  })
}
