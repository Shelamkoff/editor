// @ts-nocheck
import test from 'node:test'
import assert from 'node:assert/strict'
import { getEventListeners } from 'node:events'
import { InlinePopupHost } from './InlinePopupHost.js'

class FakeElement {
  constructor(ownerDocument) {
    this.ownerDocument = ownerDocument
    this.parentNode = null
    this.children = []
    this.style = { removeProperty() {}, setProperty() {} }
    this.scrollHeight = 36
    this.scrollWidth = 36
    this.isRoot = false
    this.failAttach = false
    this.failLayout = false
    this.onMeasure = null
  }

  get isConnected() { return this.isRoot || Boolean(this.parentNode?.isConnected) }
  contains(target) {
    for (let cursor = target; cursor; cursor = cursor.parentNode) {
      if (cursor === this) return true
    }
    return false
  }
  appendChild(child) {
    child.remove()
    this.children.push(child)
    child.parentNode = this
    if (this.failAttach) {
      this.failAttach = false
      throw new Error('append failed after insertion')
    }
    return child
  }
  remove() {
    if (!this.parentNode) return
    const items = this.parentNode.children
    items.splice(items.indexOf(this), 1)
    this.parentNode = null
  }
  getBoundingClientRect() {
    if (this.failLayout) throw new Error('layout failed')
    this.onMeasure?.()
    return { left: 8, top: 40, bottom: 60, width: 80, height: 20 }
  }
}

function fixture() {
  const listeners = new Map()
  const ownerDocument = {
    defaultView: {
      HTMLElement: FakeElement,
      AbortController,
      innerWidth: 1200,
      innerHeight: 800,
      addEventListener(event, listener) { listeners.set(event, listener) },
    },
    documentElement: { clientWidth: 1200 },
    createElement() { return new FakeElement(ownerDocument) },
    addEventListener() {},
    removeEventListener() {},
  }
  const root = ownerDocument.createElement('div')
  root.isRoot = true
  const anchor = ownerDocument.createElement('span')
  root.appendChild(anchor)
  const host = new InlinePopupHost({ root })
  return { root, anchor, host, listeners, create: () => ownerDocument.createElement('div') }
}

test('popup placement tracks measured caret geometry and falls back to the owning field', () => {
  const { root, anchor, host, listeners, create } = fixture()
  let caret = { left: 380, top: 140, bottom: 160 }
  const handle = host.showPopup('mention', anchor, create(), undefined, () => caret)
  const surface = root.children[1]
  assert.equal(surface.style.left, '380px')
  assert.equal(surface.style.top, '164px')

  caret = { left: 1187, top: 760, bottom: 780 }
  listeners.get('scroll')()
  assert.equal(surface.style.left, '1112px')
  assert.equal(surface.style.top, '736px')

  caret = null
  listeners.get('resize')()
  assert.equal(surface.style.left, '8px')
  assert.equal(surface.style.top, '64px')
  handle.close()
  assert.deepEqual(root.children, [anchor])
})

test('failed initial popup measurement detaches surface and invokes cleanup once', () => {
  const { root, anchor, host, create } = fixture()
  let released = 0
  anchor.failLayout = true
  assert.throws(() => host.showPopup('first', anchor, create(), () => released++), /layout failed/)
  assert.deepEqual(root.children, [anchor])
  assert.equal(released, 1)
  anchor.failLayout = false
  const handle = host.showPopup('next', anchor, create(), () => released++)
  assert.equal(root.children.length, 2)
  handle.close()
  host.destroy()
  assert.equal(root.children.length, 1)
  assert.equal(released, 2)
})

test('DOM attach failure after insertion rolls back popup and cleanup', () => {
  const { root, anchor, host, create } = fixture()
  let released = 0
  root.failAttach = true
  assert.throws(() => host.showPopup('first', anchor, create(), () => released++), /append failed after insertion/)
  assert.deepEqual(root.children, [anchor])
  assert.equal(released, 1)
  host.destroy()
  assert.equal(released, 1)
})

test('reentrant successor popup survives stale handle and initial positioning', () => {
  const { root, anchor, host, create } = fixture()
  const released = []
  let successor
  anchor.onMeasure = () => {
    if (successor) return
    // Prevent recursive measurement of the same anchor while opening successor.
    anchor.onMeasure = null
    successor = host.showPopup('successor', anchor, create(), () => released.push('successor'))
  }
  const stale = host.showPopup('retired', anchor, create(), () => released.push('retired'))
  assert.deepEqual(released, ['retired'])
  assert.equal(root.children.length, 2)
  stale.close()
  assert.equal(root.children.length, 2, 'stale close must not retire successor')
  successor.close()
  host.destroy()
  assert.deepEqual(released, ['retired', 'successor'])
  assert.deepEqual(root.children, [anchor])
})

test('later resize layout failure retires popup without leaking surface', () => {
  const { root, anchor, host, listeners, create } = fixture()
  let released = 0
  const handle = host.showPopup('first', anchor, create(), () => released++)
  assert.equal(root.children.length, 2)
  anchor.failLayout = true
  const warn = console.warn
  try {
    console.warn = () => {}
    listeners.get('resize')()
  } finally {
    console.warn = warn
  }
  assert.deepEqual(root.children, [anchor])
  assert.equal(released, 1)
  handle.close()
  host.destroy()
  assert.equal(released, 1)
})

test('a retired outside-mousedown listener cannot close a successor popup', async () => {
  const { root, anchor, host, create } = fixture()
  const captured = []
  const ownerDocument = root.ownerDocument
  ownerDocument.addEventListener = (name, listener) => {
    if (name === 'mousedown') captured.push(listener)
  }
  ownerDocument.removeEventListener = () => {}
  const releases = []
  host.showPopup('first', anchor, create(), () => releases.push('first'))
  await Promise.resolve()
  assert.equal(captured.length, 1)
  const stale = captured[0]

  const successor = host.showPopup('second', anchor, create(), () => releases.push('second'))
  await Promise.resolve()
  assert.equal(root.children.length, 2)
  stale({ target: create() })
  assert.equal(root.children.length, 2, 'old captured listener has no successor authority')
  assert.deepEqual(releases, ['first'])
  successor.close()
  assert.deepEqual(releases, ['first', 'second'])
  host.destroy()
})

test('failure to install deferred popup listener retires only its own surface', async () => {
  const { root, anchor, host, create } = fixture()
  root.ownerDocument.addEventListener = () => { throw new Error('outside registration failed') }
  let released = 0
  const warn = console.warn
  try {
    console.warn = () => {}
    host.showPopup('owner', anchor, create(), () => released++)
    await Promise.resolve()
  } finally {
    console.warn = warn
  }
  assert.deepEqual(root.children, [anchor])
  assert.equal(released, 1)
  host.destroy()
  assert.equal(released, 1)
})

test('popup refuses to adopt editor-owned nodes and keeps the active presentation intact', () => {
  const { root, anchor, host, create } = fixture()
  const events = []
  const active = host.showPopup('active', anchor, create(), () => events.push('active'))
  assert.equal(root.children.length, 2)

  // This previously moved the editable anchor under popup, then removed it
  // from the editor when the popup closed.
  assert.throws(
    () => host.showPopup('invalid', anchor, anchor, () => events.push('invalid')),
    /Popup requires owning-document HTML elements/,
  )
  assert.equal(root.children[0], anchor)
  assert.equal(root.contains(anchor), true)
  assert.equal(root.children.length, 2, 'invalid content must not close the active popup')
  assert.deepEqual(events, [])

  const ownedControl = create()
  root.appendChild(ownedControl)
  assert.throws(() => host.showPopup('invalid-control', anchor, ownedControl), /Popup requires/)
  assert.equal(root.contains(ownedControl), true)

  active.close()
  assert.equal(root.contains(anchor), true)
  assert.equal(root.contains(ownedControl), true)
  assert.deepEqual(events, ['active'])
  host.destroy()
})

test('popup rejects connected content borrowed from another editor in the same document', () => {
  const { root, anchor, host, create } = fixture()
  const foreignRoot = create()
  foreignRoot.isRoot = true
  const control = create()
  foreignRoot.appendChild(control)
  assert.equal(control.isConnected, true)
  assert.equal(root.contains(control), false)

  assert.throws(
    () => host.showPopup('borrowed', anchor, control),
    /Popup requires owning-document HTML elements/,
  )
  assert.equal(foreignRoot.contains(control), true)
  assert.equal(root.children.length, 1)
  host.destroy()
})

test('popup cannot steal content owned by a disconnected application subtree', () => {
  const { root, anchor, host, create } = fixture()
  const releases = []
  const active = host.showPopup('active', anchor, create(), () => releases.push('active'))
  const currentPopup = root.children[1]
  const detachedApplication = create()
  const borrowed = create()
  detachedApplication.appendChild(borrowed)
  assert.equal(borrowed.isConnected, false)
  assert.equal(root.contains(borrowed), false)

  assert.throws(
    () => host.showPopup('borrowed', anchor, borrowed, () => releases.push('borrowed')),
    /Popup requires owning-document HTML elements/,
  )
  assert.equal(detachedApplication.children[0], borrowed, 'popup adopted a foreign detached node')
  assert.equal(root.children[1], currentPopup, 'invalid popup closed a valid presentation')
  assert.deepEqual(releases, [], 'a rejected request cannot own the foreign disposer')
  active.close()
  assert.deepEqual(releases, ['active'])
  host.destroy()
  assert.equal(detachedApplication.children[0], borrowed)
})

test('popup removed by custom-element disconnect cannot retire a reentrant successor', () => {
  const { root, anchor, host, create } = fixture()
  const destroyed = []
  host.showPopup('old', anchor, create(), () => destroyed.push('old'))
  const oldPopup = root.children[1]
  const remove = oldPopup.remove.bind(oldPopup)
  let successor = null
  let invoked = false
  oldPopup.remove = () => {
    remove()
    if (invoked) return
    invoked = true
    successor = host.showPopup('successor', anchor, create(), () => destroyed.push('successor'))
  }

  host.hidePopup()
  assert.deepEqual(destroyed, ['old'], 'the new cleanup must not run with the old popup')
  assert.equal(root.children.length, 2, 'successor must remain mounted')
  successor.close()
  assert.deepEqual(root.children, [anchor])
  assert.deepEqual(destroyed, ['old', 'successor'])
  host.destroy()
  assert.deepEqual(destroyed, ['old', 'successor'], 'each owner is released once')
})

test('reentry from outside-listener removal retains successor ownership', async () => {
  const { root, anchor, host, create } = fixture()
  const destroyed = []
  host.showPopup('old', anchor, create(), () => destroyed.push('old'))
  await Promise.resolve()

  const ownerDocument = root.ownerDocument
  let next = null
  let invoked = false
  ownerDocument.removeEventListener = () => {
    if (invoked) return
    invoked = true
    next = host.showPopup('successor', anchor, create(), () => destroyed.push('successor'))
  }

  host.hidePopup()
  assert.deepEqual(destroyed, ['old'])
  assert.equal(root.children.length, 2)
  next.close()
  assert.deepEqual(root.children, [anchor])
  assert.deepEqual(destroyed, ['old', 'successor'])
  host.destroy()
})

test('observer teardown failure still releases popup and invokes author cleanup once', () => {
  const { root, anchor, host, create } = fixture()
  const originalCtor = root.ownerDocument.defaultView.MutationObserver
  let disconnected = 0
  root.ownerDocument.defaultView.MutationObserver = class {
    observe() {}
    disconnect() {
      disconnected++
      throw new Error('observer disconnect failed')
    }
  }
  const released = []
  try {
    const handle = host.showPopup('owner', anchor, create(), () => released.push('cleanup'))
    assert.equal(root.children.length, 2)
    assert.doesNotThrow(() => handle.close(),
      'a faulty observer turned normal popup disposal into a thrown editor error')
    assert.equal(disconnected, 1)
    assert.deepEqual(root.children, [anchor],
      'observer failure left a transient popup attached to the editor')
    assert.deepEqual(released, ['cleanup'])
    handle.close()
    host.destroy()
    assert.deepEqual(released, ['cleanup'])
  } finally {
    root.ownerDocument.defaultView.MutationObserver = originalCtor
  }
})

test('outside-listener removal failure does not strand the popup or author cleanup', async () => {
  const { root, anchor, host, create } = fixture()
  const released = []
  const document = root.ownerDocument
  const originalRemove = document.removeEventListener
  document.removeEventListener = () => { throw new Error('outside handler removal failed') }
  try {
    host.showPopup('owner', anchor, create(), () => released.push('cleanup'))
    await Promise.resolve()
    assert.equal(root.children.length, 2)
    assert.doesNotThrow(() => host.hidePopup())
    assert.deepEqual(root.children, [anchor],
      'listener error left the old presentation mounted')
    assert.deepEqual(released, ['cleanup'])
    host.destroy()
    assert.deepEqual(released, ['cleanup'])
  } finally {
    document.removeEventListener = originalRemove
  }
})

test('popup cleanup must not remove a surface adopted by another application root', () => {
  const { root, anchor, host, create } = fixture()
  const releases = []
  const handle = host.showPopup('owner', anchor, create(), () => releases.push('owner'))
  const surface = root.children[1]
  const outside = create()
  outside.isRoot = true
  outside.appendChild(surface)
  assert.equal(surface.parentNode, outside)
  handle.close()
  assert.deepEqual(root.children, [anchor])
  assert.deepEqual(outside.children, [surface],
    'retired popup stole a surface another root had adopted')
  assert.deepEqual(releases, ['owner'])
  host.destroy()
  assert.deepEqual(outside.children, [surface])
})
test('popup admission cannot steal content adopted by read-only preflight', () => {
  const { root, anchor, create } = fixture()
  const content = create()
  const foreign = create()
  let checks = 0
  let released = 0
  const host = new InlinePopupHost({
    root,
    isReadOnly() {
      if (++checks === 1) foreign.appendChild(content)
      return false
    },
  })
  assert.throws(
    () => host.showPopup('owner', anchor, content, () => released++),
    /Popup requires owning-document HTML elements/,
    'the host stole content adopted after its initial admission check',
  )
  assert.equal(checks, 1, 'preflight was not exercised')
  assert.deepEqual(foreign.children, [content])
  assert.deepEqual(root.children, [anchor],
    'rejected content unexpectedly mounted a popup shell')
  assert.equal(released, 0,
    'a rejected request must not invoke a cleanup now owned by another UI')
  host.destroy()
})

test('popup mount refuses content adopted during connected DOM insertion', () => {
  const { root, anchor, create } = fixture()
  const content = create()
  const foreign = create()
  const originalAppend = root.appendChild.bind(root)
  const released = []
  let detached = false
  root.appendChild = child => {
    const result = originalAppend(child)
    if (!detached && child !== anchor) {
      detached = true
      foreign.appendChild(content)
    }
    return result
  }

  const host = new InlinePopupHost({ root })
  assert.throws(
    () => host.showPopup('owner', anchor, content, () => released.push('cleanup')),
    /Popup content ownership changed during mounting/,
    'the host published an empty popup after its child was adopted elsewhere',
  )
  assert.equal(detached, true)
  assert.deepEqual(foreign.children, [content],
    'failed mount reclaimed another DOM owner\'s content')
  assert.deepEqual(root.children, [anchor],
    'a failed mount left an empty popup attached to the editor')
  assert.deepEqual(released, ['cleanup'],
    'provisional popup cleanup did not settle exactly once')
  host.destroy()
  assert.deepEqual(released, ['cleanup'])
})
test('popup surface adopted by another root during insertion survives failed mount', () => {
  const { root, anchor, create } = fixture()
  const outside = create()
  outside.isRoot = true
  const originalAppend = root.appendChild.bind(root)
  let adopted
  root.appendChild = child => {
    const result = originalAppend(child)
    if (child !== anchor) {
      outside.appendChild(child)
      adopted = child
    }
    return result
  }
  const host = new InlinePopupHost({ root })
  const cleaned = []
  assert.throws(
    () => host.showPopup('owner', anchor, create(), () => cleaned.push('once')),
    /Popup surface ownership changed during mounting/,
    'popup mounted even though a newer owner adopted its shell',
  )
  assert.deepEqual(root.children, [anchor])
  assert.deepEqual(outside.children, [adopted],
    'rollback removed a popup node from its newer DOM owner')
  assert.deepEqual(cleaned, ['once'])
  host.destroy()
  assert.deepEqual(outside.children, [adopted])
  assert.deepEqual(cleaned, ['once'])
})

test('old popup cleanup cannot redirect new popup content into its own subtree', () => {
  const { root, anchor, host, create } = fixture()
  const pending = create()
  const outside = create()
  const old = host.showPopup('old', anchor, create(), () => {
    outside.appendChild(pending)
  })
  let newCleanup = 0
  assert.throws(
    () => host.showPopup('new', anchor, pending, () => newCleanup++),
    /Popup requires owning-document HTML elements/,
    'cleanup of retired popup stole a newer popup input before its mount',
  )
  assert.deepEqual(outside.children, [pending])
  assert.deepEqual(root.children, [anchor])
  assert.equal(newCleanup, 0, 'never-acquired content cleanup was invoked')
  old.close()
  host.destroy()
})

// Model only the platform ownership boundary. Node supplies real event
// registration/removal and AbortSignal semantics; no DOM layout, bubbling or
// native observer delivery is simulated by the editor under test.
function lifetimeFixture() {
  const h = fixture()
  const document = h.root.ownerDocument, view = document.defaultView
  const windowEvents = new EventTarget(), documentEvents = new EventTarget()
  const observers = [], registrations = [], documentRegistrations = []
  // DOM accepts a boolean capture flag. Normalize it for Node's EventTarget,
  // whose removeEventListener boolean overload differs from browsers.
  const options = value => typeof value === 'boolean' ? { capture: value } : value
  view.Node = FakeElement
  view.addEventListener = (name, listener, config) => {
    registrations.push({ name, listener, signal: config?.signal })
    windowEvents.addEventListener(name, listener, options(config))
  }
  document.addEventListener = (name, listener, config) => {
    documentRegistrations.push({ name, listener })
    documentEvents.addEventListener(name, listener, options(config))
  }
  document.removeEventListener = (name, listener, config) => documentEvents.removeEventListener(name, listener, options(config))
  view.MutationObserver = class {
    constructor(callback) { this.callback = callback; this.connected = false; this.disconnects = 0; observers.push(this) }
    observe(target, config) { this.target = target; this.config = config; this.connected = true }
    disconnect() { this.connected = false; this.disconnects++ }
    deliver() { if (this.connected) this.callback([{ type: 'childList', target: this.target }]) }
  }
  const mouseDown = target => {
    const event = new Event('mousedown')
    // Only the event target is supplied by the DOM boundary double.
    Object.defineProperty(event, 'target', { value: target })
    documentEvents.dispatchEvent(event)
  }
  return { ...h, windowEvents, documentEvents, registrations, documentRegistrations, observers, mouseDown }
}

test('inside clicks preserve the popup; an outside click releases its actual event and observation resources', async t => {
  const h = lifetimeFixture(), content = h.create(), inside = h.create(), anchorChild = h.create()
  t.after(() => h.host.destroy())
  content.appendChild(inside)
  h.anchor.appendChild(anchorChild)
  const disposed = []
  let measurements = 0
  const handle = h.host.showPopup('mention', h.anchor, content, () => disposed.push('closed'), () => {
    measurements++
    return { left: 80, top: 100, bottom: 120 }
  })
  const surface = h.root.children[1]
  assert.equal(surface.children[0], content)
  await Promise.resolve() // outside listener is deliberately deferred until the opening turn ends
  assert.equal(getEventListeners(h.documentEvents, 'mousedown').length, 1)
  for (const name of ['resize', 'scroll']) assert.equal(getEventListeners(h.windowEvents, name).length, 1)
  assert.equal(h.observers.length, 1)
  assert.equal(h.observers[0].target, h.root)
  assert.deepEqual(h.observers[0].config, { childList: true, subtree: true })
  assert.ok(h.registrations.every(({ signal }) => signal instanceof AbortSignal && !signal.aborted))
  for (const target of [h.anchor, anchorChild, content, inside, surface, null]) {
    h.mouseDown(target)
    assert.equal(h.root.children[1], surface, 'an inside or non-node event closed the active popup')
    assert.deepEqual(disposed, [])
  }
  h.windowEvents.dispatchEvent(new Event('resize'))
  assert.ok(measurements > 1, 'live resize did not reach the anchor measurement')
  h.mouseDown(h.create())
  assert.deepEqual(h.root.children, [h.anchor])
  assert.deepEqual(disposed, ['closed'])
  assert.ok(h.registrations.every(({ signal }) => signal.aborted))
  assert.equal(h.observers[0].connected, false)
  assert.equal(h.observers[0].disconnects, 1)
  for (const name of ['resize', 'scroll']) assert.equal(getEventListeners(h.windowEvents, name).length, 0)
  assert.equal(getEventListeners(h.documentEvents, 'mousedown').length, 0)
  const before = measurements
  for (const name of ['resize', 'scroll']) h.windowEvents.dispatchEvent(new Event(name))
  h.observers[0].deliver()
  h.mouseDown(h.create())
  handle.close()
  assert.equal(measurements, before)
  assert.deepEqual(disposed, ['closed'])
})

for (const retirement of ['close', 'read-only', 'destroy']) {
  test(`a popup retired by ${retirement} before its opening microtask cannot attach a late outside listener`, async t => {
    const h = lifetimeFixture(), disposed = []
    t.after(() => h.host.destroy())
    const handle = h.host.showPopup('mention', h.anchor, h.create(), () => disposed.push('closed'))
    assert.equal(h.root.children.length, 2)
    assert.equal(getEventListeners(h.documentEvents, 'mousedown').length, 0)
    if (retirement === 'close') handle.close()
    else if (retirement === 'read-only') h.host.setReadOnly(true)
    else h.host.destroy()
    await Promise.resolve()
    assert.deepEqual(h.root.children, [h.anchor])
    assert.deepEqual(disposed, ['closed'])
    // Registering and immediately removing a stale listener is not equivalent:
    // host registration can invoke arbitrary application code reentrantly.
    assert.deepEqual(h.documentRegistrations, [], 'a retired presentation acquired a new document listener')
    assert.equal(getEventListeners(h.documentEvents, 'mousedown').length, 0)
    assert.equal(getEventListeners(h.windowEvents, 'resize').length, 0)
    assert.equal(getEventListeners(h.windowEvents, 'scroll').length, 0)
    assert.equal(h.observers[0].connected, false)
    handle.close()
    assert.deepEqual(disposed, ['closed'])
  })
}

test('observer delivery after removal of the author anchor releases its popup and leaves a new anchor usable', async t => {
  const h = lifetimeFixture(), disposed = []
  t.after(() => h.host.destroy())
  h.host.showPopup('old', h.anchor, h.create(), () => disposed.push('old'))
  await Promise.resolve()
  assert.equal(h.observers[0].connected, true)
  h.anchor.remove()
  h.observers[0].deliver()
  assert.deepEqual(h.root.children, [])
  assert.deepEqual(disposed, ['old'])
  assert.equal(h.observers[0].connected, false)
  assert.equal(getEventListeners(h.documentEvents, 'mousedown').length, 0)
  const nextAnchor = h.create()
  h.root.appendChild(nextAnchor)
  const next = h.host.showPopup('next', nextAnchor, h.create(), () => disposed.push('next'))
  await Promise.resolve()
  assert.equal(h.root.children.length, 2)
  next.close()
  assert.deepEqual(h.root.children, [nextAnchor])
  assert.deepEqual(disposed, ['old', 'next'])
})

test('captured old observer and viewport callbacks cannot reposition or close a successor', async t => {
  const h = lifetimeFixture(), disposed = []
  t.after(() => h.host.destroy())
  h.host.showPopup('old', h.anchor, h.create(), () => disposed.push('old'))
  await Promise.resolve()
  const oldCallbacks = h.registrations.map(({ listener }) => listener)
  const oldObserver = h.observers[0]
  const newAnchor = h.create()
  h.root.appendChild(newAnchor)
  let measured = 0
  const next = h.host.showPopup('next', newAnchor, h.create(), () => disposed.push('next'), () => {
    measured++
    return { left: 80, top: 90, bottom: 110 }
  })
  await Promise.resolve()
  const surface = h.root.children[2]
  assert.deepEqual(disposed, ['old'])
  assert.equal(oldObserver.connected, false)
  const before = measured
  h.anchor.remove()
  // Simulate native delivery already captured before the resource was retired.
  for (const callback of oldCallbacks) callback(new Event('resize'))
  oldObserver.callback([])
  assert.equal(h.root.children[1], surface)
  assert.equal(measured, before, 'a retired platform callback measured a new popup')
  assert.deepEqual(disposed, ['old'])
  h.windowEvents.dispatchEvent(new Event('resize'))
  assert.equal(measured, before + 1, 'successor viewport callback was not live')
  // Anchor removal is not delivered to the active observer yet. Even when
  // its condition would be true, the retired observer has no successor authority.
  newAnchor.remove()
  oldObserver.callback([])
  assert.deepEqual(h.root.children, [surface])
  assert.deepEqual(disposed, ['old'])
  h.observers[1].deliver()
  next.close()
  assert.deepEqual(disposed, ['old', 'next'])
  assert.deepEqual(h.root.children, [])
})

for (const denied of ['read-only', 'detached root', 'foreign anchor', 'destroyed']) {
  test(`popup admission in a ${denied} host releases the caller cleanup without mounting`, async t => {
    const h = lifetimeFixture(), disposed = []
    const host = new InlinePopupHost({ root: h.root, isReadOnly: () => denied === 'read-only' })
    t.after(() => { host.destroy(); h.host.destroy() })
    let anchor = h.anchor
    if (denied === 'detached root') h.root.isRoot = false
    if (denied === 'foreign anchor') {
      const outside = h.create()
      outside.isRoot = true
      anchor = h.create()
      outside.appendChild(anchor)
    }
    if (denied === 'destroyed') host.destroy()
    const content = h.create()
    const handle = host.showPopup('owner', anchor, content, () => disposed.push('denied'))
    await Promise.resolve()
    assert.deepEqual(h.root.children, [h.anchor])
    assert.equal(content.parentNode, null)
    assert.deepEqual(disposed, ['denied'])
    assert.equal(h.registrations.length, 0)
    assert.equal(h.observers.length, 0)
    assert.equal(getEventListeners(h.documentEvents, 'mousedown').length, 0)
    handle.close()
    assert.deepEqual(disposed, ['denied'])
  })
}

test('leaving read-only mode does not close an already live popup', t => {
  const h = lifetimeFixture(), disposed = []
  t.after(() => h.host.destroy())
  const handle = h.host.showPopup('owner', h.anchor, h.create(), () => disposed.push('closed'))
  const surface = h.root.children[1]
  h.host.setReadOnly(false)
  assert.equal(h.root.children[1], surface)
  assert.deepEqual(disposed, [])
  handle.close()
  assert.deepEqual(disposed, ['closed'])
})


// Model the intrinsic and constrained dimensions at the layout port. Native
// CSS layout and actual top-layer rendering remain browser responsibilities.
test('popup stays within the usable viewport and remeasures content on resize and mutation', async t => {
  const h = lifetimeFixture(), doc = h.root.ownerDocument, view = doc.defaultView
  t.after(() => h.host.destroy())
  Object.assign(view, { innerWidth: 500, innerHeight: 320 })
  doc.documentElement.clientWidth = 460
  let width = 600, height = 240
  let caret = { left: 430, top: 200, bottom: 220 }
  const content = h.create(), create = doc.createElement
  doc.createElement = () => {
    const surface = create()
    const properties = new Map()
    surface.style = {
      setProperty(name, value) { properties.set(name, value) },
      removeProperty(name) { properties.delete(name) },
      getPropertyValue(name) { return properties.get(name) ?? '' },
    }
    Object.defineProperties(surface, {
      scrollHeight: { get: () => height }, scrollWidth: { get: () => width },
    })
    const limit = value => value === undefined ? Infinity : Number.parseFloat(value)
    surface.getBoundingClientRect = () => ({
      width: Math.min(width, limit(surface.style.maxWidth)),
      height: Math.min(height, limit(surface.style.maxHeight)),
    })
    return surface
  }
  const handle = h.host.showPopup('mention', h.anchor, content, undefined, () => caret)
  const surface = h.root.children[1]
  const bounds = () => {
    const { left, top, maxWidth, maxHeight, overflow } = surface.style
    return { left, top, maxWidth, maxHeight, overflow, customHeight: surface.style.getPropertyValue('--oe-inline-popup-max-height') }
  }
  assert.deepEqual(bounds(), { left: '8px', top: '8px', maxWidth: '444px', maxHeight: '188px', overflow: 'auto', customHeight: '188px' })

  // The shorter content now fits below; the previous natural height would
  // still choose the upper placement. Width overflow is independent of height.
  Object.assign(view, { innerWidth: 700, innerHeight: 360 })
  doc.documentElement.clientWidth = 660
  height = 100
  width = 680
  h.windowEvents.dispatchEvent(new Event('resize'))
  assert.deepEqual(bounds(), { left: '8px', top: '224px', maxWidth: '644px', maxHeight: '128px', overflow: 'auto', customHeight: '128px' })
  width = 180
  h.observers[0].deliver()
  assert.deepEqual(bounds(), { left: '430px', top: '224px', maxWidth: '644px', maxHeight: '128px', overflow: '', customHeight: '128px' })

  height = 220
  h.observers[0].deliver()
  assert.deepEqual(bounds(), { left: '430px', top: '8px', maxWidth: '644px', maxHeight: '188px', overflow: 'auto', customHeight: '188px' })
  caret = { left: 645, top: 20, bottom: 40 }
  h.windowEvents.dispatchEvent(new Event('scroll'))
  assert.deepEqual(bounds(), { left: '472px', top: '44px', maxWidth: '644px', maxHeight: '308px', overflow: '', customHeight: '308px' })
  assert.deepEqual(surface.children, [content])
  await Promise.resolve()
  handle.close()
  assert.deepEqual(h.root.children, [h.anchor])
})

for (const outcome of ['opened', 'refused', 'threw']) {
  test(`fixed popup top-layer admission ${outcome} retains or releases only the owned surface`, async t => {
    const h = lifetimeFixture(), doc = h.root.ownerDocument, view = doc.defaultView
    t.after(() => h.host.destroy())
    const content = h.create(), failure = new Error('Popover activation failed')
    const released = [], requests = []
    const create = doc.createElement
    view.getComputedStyle = () => ({ position: 'fixed' })
    doc.createElement = () => {
      const surface = create(), attributes = new Map()
      surface.offsetParent = h.root
      surface.setAttribute = (name, value) => attributes.set(name, value)
      surface.showPopover = () => {
        requests.push({ surface, mode: attributes.get('popover'), parent: surface.parentNode })
        if (outcome === 'threw') throw failure
      }
      surface.matches = selector => selector === ':popover-open' && outcome === 'opened'
      return surface
    }
    const open = () => h.host.showPopup('mention', h.anchor, content, () => released.push('cleanup'))
    let handle
    if (outcome === 'threw') assert.throws(open, error => error === failure)
    else handle = open()
    assert.equal(requests.length, 1)
    const [request] = requests
    assert.equal(request.mode, 'manual')
    assert.equal(request.parent, h.root)
    assert.equal(request.surface.children[0], content)
    await Promise.resolve()
    if (outcome === 'opened') {
      assert.deepEqual(h.root.children, [h.anchor, request.surface])
      assert.equal(getEventListeners(h.documentEvents, 'mousedown').length, 1)
      assert.deepEqual(released, [])
      handle.close()
    } else {
      assert.equal(h.registrations.length, 0)
      assert.equal(h.observers.length, 0)
      assert.deepEqual(h.documentRegistrations, [])
    }
    assert.deepEqual(h.root.children, [h.anchor])
    assert.deepEqual(released, ['cleanup'])
    assert.equal(getEventListeners(h.documentEvents, 'mousedown').length, 0)
    handle?.close()
    assert.deepEqual(released, ['cleanup'])
  })
}
