import test from 'node:test'
import assert from 'node:assert/strict'
import { getEventListeners } from 'node:events'
import { BlockToolbar } from './BlockToolbar.js'

class FakeElement {
  constructor(tag, ownerDocument) {
    this.tagName = tag.toUpperCase()
    this.ownerDocument = ownerDocument
    this.parentElement = null
    this.children = []
    this.listeners = new Map()
    this.attributes = new Map()
    this.dataset = {}
    this.style = {
      display: '',
      setProperty(name, value) { this[name] = String(value) },
      removeProperty(name) { delete this[name] },
    }
    this.className = ''
    this.classList = {
      add() {}, remove() {}, toggle() {}, contains() { return false },
    }
  }
  append(...nodes) {
    for (const node of nodes) {
      node.remove()
      node.parentElement = this
      this.children.push(node)
    }
  }
  appendChild(node) { this.append(node); return node }
  replaceChildren(...nodes) {
    for (const child of this.children) child.parentElement = null
    this.children = []
    this.append(...nodes)
  }
  remove() {
    const parent = this.parentElement
    if (!parent) return
    const index = parent.children.indexOf(this)
    if (index >= 0) parent.children.splice(index, 1)
    this.parentElement = null
  }
  setAttribute(name, value) { this.attributes.set(name, String(value)) }
  getAttribute(name) { return this.attributes.get(name) ?? null }
  removeAttribute(name) { this.attributes.delete(name) }
  addEventListener(type, handler) {
    const handlers = this.listeners.get(type) ?? []
    handlers.push(handler)
    this.listeners.set(type, handlers)
  }
  removeEventListener() {}
  captured(type) { return this.listeners.get(type)?.[0] }
  contains(node) {
    return this === node || this.children.some(child => child.contains(node))
  }
  querySelectorAll() { return [] }
  querySelector() { return null }
  focus() {
    if (this.ownerDocument.focusElement) this.ownerDocument.focusElement(this)
    else this.ownerDocument.activeElement = this
  }
  getBoundingClientRect() {
    return { top: 10, bottom: 40, left: 0, right: 500, width: 500, height: 30 }
  }
  getAnimations() { return [] }
}

function fixture(windowOptions = {}) {
  const win = {
    AbortController,
    addEventListener() {}, removeEventListener() {},
    setTimeout, clearTimeout, innerWidth: 1200, innerHeight: 800, ...windowOptions,
  }
  const document = Object.assign(new EventTarget(), {
    defaultView: win,
    createElement(tag) { return new FakeElement(tag, document) },
  })
  const root = document.createElement('main')
  const block = document.createElement('section')
  root.append(block)
  const reads = []
  const selection = {
    capture() {
      reads.push('capture')
      return null
    },
  }
  const runtime = {
    ids: () => ['a'],
    readOnly: false, generation: 1, revision: 0,
    get(id) { return id === 'a' ? { id: 'a' } : undefined },
  }
  const registry = {
    blockTypes: [], inlineTypes: [],
    getBlockDefinition() { return null },
  }
  const view = { element(id) { return id === 'a' ? block : null }, fields: () => [] }
  const toolbar = new BlockToolbar({
    root, runtime, registry, view, selection,
    translate: (_key, fallback) => fallback,
  })
  toolbar.showFor('a')
  const toolbarNode = root.children.find(node => node.className === 'oe-toolbar')
  const toolbox = root.children.find(node => node.className === 'oe-toolbox')
  const settings = root.children.find(node => node.className === 'oe-settings-menu')
  return { root, document, block, toolbar, toolbarNode, toolbox, settings, reads, runtime }
}

test('BlockToolbar cannot reopen toolbox or settings after destroy', () => {
  const h = fixture()
  h.toolbar.destroy()
  const before = h.reads.length
  assert.doesNotThrow(() => h.toolbar.openToolbox())
  assert.doesNotThrow(() => h.toolbar.openSettings())
  assert.equal(h.reads.length, before, 'retired toolbar read the author selection')
  assert.equal(h.toolbox.style.display, 'none')
  assert.equal(h.settings.style.display, 'none')
})

test('retained toolbar button callbacks cannot capture a detached author selection', () => {
  const h = fixture()
  h.runtime.canAccessFormattingSelection = () => true
  const plus = h.toolbarNode.children[0]
  const settings = h.toolbarNode.children[1]
  const mouseDown = [plus.captured('mousedown'), settings.captured('mousedown')]
  const event = () => ({ button: 0, preventDefault() {} })
  for (const handler of mouseDown) {
    assert.equal(typeof handler, 'function')
    handler(event())
  }
  assert.deepEqual(h.reads, ['capture', 'capture'])
  h.toolbar.destroy()
  for (const handler of mouseDown) handler(event())
  assert.deepEqual(h.reads, ['capture', 'capture'], 'destroyed toolbar captured an old caret')
})

test('retained toolbar click and menu key callbacks do not consume new host events', () => {
  const h = fixture()
  const plus = h.toolbarNode.children[0]
  const click = plus.captured('click')
  const menuKeydown = h.toolbox.captured('keydown')
  h.toolbar.destroy()
  let stopped = 0, prevented = 0
  assert.doesNotThrow(() => click({
    detail: 1, stopPropagation() { stopped++ },
  }))
  assert.doesNotThrow(() => menuKeydown({
    target: h.toolbox, key: 'Escape',
    preventDefault() { prevented++ },
  }))
  assert.equal(stopped, 0, 'retired button claimed event propagation')
  assert.equal(prevented, 0, 'retired menu claimed host keyboard event')
})

test('BlockToolbar releases its document focus acquisition listener on destroy', () => {
  const h = fixture()
  assert.equal(getEventListeners(h.document, 'focusin').length, 1)
  h.toolbar.destroy()
  assert.equal(getEventListeners(h.document, 'focusin').length, 0,
    'document retained the destroyed block toolbar focus listener')
})

// Model only the native focus boundary: WebKit clears its DOM Selection when
// a separately focusable menu receives focus. The actual toolbar still owns
// menu construction, admission, command dispatch and retirement.
function menuHandoffFixture({ clearOnFocus = true, duringFocus = () => {} } = {}) {
  const native = { rangeCount: 1, anchorNode: null, anchorOffset: 1, focusNode: null, focusOffset: 1 }
  const win = {
    AbortController, setTimeout, clearTimeout, innerWidth: 1200, innerHeight: 800,
    addEventListener() {}, removeEventListener() {}, getSelection: () => native,
  }
  let focusVersion = 0
  const document = Object.assign(new EventTarget(), {
    defaultView: win,
    createElement(tag) { return new FakeElement(tag, document) },
    focusElement(element) {
      if (document.activeElement === element) return
      const previous = document.activeElement
      document.activeElement = element
      focusVersion++
      if (clearOnFocus && (element === toolbox || element === settings)) Object.assign(native, {
        rangeCount: 0, anchorNode: null, anchorOffset: 0, focusNode: null, focusOffset: 0,
      })
      const event = new Event('focusin')
      Object.defineProperties(event, { target: { value: element }, relatedTarget: { value: previous } })
      document.dispatchEvent(event)
      if (element === toolbox || element === settings) duringFocus({ runtime, native, document, field, root, outside, plus, menu: element })
    },
  })
  const root = document.createElement('main')
  const block = document.createElement('section')
  const field = document.createElement('p')
  const outside = document.createElement('button')
  block.isConnected = field.isConnected = true
  block.append(field)
  root.append(block)
  Object.assign(native, { anchorNode: field, focusNode: field })
  document.activeElement = field
  const bookmark = { anchor: { blockId: 'a', fieldKey: 'text', offset: 1 }, focus: { blockId: 'a', fieldKey: 'text', offset: 1 } }
  const commands = [], restorations = []
  const selection = {
    capture() { return document.activeElement === field && native.rangeCount ? structuredClone(bookmark) : null },
    restore(value) { restorations.push(value); return true },
  }
  const runtime = {
    ids: () => ['a'],
    readOnly: false, generation: 1, revision: 0, modeEpoch: 0, health: 'ready',
    canAccessFormattingSelection: () => true, size: 1, indexOf: () => 0,
    get(id) { return id === 'a' ? { id, type: 'paragraph', data: { text: 'Alpha' } } : undefined },
    interact(name, operation) { commands.push(name); return operation() },
    insertToolboxBlock(id, options) { commands.push([id, options]); return undefined },
    insert(type, data, index) { commands.push([type, data, index]); return undefined },
  }
  const registry = { blockTypes: ['paragraph'], inlineTypes: [],
    getBlockDefinition() { return { label: { key: 'title', fallback: 'Paragraph' } } },
  }
  const view = { element(id) { return id === 'a' ? block : null }, indexOf: () => 0,
    fields(id) { return id === 'a' ? [{ key: 'text', element: field, mode: 'rich-text' }] : [] },
  }
  const toolbar = new BlockToolbar({ root, runtime, registry, view, selection,
    readNativeFocusVersion: () => focusVersion })
  toolbar.showFor('a')
  const toolbox = root.children.find(node => node.className === 'oe-toolbox')
  const settings = root.children.find(node => node.className === 'oe-settings-menu')
  const plus = root.children.find(node => node.className === 'oe-toolbar').children[0]
  const invoke = item => item.captured('click')({ preventDefault() {}, stopPropagation() {} })
  const action = () => invoke(toolbox.children.find(item => item.dataset.pluginType === 'paragraph'))
  const duplicate = () => invoke(settings.children.find(item => item.children.some(child => child.textContent === 'Duplicate')))
  return { toolbar, toolbox, settings, plus, action, duplicate, field, outside, native, runtime, document, commands, restorations, bookmark }
}

for (const clearOnFocus of [true, false]) {
  test(`opening an owned toolbox preserves the accepted author caret when native selection ${clearOnFocus ? 'clears' : 'remains'}`, () => {
    const h = menuHandoffFixture({ clearOnFocus })
    try {
      h.toolbar.openToolbox()
      assert.equal(h.document.activeElement, h.toolbox)
      h.action()
      assert.deepEqual(h.commands, ['toolbox.block', ['a', { type: 'paragraph', toolboxItemId: undefined }]])
      assert.deepEqual(h.restorations, [h.bookmark])
    } finally { h.toolbar.destroy() }
  })
}

for (const retirement of ['revision during focus', 'field removed during focus', 'new native selection', 'foreign focus after opening']) {
  test(`toolbox does not dispatch a command from a retired author caret: ${retirement}`, () => {
    const h = menuHandoffFixture({ duringFocus({ runtime, field }) {
      if (retirement === 'revision during focus') runtime.revision++
      if (retirement === 'field removed during focus') field.isConnected = false
    } })
    try {
      h.toolbar.openToolbox()
      if (retirement === 'new native selection') Object.assign(h.native, {
        rangeCount: 1, anchorNode: h.field, focusNode: h.field, anchorOffset: 2, focusOffset: 2,
      })
      if (retirement === 'foreign focus after opening') h.outside.focus()
      h.action()
      assert.deepEqual(h.commands, [])
      assert.deepEqual(h.restorations, [])
    } finally { h.toolbar.destroy() }
  })
}


test('opening block settings preserves the author caret for Duplicate despite native focus clearing the selection', () => {
  const h = menuHandoffFixture()
  try {
    h.toolbar.openSettings()
    assert.equal(h.document.activeElement, h.settings)
    h.duplicate()
    assert.deepEqual(h.commands, ['block.duplicate', ['paragraph', { text: 'Alpha' }, 1]])
    assert.deepEqual(h.restorations, [h.bookmark])
  } finally { h.toolbar.destroy() }
})

test('the Add button keeps author focus until its explicit menu handoff', () => {
  const h = menuHandoffFixture()
  try {
    let prevented = false
    h.plus.captured('mousedown')({ button: 0, preventDefault() { prevented = true } })
    assert.equal(prevented, true)
    h.plus.captured('click')({ stopPropagation() {} })
    h.action()
    assert.deepEqual(h.commands, ['toolbox.block', ['a', { type: 'paragraph', toolboxItemId: undefined }]])
  } finally { h.toolbar.destroy() }
})

test('focus reentry cannot renew the old toolbar interval even if the menu regains focus', () => {
  let visits = 0
  const h = menuHandoffFixture({ duringFocus({ plus, menu }) {
    if (++visits > 1) return
    plus.focus()
    menu.focus()
  } })
  try {
    h.toolbar.openToolbox()
    assert.equal(visits, 2)
    assert.equal(h.document.activeElement, h.toolbox)
    h.action()
    assert.deepEqual(h.commands, [])
    assert.deepEqual(h.restorations, [])
  } finally { h.toolbar.destroy() }
})


// Model delivery of ResizeObserver notifications and animation frames only.
// Toolbar positioning and teardown use the real implementation.
function resizeFixture() {
  const frames = new Map()
  let notify, disconnected = false, nextId = 0
  const h = fixture({
    ResizeObserver: class {
      constructor(callback) { notify = callback }
      observe() {}
      disconnect() { disconnected = true }
    },
    requestAnimationFrame(callback) { const id = ++nextId; frames.set(id, callback); return id },
    cancelAnimationFrame(id) { frames.delete(id) },
  })
  let top = 60
  h.block.getBoundingClientRect = () => ({ top, bottom: top + 30, left: 0, right: 500, width: 500, height: 30 })
  return { ...h, frames, notify: () => notify([{ target: h.settings }]), move: value => { top = value },
    get disconnected() { return disconnected },
    flush() { for (const [id, callback] of [...frames]) { frames.delete(id); callback(0) } },
  }
}

test('BlockToolbar applies observer-driven geometry outside delivery and coalesces the latest layout', () => {
  const h = resizeFixture()
  try {
    assert.equal(h.toolbarNode.style.top, '0px')
    h.notify()
    h.move(80)
    h.notify()
    assert.equal(h.toolbarNode.style.top, '0px', 'observer delivery wrote layout synchronously')
    assert.equal(h.frames.size, 1, 'multiple notifications should share one pending layout frame')
    h.flush()
    assert.equal(h.toolbarNode.style.top, '70px', 'frame must use the latest block geometry')
    assert.equal(h.frames.size, 0)
  } finally { h.toolbar.destroy() }
})

for (const retire of ['hide', 'destroy']) {
  test(`BlockToolbar ${retire} cancels observer-driven layout and rejects late callbacks`, () => {
    const h = resizeFixture()
    try {
      h.notify()
      assert.equal(h.frames.size, 1)
      const callback = [...h.frames.values()][0]
      h.toolbar[retire]()
      assert.equal(h.frames.size, 0)
      h.move(100)
      callback(0)
      h.notify()
      assert.equal(h.toolbarNode.style.top, '0px', 'retired resize callback changed presentation')
      assert.equal(h.frames.size, 0)
      if (retire === 'destroy') assert.equal(h.disconnected, true)
    } finally { h.toolbar.destroy() }
  })
}
