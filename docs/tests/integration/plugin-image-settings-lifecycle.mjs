import test from 'node:test'
import assert from 'node:assert/strict'
import { createImagePlugin } from '@shelamkoff/rector-plugin-image'
import { plainTextTemplate } from '../../../tests/helpers/plainTextTemplate.js'

// A signal-aware minimal owning-document fixture. The test observes the
// public mounted Image settings controls and canonical updateData changes.
class FakeElement {
  constructor(tag, ownerDocument) {
    this.tagName = tag.toUpperCase()
    this.ownerDocument = ownerDocument
    this.parentNode = null
    this.children = []
    this.className = ''
    this.dataset = {}
    this.style = {}
    this.attributes = new Map()
    this.value = ''
    this.checked = false
    this._text = ''
    this._html = ''
    this.hidden = false
    this.inert = false
    this.isConnected = true
    this.listeners = new Map()
    const element = this
    this.classList = {
      contains(name) { return element.className.split(/\s+/).includes(name) },
      add(...names) {
        const classes = new Set(element.className.split(/\s+/).filter(Boolean))
        for (const name of names) classes.add(name)
        element.className = [...classes].join(' ')
      },
      remove(...names) {
        const classes = new Set(element.className.split(/\s+/).filter(Boolean))
        for (const name of names) classes.delete(name)
        element.className = [...classes].join(' ')
      },
      toggle(name, desired) {
        const next = desired ?? !this.contains(name)
        if (next) this.add(name)
        else this.remove(name)
        return next
      },
    }
  }
  get textContent() { return this._text + this.children.map(child => child.textContent).join('') }
  set textContent(value) {
    this.replaceChildren()
    this._text = String(value)
    this._html = String(value)
  }
  get innerHTML() { return this._html || this.children.map(child => child.textContent).join('') }
  set innerHTML(value) {
    this.replaceChildren()
    this._html = String(value)
    this._text = String(value)
  }
  append(...children) { for (const child of children) this.appendChild(child) }
  appendChild(child) {
    if (child.nodeType === 11) {
      this.append(...child.childNodes)
      return child
    }
    if (typeof child === 'string') child = this.ownerDocument.createTextNode(child)
    child.remove()
    child.parentNode = this
    child.isConnected = this.isConnected
    this.children.push(child)
    return child
  }
  replaceChildren(...children) {
    for (const child of this.children) {
      child.parentNode = null
      child.isConnected = false
    }
    this.children = []
    this._text = ''
    this._html = ''
    this.append(...children)
  }
  remove() {
    if (this.parentNode) {
      const siblings = this.parentNode.children
      const index = siblings.indexOf(this)
      if (index >= 0) siblings.splice(index, 1)
      this.parentNode = null
    }
    this.isConnected = false
  }
  contains(node) {
    return node === this || this.children.some(child => child.contains(node))
  }
  insertAdjacentHTML() { /* Trusted icon markup is inert to settings contracts. */ }
  setAttribute(name, value) { this.attributes.set(name, String(value)) }
  getAttribute(name) { return this.attributes.get(name) ?? null }
  removeAttribute(name) { this.attributes.delete(name) }
  addEventListener(type, callback, options = {}) {
    if (options.signal?.aborted) return
    const listeners = this.listeners.get(type) ?? []
    listeners.push(callback)
    this.listeners.set(type, listeners)
    options.signal?.addEventListener('abort', () => {
      const index = listeners.indexOf(callback)
      if (index >= 0) listeners.splice(index, 1)
    }, { once: true })
  }
  fire(type, details = {}) {
    const event = { type, target: this, preventDefault() {}, stopPropagation() {}, ...details }
    for (const callback of [...(this.listeners.get(type) ?? [])]) callback(event)
  }
  querySelectorAll(selector) {
    const names = selector.split(',').map(value => value.trim())
    const found = []
    const visit = parent => {
      for (const child of parent.children) {
        if (child.nodeType === 3) continue
        if (names.some(name => name.startsWith('.')
          ? child.className.split(/\s+/).includes(name.slice(1))
          : child.tagName === name.toUpperCase())) found.push(child)
        visit(child)
      }
    }
    visit(this)
    return found
  }
  querySelector(selector) { return this.querySelectorAll(selector)[0] ?? null }
  focus() { this.ownerDocument.activeElement = this }
  getClientRects() { return [] }
  closest() { return null }
}

function mount(config = {}) {
  const ownerDocument = {
    activeElement: null,
    defaultView: { AbortController, addEventListener() {}, removeEventListener() {} },
    createElement(tag) {
      return tag === 'template' ? plainTextTemplate(ownerDocument) : new FakeElement(tag, ownerDocument)
    },
    createTextNode(value) {
      const node = new FakeElement('#text', ownerDocument)
      node.textContent = value
      return node
    },
    addEventListener() {},
  }
  const owner = new AbortController()
  const definition = createImagePlugin({ injectStyles: false, ...config })
  let canonical = {
    ...definition.schema.createDefault(),
    file: { url: 'https://example.test/image.png' },
    caption: '',
    styles: { height: '100px', borderRadius: '8px' },
  }
  let instance
  const updates = []
  const context = {
    ownerDocument,
    signal: owner.signal,
    isReadOnly: () => false,
    getData: () => canonical,
    createId: () => 'id',
    beginTask() {
      const task = new AbortController()
      return {
        signal: task.signal,
        cancel() { task.abort() },
        commit(producer) {
          if (task.signal.aborted) return false
          context.updateData(producer)
          return true
        },
      }
    },
    updateData(producer) {
      canonical = producer(structuredClone(canonical))
      updates.push(structuredClone(canonical))
      instance.update(canonical)
    },
  }
  instance = definition.setup({ t: (_key, fallback) => fallback }).create(canonical, context)
  const control = label => {
    const form = instance.element.querySelector('.oe-image__style-form')
    const row = form.querySelectorAll('label').find(item =>
      item.children.some(child => child.tagName === 'SPAN' && child.textContent === label))
    return row?.children.find(item => item.tagName === 'INPUT' || item.tagName === 'SELECT')
  }
  return {
    ownerDocument,
    instance,
    control,
    action(label) {
      return instance.element.querySelectorAll('button').findLast(button => button.textContent === label)
    },
    model: () => canonical,
    updates,
    external(next) {
      canonical = structuredClone(next)
      instance.update(canonical)
    },
    destroy() { instance.destroy(); owner.abort() },
  }
}

test('Image leaves Escape to the IME while a style field is being composed', () => {
  const h = mount()
  try {
    const height = h.control('Height')
    const dropdown = h.instance.element.querySelector('.oe-image__dropdown')
    height.focus()
    for (const composition of [{ isComposing: true }, { keyCode: 229 }]) {
      dropdown.fire('keydown', { key: 'Escape', target: height, ...composition })
      assert.ok(h.ownerDocument.activeElement === height, 'Escape interrupted image style input')
    }
    dropdown.fire('keydown', { key: 'Escape', target: height })
    assert.ok(h.ownerDocument.activeElement === dropdown.querySelector('button'))
  } finally { h.destroy() }
})

test('Image retired style inputs cannot mutate canonical data after an unrelated repaint', () => {
  const h = mount()
  try {
    const oldHeight = h.control('Height')
    assert.ok(oldHeight)
    h.external({ ...h.model(), styles: { ...h.model().styles, height: '220px' } })
    const currentHeight = h.control('Height')
    assert.notEqual(currentHeight, oldHeight)
    assert.equal(currentHeight.value, '220px')
    oldHeight.value = '999px'
    oldHeight.fire('change')
    assert.equal(h.model().styles.height, '220px',
      'detached Image style field changed canonical data')
    assert.equal(h.updates.length, 0)

    currentHeight.value = '240px'
    currentHeight.fire('change')
    assert.equal(h.model().styles.height, '240px', 'live style control lost its change handler')
    assert.equal(h.updates.length, 1)
  } finally { h.destroy() }
})

test('Image retired switches cannot overwrite active settings after a repaint', () => {
  const h = mount()
  try {
    const oldExpanded = h.control('Expanded')
    assert.ok(oldExpanded)
    h.external({ ...h.model(), expanded: true })
    const currentExpanded = h.control('Expanded')
    assert.notEqual(currentExpanded, oldExpanded)
    assert.equal(currentExpanded.checked, true)
    oldExpanded.checked = false
    oldExpanded.fire('change')
    assert.equal(h.model().expanded, true, 'retired Image switch changed canonical mode')
    currentExpanded.checked = false
    currentExpanded.fire('change')
    assert.equal(h.model().expanded, false, 'live Image switch stopped working')
  } finally { h.destroy() }
})

test('Image settings revoke listeners on block disposal', () => {
  const h = mount()
  const height = h.control('Height')
  const original = h.model().styles.height
  h.destroy()
  height.value = '777px'
  height.fire('change')
  assert.equal(h.model().styles.height, original)
  assert.equal(h.updates.length, 0)
})

test('Image uses the original library caption even when the provider changes its metadata', async t => {
  let caption = 'Selected image'
  const h = mount({ actions: [{ label: 'Library', async handler() {
    return {
      url: '/selected.png',
      get alt() {
        const selected = caption
        caption = 'A different image'
        return selected
      },
    }
  } }] })
  t.after(() => h.destroy())
  h.action('Library').fire('click')
  await Promise.resolve()
  assert.equal(h.model().file.url, '/selected.png')
  assert.equal(h.model().caption, 'Selected image')
  assert.equal(h.instance.read().caption, 'Selected image')
})

test('Image keeps the later source action started during cancellation of its predecessor', async t => {
  const calls = []
  const host = mount({ actions: [
    { label: 'First source', handler({ signal }) {
      signal.addEventListener('abort', () => host.action('Latest source').fire('click'), { once: true })
      return new Promise(resolve => calls.push({ action: 'first', resolve, signal }))
    } },
    { label: 'Intermediate source', handler({ signal }) {
      return new Promise(resolve => calls.push({ action: 'intermediate', resolve, signal }))
    } },
    { label: 'Latest source', handler({ signal }) {
      return new Promise(resolve => calls.push({ action: 'latest', resolve, signal }))
    } },
  ] })
  t.after(() => host.destroy())
  host.action('First source').fire('click')
  host.action('Intermediate source').fire('click')

  assert.deepEqual(calls.map(call => call.action), ['first', 'latest'])
  assert.equal(calls[0].signal.aborted, true)
  assert.equal(calls[1].signal.aborted, false)
  calls[1].resolve({ url: 'https://example.test/latest.png' })
  await Promise.resolve()
  calls[0].resolve({ url: 'https://example.test/stale.png' })
  await Promise.resolve()
  assert.equal(host.model().file.url, 'https://example.test/latest.png')
  assert.equal(host.updates.length, 1)
})

test('Image keeps a replacement URL after an older source resolves and allows a fresh selection', async () => {
  const requests = []
  const h = mount({ actions: [{ label: 'Library', handler({ signal }) {
    return new Promise(resolve => requests.push({ signal, resolve }))
  } }] })
  try {
    h.action('Library').fire('click')
    const replacement = { ...h.model(), file: { url: '/host.png' } }
    h.external(replacement)
    requests[0].resolve({ url: '/obsolete.png' })
    await Promise.resolve()
    assert.deepEqual(h.model(), replacement)
    assert.equal(requests[0].signal.aborted, true)

    h.action('Library').fire('click')
    h.external({ ...replacement, expanded: true })
    requests[1].resolve({ url: '/fresh.png' })
    await Promise.resolve()
    assert.deepEqual(h.model(), { ...replacement, expanded: true, file: { url: '/fresh.png' } })
  } finally { h.destroy() }
})
