import test from 'node:test'
import assert from 'node:assert/strict'
import { getEventListeners } from 'node:events'
import { SlashCommandController } from './SlashCommandController.js'

function fixture() {
  const handlers = new Map()
  let ownershipReads = 0
  let nativeInputReads = 0
  const menu = {
    style: {},
    setAttribute() {},
    replaceChildren() {},
    remove() {},
  }
  const document = {
    defaultView: {
      AbortController,
      addEventListener() {},
      getSelection() {
        nativeInputReads++
        throw new Error('destroyed slash owner read native selection')
      },
    },
    createElement(tag) {
      assert.equal(tag, 'ul', 'a stale callback allocated a new menu element')
      return menu
    },
    addEventListener() {},
  }
  const root = {
    ownerDocument: document,
    appendChild(element) { assert.strictEqual(element, menu) },
    addEventListener(type, callback) { handlers.set(type, callback) },
  }
  const controller = new SlashCommandController({
    root,
    runtime: { readOnly: false },
    registry: { blockTypes: [], inlineTypes: [] },
    reconciler: {
      resolveEditableTarget() {
        ownershipReads++
        throw new Error('destroyed slash owner accessed a retired editing field')
      },
    },
    selection: { capture() { throw new Error('retired slash owner captured selection') } },
    view: {},
    inlineCommands: {},
  })
  return { controller, handlers, get ownershipReads() { return ownershipReads },
    get nativeInputReads() { return nativeInputReads } }
}

test('captured Slash input event cannot access a retired editing host after destroy', () => {
  const h = fixture()
  const retainedInput = h.handlers.get('input')
  assert.equal(typeof retainedInput, 'function')
  h.controller.destroy()
  assert.doesNotThrow(() => retainedInput({ target: {}, isComposing: false }))
  assert.equal(h.ownershipReads, 0)
  assert.equal(h.nativeInputReads, 0)
  assert.equal(h.controller.isOpen, false)
})

test('Slash retained keyboard and scroll callbacks do not recreate menu after teardown', t => {
  const h = activeSlashKeyHarness({ blockItem: true })
  t.after(() => h.controller.destroy())
  h.input()
  assert.equal(h.controller.isOpen, true)
  const keyboard = h.handlers.get('keydown')
  const [scroll] = getEventListeners(h.root.ownerDocument, 'scroll')
  assert.equal(typeof scroll, 'function')
  h.controller.destroy()
  h.root.getBoundingClientRect = () => { throw new Error('retired Slash menu read layout') }
  let prevented = false
  assert.doesNotThrow(() => keyboard({
    key: 'Enter', target: h.field, defaultPrevented: false,
    preventDefault() { prevented = true },
  }))
  assert.doesNotThrow(() => scroll())
  assert.equal(prevented, false)
  assert.equal(h.controller.isOpen, false)
  assert.deepEqual(h.menu.children, [])
  assert.equal(h.menu.removed, true)
})
test('failed Slash command metadata preparation leaves no orphan menu', () => {
  let attached = false, removed = 0
  const menu = {
    style: {},
    setAttribute() {},
    replaceChildren() {},
    remove() { attached = false; removed++ },
  }
  const document = {
    defaultView: { AbortController },
    createElement() { return menu },
    addEventListener() {},
  }
  const root = {
    ownerDocument: document,
    appendChild(node) { assert.equal(node, menu); attached = true },
    addEventListener() {},
  }
  assert.throws(() => new SlashCommandController({
    root, runtime: { readOnly: false },
    registry: {
      blockTypes: ['paragraph'], inlineTypes: [],
      getBlockDefinition() {
        return { type: 'paragraph', label: { key: 'name', fallback: 'Paragraph' } }
      },
    },
    reconciler: {}, selection: {}, view: {}, inlineCommands: {},
    translate() { throw new Error('locale provider failed') },
  }), /locale provider failed/)
  assert.equal(attached, false,
    'failed item preparation left a menu without any destroyable controller')
  assert.equal(removed, 1, 'failed Slash menu was not disposed exactly once')
})

test('failed Slash listener registration releases menu and partially added listeners', () => {
  let attached = false, removed = 0
  const listeners = new Map()
  const menu = {
    style: {}, setAttribute() {}, replaceChildren() {},
    remove() { attached = false; removed++ },
  }
  const attach = (type, callback, options = {}) => {
    const callbacks = listeners.get(type) ?? []
    callbacks.push(callback)
    listeners.set(type, callbacks)
    options.signal?.addEventListener?.('abort', () => {
      listeners.set(type, (listeners.get(type) ?? []).filter(fn => fn !== callback))
    })
    if (type === 'keydown') throw new Error('slash listener host failed')
  }
  const document = {
    defaultView: { AbortController, addEventListener: attach },
    createElement() { return menu },
    addEventListener: attach,
  }
  const root = {
    ownerDocument: document,
    appendChild() { attached = true },
    addEventListener: attach,
  }
  assert.throws(() => new SlashCommandController({
    root, runtime: { readOnly: false },
    registry: { blockTypes: [], inlineTypes: [] },
    reconciler: {}, selection: {}, view: {}, inlineCommands: {},
  }), /slash listener host failed/)
  assert.equal(attached, false, 'failed constructor retained an orphan menu')
  assert.equal(removed, 1)
  assert.deepEqual([...listeners.values()].flat(), [],
    'failed constructor retained native handlers without a controller to destroy')
})

test('Slash input owner resolver cannot continue after destroying its editor', () => {
  const callbacks = new Map()
  let reads = 0, controller
  const menu = { style: {}, setAttribute() {}, replaceChildren() {}, remove() {} }
  const document = {
    defaultView: { AbortController },
    createElement() { return menu },
    addEventListener() {},
  }
  const root = {
    ownerDocument: document,
    appendChild() {},
    addEventListener(type, callback) { callbacks.set(type, callback) },
  }
  controller = new SlashCommandController({
    root, runtime: { readOnly: false },
    registry: { blockTypes: [], inlineTypes: [] },
    reconciler: {
      resolveEditableTarget() {
        controller.destroy()
        return { mode: 'rich-text', blockId: 'a', fieldKey: 'text', element: {} }
      },
    },
    selection: {
      capture() { reads++; throw new Error('destroyed Slash controller read selection') },
    },
    view: {}, inlineCommands: {},
  })
  assert.doesNotThrow(() => callbacks.get('input')({
    target: {}, isComposing: false,
  }), 'an obsolete Slash input handler continued through native selection')
  assert.equal(reads, 0)
  assert.equal(controller.isOpen, false)
})
test('Slash input in read-only mode dismisses an already open command menu', () => {
  const handlers = new Map()
  const text = { nodeType: 3, textContent: '/' }
  const field = {
    nodeType: 1, tagName: 'P', isConnected: true, childNodes: [text],
    hasAttribute() { return false },
    contains(node) { return node === text },
  }
  text.parentElement = field
  text.parentNode = field
  const menu = {
    style: {}, children: [], offsetWidth: 100, offsetHeight: 100,
    setAttribute() {}, replaceChildren() { this.children = [] },
    appendChild(node) { this.children.push(node) }, remove() {},
  }
  const document = {
    defaultView: {
      AbortController, innerWidth: 1000, innerHeight: 1000,
      getSelection() {
        return { focusNode: text, focusOffset: 1, rangeCount: 1, isCollapsed: true }
      },
      addEventListener() {},
    },
    createElement(type) {
      if (type === 'ul') return menu
      return { className: '', setAttribute() {}, textContent: '' }
    },
    createRange() {
      return {
        selectNodeContents() {}, setEnd() {}, setStart() {},
        toString() { return '/' },
        getClientRects() { return [{ left: 20, top: 10, bottom: 30 }] },
        getBoundingClientRect() { return { left: 20, top: 10, bottom: 30 } },
      }
    },
    addEventListener() {},
  }
  field.ownerDocument = document
  const root = {
    ownerDocument: document,
    getBoundingClientRect() { return { left: 0, top: 0, right: 1000, bottom: 1000 } },
    contains(node) { return node === field },
    appendChild() {},
    addEventListener(type, callback) { handlers.set(type, callback) },
  }
  const runtime = { readOnly: false, modeEpoch: 0 }
  const controller = new SlashCommandController({
    root, runtime, registry: { blockTypes: [], inlineTypes: [] },
    reconciler: {
      resolveEditableTarget() {
        return { mode: 'rich-text', blockId: 'a', fieldKey: 'text', element: field }
      },
      getEditableField() {
        return { mode: 'rich-text', element: field }
      },
    },
    selection: {
      capture() {
        const point = { blockId: 'a', fieldKey: 'text', offset: 1 }
        return { anchor: point, focus: { ...point } }
      },
    },
    view: {}, inlineCommands: {},
  })
  const input = () => handlers.get('input')({ target: field, isComposing: false })
  try {
    input()
    assert.equal(controller.isOpen, true, 'fixture did not open a native Slash query')
    runtime.readOnly = true
    input()
    assert.equal(controller.isOpen, false,
      'read-only input left the old command menu open')
  } finally {
    controller.destroy()
  }
})
function activeSlashKeyHarness({ blockItem = false, inlineItem = false } = {}) {
  const handlers = new Map()
  const actions = []
  const text = { nodeType: 3, data: '/', textContent: '/', length: 1 }
  const field = {
    nodeType: 1, tagName: 'P', isConnected: true, childNodes: [text],
    hasAttribute() { return false },
    contains(node) { return node === text },
  }
  text.parentNode = field
  text.parentElement = field
  const menu = {
    style: {}, children: [], offsetWidth: 100, offsetHeight: 100,
    setAttribute() {},
    replaceChildren() { this.children = [] },
    appendChild(node) { this.children.push(node) },
    remove() { this.removed = true },
    contains() { return false },
  }
  let composing = false
  const ownerDocument = Object.assign(new EventTarget(), {
    defaultView: Object.assign(new EventTarget(), {
      AbortController, innerWidth: 1000, innerHeight: 1000,
      getSelection() { return { focusNode: text, focusOffset: 1, rangeCount: 1, isCollapsed: true } },
    }),
    createElement(tag) {
      if (tag === 'ul') return menu
      return {
        className: '', style: {}, textContent: '', setAttribute() {},
        classList: { add() {} }, append() {}, addEventListener() {},
        scrollIntoView() {},
      }
    },
    createRange() {
      return {
        selectNodeContents() {}, setEnd() {}, setStart() {},
        toString() { return '/' },
        getClientRects() { return [{ left: 20, top: 10, bottom: 30 }] },
        getBoundingClientRect() { return { left: 20, top: 10, bottom: 30 } },
      }
    },
  })
  field.ownerDocument = ownerDocument
  const root = Object.assign(new EventTarget(), {
    ownerDocument,
    getBoundingClientRect() { return { left: 0, top: 0, right: 1000, bottom: 1000 } },
    contains(node) { return node === field },
    appendChild() {},
    addEventListener(type, handler, options) {
      handlers.set(type, handler)
      EventTarget.prototype.addEventListener.call(this, type, handler, options)
    },
  })
  const runtime = {
    readOnly: false, modeEpoch: 0, generation: 1, revision: 1,
    has() { return true },
    applySlashBlockCommand() { actions.push('apply block'); return 'converted' },
    interact(name, operation) {
      actions.push(name)
      return operation()
    },
    replaceRichText() { actions.push('author mutation'); return true },
  }
  const reconciler = {
    getEditableFields() { return [{ key: 'text', element: field, mode: 'rich-text' }] },
    getEditableField() { return { element: field, mode: 'rich-text' } },
    resolveEditableTarget() {
      return { blockId: 'a', fieldKey: 'text', mode: 'rich-text', element: field }
    },
  }
  const selection = {
    capture() {
      const point = { blockId: 'a', fieldKey: 'text', offset: 1 }
      return { anchor: point, focus: { ...point } }
    },
    setCaret() { actions.push('caret') },
    restore() { actions.push('restore selection'); return true },
  }
  const view = {
    currentId: 'a',
    reconcileInteraction() { actions.push('reconcile') },
    setCurrent(id) { this.currentId = id; actions.push('set current') },
    element() { return field },
    focus() { actions.push('focus') },
  }
  const inlineCommands = { insert() { actions.push('insert inline') } }
  const controller = new SlashCommandController({
    root, runtime,
    registry: {
      blockTypes: blockItem ? ['quote'] : [],
      inlineTypes: inlineItem ? ['color'] : [],
      getBlockDefinition() { return { type: 'quote', icon: '' } },
      getInlineDefinition() { return { type: 'color', icon: '' } },
    },
    reconciler, selection, view, inlineCommands, isComposing: () => composing,
  })
  const input = () => handlers.get('input')({ target: field, isComposing: false })
  const keydown = key => {
    let prevented = false, stopped = false
    handlers.get('keydown')({
      key, target: field, defaultPrevented: false,
      preventDefault() { prevented = true },
      stopPropagation() { stopped = true },
    })
    return { prevented, stopped }
  }
  return { controller, runtime, reconciler, selection, root, field, menu,
    handlers, actions, input, keydown, setComposing(value) { composing = value } }
}

test('Slash keydown cannot delete author text after an ownership callback destroys the menu', () => {
  const h = activeSlashKeyHarness()
  h.input()
  assert.equal(h.controller.isOpen, true)
  h.reconciler.getEditableField = () => {
    h.controller.destroy()
    return { element: h.field, mode: 'rich-text' }
  }
  assert.doesNotThrow(() => h.keydown('Escape'))
  assert.deepEqual(h.actions, [], 'retired menu performed a canonical Slash cancellation')
  assert.equal(h.controller.isOpen, false)
})

test('Slash Escape cannot author after a control-mode change from its field resolver', () => {
  const h = activeSlashKeyHarness()
  h.input()
  h.reconciler.getEditableField = () => {
    h.runtime.modeEpoch += 2
    return { element: h.field, mode: 'rich-text' }
  }
  assert.doesNotThrow(() => h.keydown('Escape'))
  assert.deepEqual(h.actions, [], 'old Slash key wrote after a control-mode round trip')
  h.controller.destroy()
})

test('Slash Escape cannot edit after close() synchronously destroys the menu owner', () => {
  const h = activeSlashKeyHarness()
  h.input()
  const clear = h.menu.replaceChildren.bind(h.menu)
  let retired = false
  h.menu.replaceChildren = () => {
    clear()
    if (!retired) {
      retired = true
      h.controller.destroy()
    }
  }
  assert.doesNotThrow(() => h.keydown('Escape'))
  assert.equal(retired, true)
  assert.deepEqual(h.actions, [], 'Escape continued authoring after menu close retired its editor')
})
test('Slash focusout does not read a retired session after relatedTarget getter destroys its owner', () => {
  const h = activeSlashKeyHarness()
  h.input()
  assert.equal(h.controller.isOpen, true)
  assert.doesNotThrow(() => h.handlers.get('focusout')({
    get relatedTarget() {
      h.controller.destroy()
      return {}
    },
  }), 'focusout resumed after a getter destroyed the Slash owner')
  assert.equal(h.controller.isOpen, false)
})

test('Slash focusout from a retired session cannot close a reentrant successor', () => {
  const h = activeSlashKeyHarness()
  h.input()
  let replacements = 0
  h.handlers.get('focusout')({
    get relatedTarget() {
      replacements++
      h.input()
      return {}
    },
  })
  assert.equal(replacements, 1)
  assert.equal(h.controller.isOpen, true,
    'old focusout canceled a newer Slash session created by its relatedTarget reader')
  h.controller.destroy()
})

test('Slash menu rendering stops when replaceChildren tears down the editor', () => {
  const h = activeSlashKeyHarness()
  const previous = h.menu.replaceChildren.bind(h.menu)
  let retired = false
  h.menu.replaceChildren = () => {
    previous()
    if (!retired) {
      retired = true
      h.controller.destroy()
    }
  }
  h.input()
  assert.equal(retired, true)
  assert.equal(h.controller.isOpen, false)
  assert.deepEqual(h.menu.children, [],
    'stale menu renderer appended items to a detached menu after destroy')
})
test('Slash block selection cannot commit after menu-close callback destroys its controller', () => {
  const h = activeSlashKeyHarness({ blockItem: true })
  h.input()
  assert.equal(h.controller.isOpen, true)
  const clear = h.menu.replaceChildren.bind(h.menu)
  let retired = false
  h.menu.replaceChildren = () => {
    clear()
    if (!retired) { retired = true; h.controller.destroy() }
  }
  assert.doesNotThrow(() => h.keydown('Enter'))
  assert.equal(retired, true)
  assert.deepEqual(h.actions, [],
    'a stale block command authored a document transaction after menu teardown')
})

test('Slash selection callback cannot insert an inline widget after teardown', () => {
  const h = activeSlashKeyHarness({ inlineItem: true })
  h.input()
  let restored = false
  h.selection.restore = () => {
    restored = true
    h.controller.destroy()
    return true
  }
  assert.doesNotThrow(() => h.keydown('Enter'))
  assert.equal(restored, true, 'inline selection restoration was not exercised')
  assert.deepEqual(h.actions, [],
    'an inline widget command ran after selection restoration retired the menu')
})

test('live Slash inline selection still commits through a healthy owned session', () => {
  const h = activeSlashKeyHarness({ inlineItem: true })
  h.input()
  const event = h.keydown('Enter')
  assert.equal(event.prevented, true)
  assert.deepEqual(h.actions, ['restore selection', 'insert inline'])
  h.controller.destroy()
})

for (const kind of ['caret', 'range']) {
  test(`Slash Enter cannot author after its native ${kind} selection is revoked`, () => {
    const h = activeSlashKeyHarness({ blockItem: true })
    h.input()
    const view = h.root.ownerDocument.defaultView
    const previous = view.getSelection()
    view.getSelection = () => ({ ...previous, isCollapsed: kind === 'caret', focusOffset: 0 })
    const result = h.keydown('Enter')
    assert.deepEqual(h.actions, [], 'revoked Slash range authored a command')
    assert.deepEqual(result, { prevented: false, stopped: false }, 'revoked Slash took the next author key')
    assert.equal(h.controller.isOpen, false)
    h.controller.destroy()
  })
}

// Native dispatch and AbortSignal subscription lifetime are real. The field
// target and selection geometry model the platform boundary only.
function dispatchSlash(h, type, properties = {}) {
  const event = new Event(type, { cancelable: true })
  Object.defineProperty(event, 'target', { value: h.field })
  Object.assign(event, properties)
  assert.equal(h.root.dispatchEvent(event), !event.defaultPrevented)
  return event
}

test('Slash subscriptions are released on destroy without removing another editor or external listeners', t => {
  const first = activeSlashKeyHarness({ inlineItem: true }), second = activeSlashKeyHarness({ inlineItem: true })
  t.after(() => { first.controller.destroy(); second.controller.destroy() })
  const sources = h => [
    ...['mousedown', 'input', 'compositionstart', 'keydown', 'focusout'].map(type => [h.root, type]),
    ...['selectionchange', 'scroll'].map(type => [h.root.ownerDocument, type]),
    [h.root.ownerDocument.defaultView, 'resize'],
  ]
  const external = () => {}
  const siblingSubscriptions = sources(second).map(([target, type]) => getEventListeners(target, type))
  for (const [index, [target, type]] of sources(first).entries()) {
    assert.equal(getEventListeners(target, type).length, 1, type)
    assert.equal(siblingSubscriptions[index].length, 1, type)
    target.addEventListener(type, external)
  }
  dispatchSlash(first, 'input')
  dispatchSlash(second, 'input')
  assert.equal(first.controller.isOpen, true)
  assert.equal(second.controller.isOpen, true)
  first.controller.destroy()
  first.controller.destroy()
  for (const [target, type] of sources(first)) assert.deepEqual(getEventListeners(target, type), [external], type)
  for (const [index, [target, type]] of sources(second).entries()) assert.deepEqual(getEventListeners(target, type), siblingSubscriptions[index], type)
  assert.equal(dispatchSlash(first, 'keydown', { key: 'Enter' }).defaultPrevented, false)
  assert.deepEqual(first.actions, [])
  assert.equal(dispatchSlash(second, 'keydown', { key: 'Enter' }).defaultPrevented, true)
  assert.deepEqual(second.actions, ['restore selection', 'insert inline'])
  second.controller.destroy()
  for (const [target, type] of sources(second)) assert.deepEqual(getEventListeners(target, type), [], type)
})

test('Slash leaves composing and previously prevented keys to their owner and reopens after composition', t => {
  const h = activeSlashKeyHarness({ inlineItem: true })
  t.after(() => h.controller.destroy())
  dispatchSlash(h, 'input')
  assert.equal(h.controller.isOpen, true)
  for (const properties of [{ isComposing: true }, { keyCode: 229 }]) {
    assert.equal(dispatchSlash(h, 'keydown', { key: 'Enter', ...properties }).defaultPrevented, false)
    assert.equal(h.controller.isOpen, true)
  }
  const prevented = new Event('keydown', { cancelable: true })
  Object.defineProperty(prevented, 'target', { value: h.field })
  prevented.key = 'Enter'
  prevented.preventDefault()
  h.root.dispatchEvent(prevented)
  assert.equal(h.controller.isOpen, true)
  h.setComposing(true)
  assert.equal(dispatchSlash(h, 'keydown', { key: 'Enter' }).defaultPrevented, false)
  dispatchSlash(h, 'compositionstart')
  assert.equal(h.controller.isOpen, false)
  dispatchSlash(h, 'input')
  assert.equal(h.controller.isOpen, false)
  h.setComposing(false)
  dispatchSlash(h, 'input', { isComposing: true })
  assert.equal(h.controller.isOpen, false)
  assert.deepEqual(h.actions, [])
  dispatchSlash(h, 'input')
  assert.equal(h.controller.isOpen, true)
  assert.equal(dispatchSlash(h, 'keydown', { key: 'Enter' }).defaultPrevented, true)
  assert.deepEqual(h.actions, ['restore selection', 'insert inline'])
})

test('a native selectionchange retires a Slash query immediately when the author caret moves', t => {
  const h = activeSlashKeyHarness({ inlineItem: true })
  t.after(() => h.controller.destroy())
  dispatchSlash(h, 'input')
  const doc = h.root.ownerDocument, view = doc.defaultView
  assert.equal(h.controller.isOpen, true)
  doc.dispatchEvent(new Event('selectionchange'))
  assert.equal(h.controller.isOpen, true)
  const original = view.getSelection
  view.getSelection = () => ({ ...original(), focusOffset: 0 })
  doc.dispatchEvent(new Event('selectionchange'))
  assert.equal(h.controller.isOpen, false)
  assert.deepEqual(h.menu.children, [])
  assert.equal(h.menu.style.display, 'none')
  assert.equal(dispatchSlash(h, 'keydown', { key: 'Enter' }).defaultPrevented, false)
  assert.deepEqual(h.actions, [])
})
