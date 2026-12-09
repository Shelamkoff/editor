import test from 'node:test'
import assert from 'node:assert/strict'
import { getEventListeners } from 'node:events'
import { InlineToolbar } from './InlineToolbar.js'

class FakeNode {
  constructor(tag, ownerDocument) {
    this.tagName = tag.toUpperCase()
    this.nodeType = 1
    this.ownerDocument = ownerDocument
    this.children = []
    this.listeners = new Map()
    this.attributes = new Map()
    this.dataset = {}
    this.style = { display: '' }
    this.className = ''
    this.parentElement = null
    this.isConnected = true
    this.classList = { add() {}, remove() {}, toggle() {}, contains() { return false } }
  }
  append(...nodes) {
    for (const node of nodes) {
      node.remove()
      this.children.push(node)
      node.parentElement = this
    }
  }
  replaceChildren(...nodes) {
    for (const node of this.children) node.parentElement = null
    this.children = []
    this.append(...nodes)
  }
  remove() {
    if (!this.parentElement) return
    const index = this.parentElement.children.indexOf(this)
    if (index >= 0) this.parentElement.children.splice(index, 1)
    this.parentElement = null
  }
  get childNodes() { return this.children }
  get parentNode() { return this.parentElement }
  get previousSibling() {
    const siblings = this.parentElement?.children ?? []
    return siblings[siblings.indexOf(this) - 1] ?? null
  }
  hasAttribute(name) { return this.attributes.has(name) }
  closest() { return null }
  setAttribute(name, value) { this.attributes.set(name, String(value)) }
  getAttribute(name) { return this.attributes.get(name) ?? null }
  removeAttribute(name) { this.attributes.delete(name) }
  addEventListener(type, fn) {
    const listeners = this.listeners.get(type) ?? []
    listeners.push(fn)
    this.listeners.set(type, listeners)
  }
  removeEventListener() {}
  captured(type) { return this.listeners.get(type)?.[0] }
  contains(node) { return node === this || this.children.some(child => child.contains(node)) }
  querySelectorAll() { return [] }
  querySelector() { return null }
  focus() { this.ownerDocument.activeElement = this }
  getBoundingClientRect() { return { width: 40, height: 20, top: 0, left: 0, right: 40, bottom: 20 } }
}

function fixture() {
  let selectionReads = 0
  let nativeReads = 0
  const view = {
    AbortController,
    addEventListener() {}, removeEventListener() {},
    setTimeout, clearTimeout, innerWidth: 1024, innerHeight: 768,
    getSelection() {
      nativeReads++
      throw new Error('retired formatting toolbar read browser selection')
    },
  }
  const doc = Object.assign(new EventTarget(), {
    defaultView: view,
    createElement(tag) { return new FakeNode(tag, doc) },
  })
  const root = doc.createElement('section')
  const runtime = {
    readOnly: false,
    health: 'ready',
    generation: 1,
    revision: 0,
    prepareExtensionValue: callback => callback(),
    canAccessFormattingSelection: () => false,
  }
  const selection = {
    capture() {
      selectionReads++
      throw new Error('retired formatting toolbar captured selection')
    },
  }
  const toolbar = new InlineToolbar({
    root, runtime, registry: {}, reconciler: {}, selection, view: {},
    tools: [{
      type: 'strong', title: 'Bold', icon: '', shortcut: 'Mod+b',
      isActive: () => false,
      toggle() {},
    }],
  })
  const element = root.children.find(node => node.className === 'oe-inline-toolbar')
  const panel = element.children.find(node => node.className === 'oe-inline-toolbar__panel')
  const typeButton = panel.children.find(node => node.className === 'oe-inline-toolbar__type-select')
  const typeMenu = element.children.find(node => node.className === 'oe-inline-toolbar__type-dropdown')
  const controlButton = panel.children.find(node => node.className === 'oe-inline-toolbar__level-select')
  return { root, document: doc, toolbar, element, typeButton, typeMenu, controlButton,
    get selectionReads() { return selectionReads },
    get nativeReads() { return nativeReads } }
}

test('retired InlineToolbar never consumes Mod+B or borrows detached formatting selection', () => {
  const h = fixture()
  h.toolbar.destroy()
  let prevented = 0
  const handled = h.toolbar.handleShortcut({
    key: 'b', code: 'KeyB', ctrlKey: true, metaKey: false,
    shiftKey: false, altKey: false, defaultPrevented: false,
    preventDefault() { prevented++ },
  })
  assert.equal(handled, false)
  assert.equal(prevented, 0)
  assert.equal(h.nativeReads, 0)
  assert.equal(h.selectionReads, 0)
})

test('retained InlineToolbar dropdown pointer callback does not capture detached selection', () => {
  const h = fixture()
  const mousedown = h.typeButton.captured('mousedown')
  h.toolbar.destroy()
  let prevented = 0
  assert.doesNotThrow(() => mousedown({ preventDefault() { prevented++ } }))
  assert.equal(prevented, 0, 'retired type control canceled a browser mousedown')
  assert.equal(h.selectionReads, 0)
})

test('retained InlineToolbar dropdown keyboard callback leaves browser key untouched', () => {
  const h = fixture()
  const keydown = h.controlButton.captured('keydown')
  h.toolbar.destroy()
  let prevented = 0, stopped = 0
  assert.doesNotThrow(() => keydown({
    key: 'ArrowDown',
    preventDefault() { prevented++ },
    stopPropagation() { stopped++ },
  }))
  assert.equal(prevented, 0)
  assert.equal(stopped, 0)
  assert.equal(h.nativeReads, 0)
})

test('retired InlineToolbar cannot present a detached UI on show or read-only transition', () => {
  const h = fixture()
  h.toolbar.destroy()
  assert.doesNotThrow(() => h.toolbar.show())
  assert.doesNotThrow(() => h.toolbar.setReadOnly(false))
  assert.equal(h.nativeReads, 0)
  assert.equal(h.selectionReads, 0)
  h.toolbar.destroy()
})

test('InlineToolbar releases its document focus acquisition listener on destroy', () => {
  const h = fixture()
  assert.equal(getEventListeners(h.document, 'focusin').length, 1)
  h.toolbar.destroy()
  assert.equal(getEventListeners(h.document, 'focusin').length, 0,
    'document retained the destroyed inline toolbar focus listener')
})


// Exercise the real toolbar and selection token admission. The double only
// supplies the platform's directed Selection and mounted field geometry.
function directedToolbarFixture() {
  const win = {
    AbortController, setTimeout, clearTimeout, innerWidth: 1200, innerHeight: 800,
    addEventListener() {}, removeEventListener() {}, getSelection: () => native,
  }
  const document = Object.assign(new EventTarget(), {
    defaultView: win,
    createElement(tag) { return new FakeNode(tag, document) },
    createDocumentFragment() { return new FakeNode('fragment', document) },
  })
  const root = document.createElement('main')
  const block = document.createElement('section')
  const field = document.createElement('h2')
  field.contentEditable = 'true'
  field.setAttribute('contenteditable', 'true')
  const text = document.createElement('text')
  text.nodeType = 3
  text.textContent = 'Heading text'
  field.append(text)
  block.append(field)
  root.append(block)
  document.activeElement = field
  const range = {
    startContainer: text, startOffset: 1, endContainer: text, endOffset: 7,
    collapsed: false, cloneRange() { return { ...this } },
    intersectsNode: node => node === field,
    getBoundingClientRect: () => field.getBoundingClientRect(),
    toString: () => 'eading',
  }
  const native = { rangeCount: 1, isCollapsed: false, anchorNode: text, anchorOffset: 1,
    focusNode: text, focusOffset: 7, getRangeAt: () => range }
  const point = offset => ({ blockId: 'a', fieldKey: 'text', offset })
  const selection = { capture: () => ({ anchor: point(native.anchorOffset), focus: point(native.focusOffset) }) }
  const record = { id: 'a', type: 'heading', data: { text: 'Heading text', level: 2 } }
  const conversions = []
  const runtime = {
    health: 'ready', readOnly: false, generation: 1, revision: 0,
    prepareExtensionValue: callback => callback(), canAccessFormattingSelection: () => true,
    get: id => id === 'a' ? record : null, indexOf: id => id === 'a' ? 0 : -1, ids: () => ['a'],
    interact: (_name, operation) => operation(),
    convertLogicalSelection(bookmark, target) { conversions.push({ bookmark, target }) },
  }
  const descriptor = { key: 'text', fieldKey: 'text', blockId: 'a', element: field, mode: 'rich-text' }
  const reconciler = {
    resolveEditableTarget: node => field.contains(node) ? descriptor : null,
    getEditableField: (id, key) => id === 'a' && key === 'text' ? descriptor : null,
    getEditableFields: id => id === 'a' ? [descriptor] : [],
    getElement: id => id === 'a' ? block : null,
  }
  const registry = { blockTypes: ['heading', 'paragraph'], getBlockDefinition: type => type === 'paragraph'
    ? { type, label: { key: 'title', fallback: 'Paragraph' } } : ({ type: 'heading',
    label: { key: 'title', fallback: 'Heading' }, capabilities: { inlineControls: {
      kind: 'actions', actions: () => [{ id: 'h2', label: { key: 'h2', fallback: 'Heading 2' }, active: true }],
      apply: data => data,
    } },
  }) }
  const toolbar = new InlineToolbar({ root, runtime, registry, reconciler, selection, view: { element: reconciler.getElement } })
  toolbar.show()
  const element = root.children.find(node => node.className === 'oe-inline-toolbar')
  const panel = element.children.find(node => node.className === 'oe-inline-toolbar__panel')
  const control = panel.children.find(node => node.className === 'oe-inline-toolbar__level-select')
  const open = () => control.captured('click')({ preventDefault() {}, stopPropagation() {} })
  assert.equal(element.style.display, 'flex', 'fixture must present the accepted author selection')
  assert.equal(control.disabled, false, 'fixture must present the heading level control')
  const typeButton = panel.children.find(node => node.className === 'oe-inline-toolbar__type-select')
  const typeMenu = element.children.find(node => node.className === 'oe-inline-toolbar__type-dropdown')
  const openType = () => {
    typeButton.captured('click')({ preventDefault() {}, stopPropagation() {} })
    assert.equal(typeButton.getAttribute('aria-expanded'), 'true')
    const item = typeMenu.children.find(node => node.dataset.pluginType === 'paragraph')
    assert.ok(item, 'fixture must present the conversion action')
    return () => item.captured('click')({ preventDefault() {}, stopPropagation() {} })
  }
  return { toolbar, control, native, open, field, text, runtime, descriptor, conversions, openType }
}

test('a toolbar level menu accepts its original directed native selection', () => {
  const h = directedToolbarFixture()
  try {
    h.control.focus()
    h.open()
    assert.equal(h.control.getAttribute('aria-expanded'), 'true')
  } finally { h.toolbar.destroy() }
})

test('reversing a native selection without changing its ordered range retires the old toolbar token', () => {
  const h = directedToolbarFixture()
  try {
    h.control.focus()
    // Native selectionchange is queued. The ordered Range remains identical.
    h.native.anchorOffset = 7
    h.native.focusOffset = 1
    h.open()
    assert.equal(h.control.getAttribute('aria-expanded'), 'false', 'a reversed interval renewed old authority')
    assert.deepEqual([h.native.anchorOffset, h.native.focusOffset], [7, 1])
  } finally { h.toolbar.destroy() }
})


test('current type menu dispatches the selected conversion exactly once', () => {
  const h = directedToolbarFixture()
  try {
    const convert = h.openType()
    convert()
    assert.deepEqual(h.conversions, [{
      bookmark: { anchor: { blockId: 'a', fieldKey: 'text', offset: 1 }, focus: { blockId: 'a', fieldKey: 'text', offset: 7 } },
      target: { type: 'paragraph' },
    }])
    convert()
    assert.equal(h.conversions.length, 1)
  } finally { h.toolbar.destroy() }
})

for (const retirement of ['document revision', 'same-key field replacement']) {
  test(`retained type menu cannot dispatch conversion after ${retirement}`, () => {
    const h = directedToolbarFixture()
    try {
      const convert = h.openType()
      if (retirement === 'document revision') h.runtime.revision++
      else {
        const replacement = h.field.ownerDocument.createElement('h2')
        h.field.parentNode.append(replacement)
        h.descriptor.element = replacement
        h.field.remove()
      }
      convert()
      assert.deepEqual(h.conversions, [], 'retired menu dispatched a conversion')
    } finally { h.toolbar.destroy() }
  })
}

test('inline tools observe the full author interval when the selection owner presents a clipped native range', () => {
  const win = {
    AbortController, setTimeout, clearTimeout, innerWidth: 1200, innerHeight: 800,
    addEventListener() {}, removeEventListener() {}, getSelection: () => native,
  }
  const document = Object.assign(new EventTarget(), {
    defaultView: win,
    createElement(tag) { return new FakeNode(tag, document) },
    createDocumentFragment() { return new FakeNode('fragment', document) },
  })
  const root = document.createElement('main')
  const ids = ['a', 'b'], blocks = new Map(), fields = new Map()
  for (const id of ids) {
    const block = document.createElement('section'), field = document.createElement('p')
    field.contentEditable = 'true'
    field.setAttribute('contenteditable', 'true')
    const text = document.createElement('text')
    text.nodeType = 3; text.textContent = id === 'a' ? 'Alpha' : 'Bravo'
    field.append(text); block.append(field); root.append(block)
    blocks.set(id, block)
    fields.set(id, { blockId: id, fieldKey: 'text', key: 'text', element: field, text, mode: 'rich-text' })
  }
  const a = fields.get('a'), b = fields.get('b')
  document.activeElement = a.element
  const full = { startContainer: a.text, startOffset: 1, endContainer: b.text, endOffset: 4,
    collapsed: false, cloneRange() { return { ...this } }, intersectsNode: node => node === a.element || node === b.element,
    toString: () => 'lphaBrav', getBoundingClientRect: () => a.element.getBoundingClientRect() }
  const clipped = { ...full, endContainer: a.text, endOffset: 5, toString: () => 'lpha' }
  const native = { rangeCount: 1, isCollapsed: false, anchorNode: a.text, anchorOffset: 1,
    focusNode: a.text, focusOffset: 5, getRangeAt: () => clipped }
  const point = (blockId, offset) => ({ blockId, fieldKey: 'text', offset })
  const bookmark = { anchor: point('a', 1), focus: point('b', 4) }
  let active = true
  const selectionPort = {
    get projected() { return active }, get range() { return active ? full : null },
    get bookmark() { return active ? bookmark : null },
    deactivate() { active = false }, activate() { throw new Error('Already owned projected range must not be re-admitted from native Selection') },
  }
  const selection = { capture: () => ({ anchor: point('a', 1), focus: point('a', 5) }) }
  const runtime = {
    health: 'ready', readOnly: false, generation: 1, revision: 0,
    prepareExtensionValue: callback => callback(), canAccessFormattingSelection: () => true,
    get: id => blocks.has(id) ? { id, type: 'paragraph', data: {} } : null,
    indexOf: id => ids.indexOf(id), ids: () => ids, getTextAlign: () => null,
  }
  const reconciler = {
    resolveEditableTarget: node => [...fields.values()].find(field => field.element.contains(node)),
    getEditableField: (id, key) => key === 'text' ? fields.get(id) : null,
    getEditableFields: id => fields.has(id) ? [fields.get(id)] : [],
    getElement: id => blocks.get(id),
  }
  const observed = []
  const registry = { blockTypes: ['paragraph'], getBlockDefinition: () => ({ type: 'paragraph',
    capabilities: { formatting: { inlineTools: true } } }) }
  const toolbar = new InlineToolbar({ root, runtime, registry, reconciler, selection, selectionPort,
    view: { element: reconciler.getElement }, tools: [{ type: 'bold', icon: '',
      isActive(current) { observed.push({ blockIds: current.blockIds, text: current.text }); return false }, toggle() {} }] })
  try {
    toolbar.show()
    assert.deepEqual(observed, [{ blockIds: ids, text: 'lphaBrav' }], 'The toolbar must use the full logical interval')
    assert.equal(active, true, 'Reading the clipped native range retired the valid logical selection')
  } finally { toolbar.destroy() }
})

for (const change of ['new interval', 'reversed interval']) {
  test(`open type menu cannot convert a retired native selection: ${change}`, () => {
    const h = directedToolbarFixture()
    try {
      const convert = h.openType()
      // DOM Range order alone cannot distinguish the two directed intervals.
      // No selectionchange event is delivered before the retained action runs.
      if (change === 'new interval') h.native.focusOffset = 5
      else {
        h.native.anchorOffset = 7
        h.native.focusOffset = 1
      }
      convert()
      assert.deepEqual(h.conversions, [], 'old conversion acted on a newer selection')
    } finally { h.toolbar.destroy() }
  })
}

test('open type menu cannot convert after a foreign focus and return to the toolbar', () => {
  const h = directedToolbarFixture()
  try {
    const convert = h.openType()
    const document = h.field.ownerDocument
    const outside = document.createElement('button')
    // Deliver the platform focus boundary without a queued selectionchange.
    for (const target of [outside, h.control]) {
      const previous = document.activeElement
      document.activeElement = target
      const event = new Event('focusin')
      Object.defineProperties(event, { target: { value: target }, relatedTarget: { value: previous } })
      document.dispatchEvent(event)
    }
    convert()
    assert.deepEqual(h.conversions, [], 'foreign focus revived an old conversion')
  } finally { h.toolbar.destroy() }
})
