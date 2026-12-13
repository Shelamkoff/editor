import test from 'node:test'
import assert from 'node:assert/strict'
import { getEventListeners } from 'node:events'
import { InlineToolbar } from '../../../core/InlineToolbar.js'
import { DocumentRuntime } from '../../../core/DocumentRuntime.js'
import { createHeadingPlugin } from '@shelamkoff/rector-plugin-heading'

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
  focus() {
    if (this.ownerDocument.focusElement) this.ownerDocument.focusElement(this)
    else this.ownerDocument.activeElement = this
  }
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
    // Node's EventTarget does not honor boolean capture on removal. Normalize
    // the browser's equivalent boolean form without relaxing capture identity.
    removeEventListener(type, listener, options) {
      EventTarget.prototype.removeEventListener.call(this, type, listener,
        typeof options === 'boolean' ? { capture: options } : options)
    },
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
function directedToolbarFixture({ clearOnToolbarFocus = false, focusEvents = clearOnToolbarFocus, realHistory = false, backward = false } = {}) {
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
  const native = { rangeCount: 1, isCollapsed: false, anchorNode: text, anchorOffset: backward ? 7 : 1,
    focusNode: text, focusOffset: backward ? 1 : 7, getRangeAt: () => range }
  const clearNative = () => Object.assign(native, { rangeCount: 0, isCollapsed: true, anchorNode: null, focusNode: null, anchorOffset: 0, focusOffset: 0 })
  if (focusEvents) document.focusElement = target => {
    if (document.activeElement === target) return
    const previous = document.activeElement
    document.activeElement = target
    if (clearOnToolbarFocus && target !== field) clearNative()
    const event = new Event('focusin')
    Object.defineProperties(event, { target: { value: target }, relatedTarget: { value: previous } })
    document.dispatchEvent(event)
  }
  const point = offset => ({ blockId: 'a', fieldKey: 'text', offset })
  const restored = []
  const selection = {
    capture: () => realHistory && document.activeElement !== field ? null
      : ({ anchor: point(native.anchorOffset), focus: point(native.focusOffset) }),
    restore(bookmark) { restored.push(bookmark); return true },
  }
  const record = { id: 'a', type: 'heading', data: { text: 'Heading text', level: 2 } }
  const conversions = []
  let runtime = {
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
  let registry = { blockTypes: ['heading', 'paragraph'], getBlockDefinition: type => type === 'paragraph'
    ? { type, label: { key: 'title', fallback: 'Paragraph' } } : ({ type: 'heading',
    label: { key: 'title', fallback: 'Heading' }, capabilities: { inlineControls: {
      kind: 'actions', actions: () => [{ id: 'h2', label: { key: 'h2', fallback: 'Heading 2' }, active: true }],
      apply: data => data,
    } },
  }) }
  if (realHistory) {
    const heading = createHeadingPlugin({ injectStyles: false })
    registry = { blockTypes: ['heading'], defaultBlockType: 'heading',
      hasBlock: type => type === 'heading', getBlockDefinition: type => type === 'heading' ? heading : undefined,
      getInlineDefinition: () => undefined }
    runtime = new DocumentRuntime({ registry, data: { version: '2.0.0', blocks: [{ ...record, dataVersion: 2 }] }, selection })
  }
  const toolbar = new InlineToolbar({ root, runtime, registry, reconciler, selection, view: { element: reconciler.getElement, reconcileInteraction() {} } })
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
  return { toolbar, control, native, open, field, text, runtime, descriptor, conversions, openType, clearNative, root, document, element, restored }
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


// Model the focus/Selection boundary independently of InlineToolbar. These
// tests prove admission and retirement, not the native browser's Tab order.
function tabFromAuthor(h, { prevented = false, key = 'Tab' } = {}) {
  const event = new Event('keydown', { cancelable: true })
  Object.defineProperties(event, { target: { value: h.document.activeElement }, key: { value: key }, isTrusted: { value: true } })
  h.document.dispatchEvent(event)
  if (prevented) event.preventDefault()
  return event
}

test('direct native Tab handoff preserves an admitted range when toolbar focus clears Selection', () => {
  const h = directedToolbarFixture({ clearOnToolbarFocus: true })
  try {
    const tab = tabFromAuthor(h)
    assert.equal(tab.defaultPrevented, false, 'editor must not trap Tab')
    h.control.focus()
    assert.equal(h.native.rangeCount, 0, 'platform removed native selection during handoff')
    h.open()
    assert.equal(h.control.getAttribute('aria-expanded'), 'true', 'the toolbar lost its accepted author range')
  } finally { h.toolbar.destroy() }
})

for (const reason of ['no keyboard handoff', 'prevented Tab', 'changed author interval', 'intervening focus owner', 'revision changed', 'field replaced', 'new selection then cleared']) {
  test(`empty native Selection cannot authorize an old toolbar command: ${reason}`, () => {
    const h = directedToolbarFixture({ clearOnToolbarFocus: true })
    try {
      if (reason === 'changed author interval') h.native.focusOffset = 5
      if (reason !== 'no keyboard handoff') tabFromAuthor(h, { prevented: reason === 'prevented Tab' })
      if (reason === 'intervening focus owner') {
        const auxiliary = h.document.createElement('button')
        h.root.append(auxiliary)
        auxiliary.focus()
      }
      if (reason === 'revision changed') h.runtime.revision++
      h.control.focus()
      if (reason === 'field replaced') {
        const next = h.document.createElement('h2')
        h.field.parentNode.append(next)
        h.descriptor.element = next
        h.field.remove()
      }
      if (reason === 'new selection then cleared') {
        Object.assign(h.native, { rangeCount: 1, isCollapsed: false, anchorNode: h.text, focusNode: h.text, anchorOffset: 2, focusOffset: 5 })
        h.document.dispatchEvent(new Event('selectionchange'))
        h.clearNative()
      }
      h.open()
      assert.equal(h.control.getAttribute('aria-expanded'), 'false', 'retired author interval reopened a menu')
    } finally { h.toolbar.destroy() }
  })
}


// The actual editor places its Add/Settings buttons before InlineToolbar.
// A keyboard-only journey may traverse them, but no unrelated command may
// inherit the earlier author's selection.
function blockToolbarButtons(h) {
  const chrome = h.document.createElement('div')
  chrome.className = 'oe-toolbar'
  chrome.classList.contains = name => name === 'oe-toolbar'
  const add = h.document.createElement('button'), settings = h.document.createElement('button')
  chrome.append(add, settings)
  h.root.append(chrome)
  return [add, settings]
}

for (const clearOnToolbarFocus of [false, true]) {
  test(`native Tab traverses the editor's block toolbar without losing the accepted interval / clears=${clearOnToolbarFocus}`, () => {
    const h = directedToolbarFixture({ clearOnToolbarFocus, focusEvents: true })
    try {
      for (const target of [...blockToolbarButtons(h), h.control]) {
        assert.equal(tabFromAuthor(h).defaultPrevented, false)
        target.focus()
        h.document.dispatchEvent(new Event('selectionchange'))
      }
      h.open()
      assert.equal(h.control.getAttribute('aria-expanded'), 'true')
    } finally { h.toolbar.destroy() }
  })
}

for (const interruption of ['other key', 'unrelated focus', 'unproven focus transfer']) {
  test(`block toolbar navigation cannot resume its old range after ${interruption}`, () => {
    const h = directedToolbarFixture({ clearOnToolbarFocus: true })
    try {
      const [add] = blockToolbarButtons(h)
      tabFromAuthor(h)
      add.focus()
      if (interruption === 'other key') tabFromAuthor(h, { key: 'Enter' })
      if (interruption === 'unrelated focus') {
        const unrelated = h.document.createElement('button')
        h.root.append(unrelated)
        unrelated.focus()
      }
      if (interruption !== 'unproven focus transfer') tabFromAuthor(h)
      h.control.focus()
      h.open()
      assert.equal(h.control.getAttribute('aria-expanded'), 'false')
    } finally { h.toolbar.destroy() }
  })
}

test('a rejected newer native interval cannot revive the transferred range when Selection clears again', () => {
  const h = directedToolbarFixture({ clearOnToolbarFocus: true })
  try {
    tabFromAuthor(h)
    h.control.focus()
    Object.assign(h.native, { rangeCount: 1, isCollapsed: false, anchorNode: h.text, focusNode: h.text, anchorOffset: 2, focusOffset: 5 })
    h.open()
    assert.equal(h.control.getAttribute('aria-expanded'), 'false')
    h.clearNative()
    h.open()
    assert.equal(h.control.getAttribute('aria-expanded'), 'false', 'a previously rejected interval revived an older transfer')
  } finally { h.toolbar.destroy() }
})

// Real toolbar, Heading capability, document runtime and history. Only the
// browser focus/selection boundary is modelled: a menu button cannot capture
// an author bookmark after it takes focus.
for (const backward of [false, true]) {
  test(`heading level action records its admitted ${backward ? 'backward' : 'forward'} author interval for Undo and Redo`, () => {
    const h = directedToolbarFixture({ realHistory: true, backward })
    try {
      const point = offset => ({ blockId: 'a', fieldKey: 'text', offset })
      const bookmark = { anchor: point(backward ? 7 : 1), focus: point(backward ? 1 : 7) }
      h.control.focus()
      h.open()
      assert.equal(h.control.getAttribute('aria-expanded'), 'true')
      const menu = h.element.children.find(node => node.className === 'oe-inline-toolbar__level-dropdown')
      const action = menu.children[0].children.find(node => node.dataset.actionId === 'h3')
      assert.ok(action, 'Heading level 3 must be available')
      action.focus()
      action.captured('click')({ preventDefault() {}, stopPropagation() {} })
      assert.deepEqual(h.runtime.get('a').data, { text: 'Heading text', level: 3 })
      assert.equal(h.runtime.canUndo, true)
      assert.equal(h.runtime.undo(), true)
      assert.deepEqual(h.runtime.get('a').data, { text: 'Heading text', level: 2 })
      assert.deepEqual(h.restored.at(-1), bookmark, 'Undo must restore the author interval, not the menu focus')
      assert.equal(h.runtime.canUndo, false)
      assert.equal(h.runtime.redo(), true)
      assert.deepEqual(h.runtime.get('a').data, { text: 'Heading text', level: 3 })
      assert.deepEqual(h.restored.at(-1), bookmark)
      assert.equal(h.runtime.canRedo, false)
    } finally { h.toolbar.destroy(); h.runtime.destroy() }
  })
}

for (const clearOnToolbarFocus of [false, true]) {
  test(`Escape returns an admitted keyboard interval to its trigger without losing subsequent Heading actions / clears=${clearOnToolbarFocus}`, () => {
    const h = directedToolbarFixture({ clearOnToolbarFocus, focusEvents: true, backward: true })
    try {
      tabFromAuthor(h)
      h.control.focus()
      h.open()
      assert.equal(h.control.getAttribute('aria-expanded'), 'true', 'the original author interval was not admitted')
      const menu = h.element.children.find(node => node.className === 'oe-inline-toolbar__level-dropdown')
      const item = menu.children[0].children[0]
      item.focus()
      assert.equal(h.document.activeElement, item)
      const event = tabFromAuthor(h, { key: 'Escape' })
      menu.captured('keydown')(event)
      assert.equal(event.defaultPrevented, true)
      assert.equal(h.control.getAttribute('aria-expanded'), 'false')
      assert.equal(h.document.activeElement, h.control, 'Escape did not return focus to the trigger')
      h.document.dispatchEvent(new Event('selectionchange'))
      h.open()
      assert.equal(h.control.getAttribute('aria-expanded'), 'true', 'Escape lost the admitted keyboard interval')
      if (!clearOnToolbarFocus) assert.deepEqual([h.native.anchorOffset, h.native.focusOffset], [7, 1])
      assert.equal(h.runtime.revision, 0, 'navigation or cancellation changed the authored document')
    } finally { h.toolbar.destroy() }
  })
}

test('Escape after a retired keyboard interval cannot revive the previous Heading menu', () => {
  const h = directedToolbarFixture({ clearOnToolbarFocus: true })
  try {
    tabFromAuthor(h)
    h.control.focus()
    h.open()
    assert.equal(h.control.getAttribute('aria-expanded'), 'true')
    const menu = h.element.children.find(node => node.className === 'oe-inline-toolbar__level-dropdown')
    menu.children[0].children[0].focus()
    h.runtime.revision++
    menu.captured('keydown')(tabFromAuthor(h, { key: 'Escape' }))
    assert.equal(h.control.getAttribute('aria-expanded'), 'false')
    h.open()
    assert.equal(h.control.getAttribute('aria-expanded'), 'false', 'Escape revived retired formatting authority')
  } finally { h.toolbar.destroy() }
})

test('destroy removes every toolbar document subscription while retaining unrelated listeners', t => {
  const h = fixture()
  t.after(() => h.toolbar.destroy())
  const types = ['selectionchange', 'mouseup', 'mousedown', 'focusin', 'keydown']
  const external = () => {}
  // Tooltip also owns a document scroll listener; preserve external listeners
  // regardless of the ordering of toolbar and tooltip registration.
  for (const type of types) {
    const owned = getEventListeners(h.document, type)
    assert.equal(owned.length, 1, type)
    h.document.addEventListener(type, external)
  }
  h.toolbar.destroy()
  h.toolbar.destroy()
  for (const type of types) assert.deepEqual(getEventListeners(h.document, type), [external], type)
  assert.equal(h.root.contains(h.element), false)
})
