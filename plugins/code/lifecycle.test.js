// @ts-nocheck
import test from 'node:test'
import assert from 'node:assert/strict'
import { createCodePlugin } from './index.js'
import { createCodeRenderer } from '../../renderer/renderers/code/index.js'
import { loadHighlightRuntime } from '../../shared/highlightRuntime.js'
import { setImmediate as settle } from 'node:timers/promises'

class FakeClassList {
  #values = new Set()
  add(...names) { for (const name of names) this.#values.add(name) }
  remove(...names) { for (const name of names) this.#values.delete(name) }
  contains(name) { return this.#values.has(name) }
  toggle(name, force) {
    const next = force === undefined ? !this.#values.has(name) : Boolean(force)
    if (next) this.#values.add(name)
    else this.#values.delete(name)
    return next
  }
}

class FakeElement {
  constructor(tagName = 'div', ownerDocument) {
    this.tagName = tagName.toUpperCase()
    this.ownerDocument = ownerDocument
    this.className = ''
    this.classList = new FakeClassList()
    this.children = []
    this.childNodes = this.children
    this.parentNode = null
    this.parentElement = null
    this.dataset = {}
    this.style = { setProperty() {} }
    this.attributes = new Map()
    this.listeners = new Map()
    this.textContent = ''
    this.innerHTML = ''
    this.value = ''
    this.hidden = false
    this.disabled = false
    this.tabIndex = 0
    this.contentEditable = 'inherit'
    this.scrollTop = 0
    this.scrollLeft = 0
    this.selectionStart = 0
    this.selectionEnd = 0
  }
  setAttribute(name, value) { this.attributes.set(name, String(value)) }
  getAttribute(name) { return this.attributes.get(name) ?? null }
  hasAttribute(name) { return this.attributes.has(name) }
  removeAttribute(name) { this.attributes.delete(name) }
  // Deliberately retain callbacks to model delivery after DOM retirement.
  addEventListener(type, handler) {
    let handlers = this.listeners.get(type)
    if (!handlers) this.listeners.set(type, handlers = [])
    handlers.push(handler)
  }
  dispatch(type, extra = {}) {
    const event = { target: this, currentTarget: this, stopPropagation() {}, preventDefault() {}, ...extra }
    for (const handler of this.listeners.get(type) ?? []) handler(event)
    return event
  }
  append(...children) { for (const child of children) this.appendChild(child) }
  appendChild(child) {
    if (child.parentNode) child.parentNode.removeChild(child)
    this.children.push(child)
    child.parentNode = this
    child.parentElement = this
    return child
  }
  removeChild(child) {
    const index = this.children.indexOf(child)
    if (index < 0) throw new Error('Not a child')
    this.children.splice(index, 1)
    child.parentNode = null
    child.parentElement = null
    return child
  }
  focus() {}
}

function createHarness({ surface = 'editor', write } = {}) {
  let nextTimer = 0, beforeSchedule, beforeClear
  const timers = new Map(), writes = [], requests = [], cleared = []
  const window = Object.assign(new EventTarget(), {
    AbortController,
    navigator: {
      clipboard: {
        writeText(text) {
          assert.equal(this, window.navigator.clipboard, 'clipboard receiver must be preserved')
          writes.push(text)
          if (write) return write(text)
          return new Promise((resolve, reject) => requests.push({ resolve, reject }))
        },
      },
    },
    setTimeout(callback) {
      const id = ++nextTimer
      beforeSchedule?.()
      timers.set(id, callback)
      return id
    },
    clearTimeout(id) { cleared.push(id); beforeClear?.(id); timers.delete(id) },
  })
  const ownerDocument = {
    defaultView: window,
    createElement: tag => new FakeElement(tag, ownerDocument),
    addEventListener() {},
    removeEventListener() {},
  }
  const data = { code: 'abc', language: 'auto' }
  const feedback = {
    ownerDocument, writes, requests, cleared,
    resolveWrite: () => requests.at(-1).resolve(), timers: () => timers.size,
    timerEntries: () => [...timers.entries()],
    beforeSchedule(callback) { beforeSchedule = callback },
    beforeClear(callback) { beforeClear = callback },
    runTimers() {
      for (const [id, callback] of [...timers]) { timers.delete(id); callback() }
    },
  }
  if (surface === 'renderer') {
    const renderer = createCodeRenderer('test', {})
    const element = renderer.render({ id: 'code', type: 'code', data }, () => { throw new Error('Unexpected inline rendering') }, { ownerDocument })
    return {
      ...feedback,
      copyButton: element.children[0].children[1],
      successClass: 'test-code__copy--success',
      destroy: () => renderer.destroy(element),
    }
  }
  const definition = createCodePlugin({
    hljs: {
      getLanguage() { return false },
      highlightAuto() { return { value: 'abc' } },
      highlight() { return { value: 'abc' } },
    },
  })
  const runtimeController = new AbortController()
  const runtime = definition.setup({
    ownerDocument,
    signal: runtimeController.signal,
    isDefaultBlock: false,
    t: (_key, fallback = '') => fallback,
  })
  const instanceController = new AbortController()
  const instance = runtime.create(data, {
    ownerDocument,
    signal: instanceController.signal,
    createId: prefix => prefix + '-1',
    getData: () => data,
    updateData() {},
    commitDomMutation(operation) { operation() },
    requestSplit() {},
    requestExit() {},
    isReadOnly: () => false,
  })
  return {
    instance, runtime,
    destroy() { instance.destroy(); runtime.destroy() },
  }
}

test('Code synchronous projection failures still reach the update caller', () => {
  const f = createHarness(), fault = new Error('Controlled Code projection failure')
  const frame = f.instance.element.children.find(element => element.className === 'oe-code-frame')
  const surface = frame.children.find(element => element.className === 'oe-code-editor')
  const code = surface.children.find(element => element.tagName === 'PRE').children[0]
  Object.defineProperty(code, 'textContent', { configurable: true, set() { throw fault } })
  try {
    assert.throws(() => f.instance.update({ code: 'New source', language: 'plaintext' }), error => error === fault)
  } finally { f.instance.destroy(); f.runtime.destroy() }
})


async function mount(options) {
  await loadHighlightRuntime()
  return createHarness({ ...options, surface: 'renderer' })
}
const copied = f => f.copyButton.classList.contains(f.successClass)

test('Renderer Code ignores an old feedback timer after a later successful copy', async t => {
  const f = await mount()
  t.after(() => f.destroy())
  const initialIcon = f.copyButton.innerHTML
  f.copyButton.dispatch('click')
  f.resolveWrite()
  await settle()
  assert.equal(copied(f), true)
  const [[oldId, oldCallback]] = f.timerEntries()
  f.copyButton.dispatch('click')
  f.resolveWrite()
  await settle()
  assert.equal(copied(f), true)
  assert.deepEqual(f.writes, ['abc', 'abc'])
  assert.deepEqual(f.cleared, [oldId])
  assert.equal(f.timers(), 1)
  const [[newId]] = f.timerEntries()
  assert.notEqual(newId, oldId)
  oldCallback()
  assert.equal(copied(f), true, 'obsolete timer cleared current feedback')
  assert.notEqual(f.copyButton.innerHTML, initialIcon)
  assert.deepEqual(f.timerEntries().map(([id]) => id), [newId])
  f.destroy()
  assert.deepEqual(f.cleared, [oldId, newId])
  assert.equal(f.timers(), 0)
})

test('Renderer Code cancels a feedback timer returned after destruction during scheduling', async t => {
  const f = await mount()
  t.after(() => f.destroy())
  f.beforeSchedule(() => f.destroy())
  f.copyButton.dispatch('click')
  f.resolveWrite()
  await settle()
  assert.deepEqual(f.writes, ['abc'])
  assert.equal(f.timers(), 0, 'retired feedback retained a provisional timer')
  assert.equal(f.cleared.length, 1)
})

test('Renderer Code ignores a retained copy control adopted by a different parent', async t => {
  const f = await mount()
  t.after(() => f.destroy())
  const foreign = f.ownerDocument.createElement('aside')
  foreign.append(f.copyButton)
  f.copyButton.innerHTML = 'Foreign control'
  f.copyButton.dispatch('click')
  await settle()
  assert.deepEqual(f.writes, [], 'detached control started a clipboard write')
  assert.equal(f.copyButton.parentNode, foreign)
  assert.equal(f.copyButton.innerHTML, 'Foreign control')
  assert.equal(copied(f), false)
  assert.equal(f.timers(), 0)
})

test('Renderer Code discards feedback from a pending copy after its button is adopted', async t => {
  const f = await mount()
  t.after(() => f.destroy())
  const foreign = f.ownerDocument.createElement('aside')
  f.copyButton.dispatch('click')
  foreign.append(f.copyButton)
  f.copyButton.innerHTML = 'Foreign control'
  f.resolveWrite()
  await settle()
  assert.deepEqual(f.writes, ['abc'])
  assert.equal(f.copyButton.parentNode, foreign)
  assert.equal(f.copyButton.innerHTML, 'Foreign control')
  assert.equal(copied(f), false)
  assert.equal(f.timers(), 0)
})

test('Renderer Code contains a synchronous clipboard failure and preserves the previous feedback', async t => {
  const failure = new Error('Clipboard unavailable')
  let attempts = 0
  const f = await mount({ write() {
    if (++attempts === 2) throw failure
    return Promise.resolve()
  } })
  t.after(() => f.destroy())
  const initialIcon = f.copyButton.innerHTML
  f.copyButton.dispatch('click')
  await settle()
  assert.equal(copied(f), true)
  const [timer] = f.timerEntries()
  assert.doesNotThrow(() => f.copyButton.dispatch('click'))
  await settle()
  assert.deepEqual(f.writes, ['abc', 'abc'])
  assert.deepEqual(f.timerEntries(), [timer])
  assert.equal(copied(f), true)
  f.runTimers()
  assert.equal(copied(f), false)
  assert.equal(f.copyButton.innerHTML, initialIcon)
  assert.equal(f.timers(), 0)
})

test('Renderer Code retires the previous feedback before its timer cancellation', async t => {
  const f = await mount()
  t.after(() => f.destroy())
  f.copyButton.dispatch('click')
  f.resolveWrite()
  await settle()
  const [[first, oldCallback]] = f.timerEntries()
  let stayedCopied
  f.beforeClear(id => {
    if (id !== first) return
    oldCallback()
    stayedCopied = copied(f)
  })
  f.copyButton.dispatch('click')
  f.resolveWrite()
  await settle()
  assert.equal(stayedCopied, true, 'cancellation delivered an obsolete feedback reset')
  assert.equal(copied(f), true)
  assert.equal(f.timers(), 1)
  f.runTimers()
  assert.equal(copied(f), false)
  assert.equal(f.timers(), 0)
})

test('Renderer Code does not dispatch a clipboard method captured during destruction', async t => {
  const f = await mount()
  t.after(() => f.destroy())
  const clipboard = f.ownerDocument.defaultView.navigator.clipboard
  const write = clipboard.writeText
  let reads = 0
  Object.defineProperty(clipboard, 'writeText', { get() {
    reads++
    f.destroy()
    return write
  } })
  const initialIcon = f.copyButton.innerHTML
  f.copyButton.dispatch('click')
  await settle()
  assert.equal(reads, 1)
  assert.deepEqual(f.writes, [])
  assert.equal(f.copyButton.innerHTML, initialIcon)
  assert.equal(copied(f), false)
  assert.equal(f.timers(), 0)
})

test('Renderer Code preserves successful feedback after a rejected copy and permits retry', async t => {
  const f = await mount()
  t.after(() => f.destroy())
  const initialIcon = f.copyButton.innerHTML
  f.copyButton.dispatch('click')
  f.resolveWrite()
  await settle()
  assert.equal(copied(f), true)
  const [previous] = f.timerEntries()
  f.copyButton.dispatch('click')
  f.requests.at(-1).reject(new Error('Clipboard rejected the write'))
  await settle()
  assert.deepEqual(f.timerEntries(), [previous])
  assert.equal(copied(f), true)
  assert.deepEqual(f.cleared, [])
  f.copyButton.dispatch('click')
  f.resolveWrite()
  await settle()
  assert.deepEqual(f.writes, ['abc', 'abc', 'abc'])
  assert.deepEqual(f.cleared, [previous[0]])
  assert.equal(f.timers(), 1)
  f.runTimers()
  assert.equal(copied(f), false)
  assert.equal(f.copyButton.innerHTML, initialIcon)
})
