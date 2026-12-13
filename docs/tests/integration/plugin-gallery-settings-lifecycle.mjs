import test from 'node:test'
import assert from 'node:assert/strict'
import { createGalleryPlugin } from '@shelamkoff/rector-plugin-gallery'
import { InstanceScope } from '../../../core/InstanceScope.js'

// Fake owner document with native-style signal-scoped DOM listeners. Only
// public plugin instance/capability behavior is asserted.
class Node {
  constructor(tagName, ownerDocument) {
    this.tagName = tagName.toUpperCase()
    this.ownerDocument = ownerDocument
    this.parentNode = null
    this.children = []
    this.className = ''
    this.dataset = {}
    this.attributes = new Map()
    this.style = {}
    this.value = ''
    this.checked = false
    this._text = ''
    this._html = ''
    this.isConnected = true
    this.hidden = false
    this.inert = false
    this.listeners = new Map()
    const self = this
    this.classList = {
      contains(name) { return self.className.split(/\s+/).includes(name) },
      add(...values) {
        const classes = new Set(self.className.split(/\s+/).filter(Boolean))
        for (const value of values) classes.add(value)
        self.className = [...classes].join(' ')
      },
      remove(...values) {
        const classes = new Set(self.className.split(/\s+/).filter(Boolean))
        for (const value of values) classes.delete(value)
        self.className = [...classes].join(' ')
      },
      toggle(name, force) {
        const active = force ?? !this.contains(name)
        if (active) this.add(name)
        else this.remove(name)
        return active
      },
    }
  }
  get textContent() { return this._text + this.children.map(child => child.textContent).join('') }
  set textContent(text) {
    this.replaceChildren()
    this._text = String(text)
    this._html = String(text)
  }
  get innerHTML() { return this._html || this.children.map(child => child.innerHTML).join('') }
  set innerHTML(html) {
    this.replaceChildren()
    this._html = String(html)
    this._text = String(html)
  }
  append(...children) { for (const child of children) this.appendChild(child) }
  appendChild(child) {
    if (typeof child === 'string') child = this.ownerDocument.createTextNode(child)
    child.remove()
    child.parentNode = this
    child.setConnected(this.isConnected)
    this.children.push(child)
    return child
  }
  insertBefore(child, reference) {
    if (!reference) return this.appendChild(child)
    child.remove()
    child.parentNode = this
    child.setConnected(this.isConnected)
    this.children.splice(this.children.indexOf(reference), 0, child)
    return child
  }
  setConnected(value) {
    this.isConnected = value
    for (const child of this.children) child.setConnected(value)
  }
  replaceChildren(...children) {
    for (const child of this.children) {
      child.parentNode = null
      child.setConnected(false)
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
    this.setConnected(false)
  }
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
    const event = { type, target: this, defaultPrevented: false,
      preventDefault() { this.defaultPrevented = true }, stopPropagation() {}, ...details }
    for (const listener of [...(this.listeners.get(type) ?? [])]) listener(event)
    return event
  }
  blur() { if (this.ownerDocument.activeElement === this) this.ownerDocument.activeElement = null }
  insertAdjacentHTML() { /* Trusted icons do not affect panel lifecycle. */ }
  setAttribute(name, value) { this.attributes.set(name, String(value)) }
  getAttribute(name) { return this.attributes.get(name) ?? null }
  removeAttribute(name) { this.attributes.delete(name) }
  get firstElementChild() { return this.children[0] ?? null }
  querySelectorAll(selector) {
    const selectors = selector.split(',').map(item => item.trim())
    const found = []
    const visit = parent => {
      for (const child of parent.children) {
        if (selectors.some(item => item.startsWith('.')
          ? child.className.split(/\s+/).includes(item.slice(1))
          : child.tagName === item.toUpperCase())) found.push(child)
        visit(child)
      }
    }
    visit(this)
    return found
  }
  querySelector(selector) { return this.querySelectorAll(selector)[0] ?? null }
  contains(target) {
    for (let node = target; node; node = node.parentNode) if (node === this) return true
    return false
  }
  focus() { this.ownerDocument.activeElement = this }
  getBoundingClientRect() { return { left: 100, right: 140, top: 100, bottom: 120, width: 40, height: 20 } }
  getClientRects() { return this.isConnected ? [this.getBoundingClientRect()] : [] }
  closest() { return null }
}
function setup(config = {}) {
  const doc = Object.assign(new EventTarget(), {
    defaultView: { AbortController, innerWidth: 1024, innerHeight: 768,
      addEventListener() {}, removeEventListener() {}, requestAnimationFrame: () => 1, cancelAnimationFrame() {},
      getComputedStyle: () => ({ maxHeight: '384px', getPropertyValue: () => '' }),
    },
    documentElement: { clientWidth: 1024 },
    activeElement: null,
    createElement(tag) { return new Node(tag, doc) },
    createTextNode(value) {
      const node = new Node('#text', doc)
      node.textContent = value
      return node
    },
  })
  const definition = createGalleryPlugin({ injectStyles: false, ...config })
  let canonical = {
    ...definition.schema.createDefault(),
    images: [
      { id: 'first', url: 'https://example.test/first.png', caption: '' },
      { id: 'second', url: 'https://example.test/second.png', caption: '' },
    ],
    layout: '1',
    styles: { gap: '8px' },
    options: { ...definition.schema.createDefault().options, captions: true },
  }
  const owner = new AbortController()
  const changes = []
  let instance
  const context = {
    ownerDocument: doc,
    signal: owner.signal,
    isReadOnly: () => false,
    createId: kind => kind + '-1',
    getData: () => canonical,
    updateData(producer) {
      canonical = producer(structuredClone(canonical))
      changes.push(structuredClone(canonical))
      instance?.update(canonical)
    },
  }
  const scope = new InstanceScope({ generation: 1 })
  scope.configure({ signal: owner.signal })
  const authority = scope.createAuthority({
    prepareValue: read => read(),
    readData: context.getData,
    updateData: context.updateData,
    createId: context.createId,
  })
  context.beginTask = authority.beginTask
  const runtime = definition.setup({ t: (_key, fallback) => fallback })
  instance = runtime.create(canonical, context)
  const form = () => instance.element.querySelector('.oe-gallery__style-form')
  const gapInput = root => root?.querySelectorAll('label').find(row =>
    row.children.some(child => child.tagName === 'SPAN' && child.textContent === 'Gap'))
    ?.children.find(child => child.tagName === 'INPUT')
  return {
    definition, doc, owner, instance, form, gapInput,
    button: () => instance.element.querySelector('.oe-gallery__settings-trigger'),
    content: () => instance.element.querySelector('.oe-settings-drawer__content'),
    dismiss: () => instance.element.querySelector('.oe-settings-drawer__close').fire('click'),
    model: () => canonical, changes,
    external(next) { canonical = structuredClone(next); instance.update(canonical) },
    destroy() { instance.destroy(); owner.abort(); runtime.destroy() },
  }
}

test('Gallery stops reading library entries when a URL closes the editor', async () => {
  const reads = []
  const h = setup({ actions: [{ label: 'Library', async handler() {
    return [
      { url: '/first.png', get alt() { reads.push('first alt'); return 'First' } },
      { get url() { reads.push('url'); h.destroy(); return '/second.png' },
        get alt() { reads.push('alt'); return 'First' } },
      { get url() { reads.push('next'); return '/next.png' } },
    ]
  } }] })
  const click = label => h.instance.element.querySelectorAll('button')
    .find(button => button.textContent === label).fire('click')
  click('Add')
  click('Library')
  await Promise.resolve()
  assert.deepEqual(reads, ['first alt', 'url'])
  assert.deepEqual(h.changes, [])
})

async function waitForGap(h, root = h.form) {
  const deadline = Date.now() + 1500
  for (;;) {
    const gap = h.gapInput(root())
    if (gap) return gap
    assert.ok(Date.now() < deadline, 'Gallery settings did not load')
    await new Promise(resolve => setTimeout(resolve, 5))
  }
}

test('lazy Gallery drawer shows a loading shell and discard pending work on close', async () => {
  const h = setup()
  try {
    assert.ok(!h.form(), 'Gallery mounted settings during image projection')
    const button = h.button()
    button.fire('click')
    const retired = h.content().firstElementChild
    assert.equal(button.getAttribute('aria-expanded'), 'true')
    assert.equal(retired.getAttribute('aria-busy'), 'true')
    assert.equal(h.gapInput(retired), undefined)
    h.dismiss()
    assert.equal(button.getAttribute('aria-expanded'), 'false')
    assert.equal(retired.isConnected, false)
    h.external({ ...h.model(), styles: { gap: '12px' } })
    button.fire('click')
    assert.notEqual(h.content().firstElementChild, retired)
    assert.equal((await waitForGap(h)).value, '12px')
    assert.equal(h.gapInput(retired), undefined)
    assert.equal(h.changes.length, 0)
  } finally { h.destroy() }
})

test('Gallery keeps settings open while Escape cancels text composition', async () => {
  const h = setup()
  try {
    const trigger = h.button()
    trigger.fire('click')
    const gap = await waitForGap(h)
    const dialog = h.instance.element.querySelector('.oe-settings-drawer__dialog')
    gap.focus()
    for (const composition of [{ isComposing: true }, { keyCode: 229 }]) {
      const event = dialog.fire('keydown', { key: 'Escape', target: gap, ...composition })
      assert.equal(event.defaultPrevented, false)
      assert.equal(trigger.getAttribute('aria-expanded'), 'true')
      assert.ok(h.doc.activeElement === gap)
    }
    dialog.fire('keydown', { key: 'Escape', target: gap })
    assert.equal(trigger.getAttribute('aria-expanded'), 'false')
  } finally { h.destroy() }
})

test('empty Gallery has its own lazy settings trigger', async () => {
  const h = setup()
  try {
    h.external({ ...h.model(), images: [] })
    assert.ok(h.button(), 'Empty Gallery has no plugin settings trigger')
    assert.ok(!h.form())
    h.button().fire('click')
    const current = h.content().firstElementChild
    assert.equal(current.getAttribute('aria-busy'), 'true')
    assert.equal((await waitForGap(h)).value, '8px')
    assert.equal(current.getAttribute('aria-busy'), null)
    assert.equal(h.changes.length, 0)
  } finally { h.destroy() }
})

test('retired Gallery style input is inert after a full block projection', async () => {
  const h = setup()
  try {
    h.button().fire('click')
    const oldGap = await waitForGap(h)
    h.external({
      ...h.model(),
      images: h.model().images.map(image => image.id === 'second'
        ? { ...image, url: 'https://example.test/changed.png' } : image),
      styles: { gap: '12px' },
    })
    h.button().fire('click')
    const currentGap = await waitForGap(h)
    assert.notEqual(currentGap, oldGap)
    assert.equal(currentGap.value, '12px')
    oldGap.value = '999px'
    oldGap.fire('change')
    assert.equal(h.model().styles.gap, '12px',
      'retired Gallery style input overwrote the current canonical gap')
    assert.equal(h.changes.length, 0)
    currentGap.value = '16px'
    currentGap.fire('change')
    assert.equal(h.model().styles.gap, '16px',
      'live Gallery settings stopped working after projection')
  } finally { h.destroy() }
})

test('Gallery drawer revokes the input it replaced during its own refresh', async () => {
  const h = setup()
  try {
    h.button().fire('click')
    const oldGap = await waitForGap(h)
    assert.equal(oldGap.value, '8px')
    oldGap.value = '12px'
    oldGap.fire('change')
    assert.equal(h.model().styles.gap, '12px')
    assert.equal(h.changes.length, 1)
    assert.equal(h.button().getAttribute('aria-expanded'), 'true')
    const updatedGap = await waitForGap(h)
    assert.notEqual(updatedGap, oldGap)
    assert.equal(updatedGap.value, '12px')

    oldGap.value = '999px'
    oldGap.fire('change')
    assert.equal(h.model().styles.gap, '12px',
      'retired Gallery setting remained authoritative')
    assert.equal(h.changes.length, 1)
    updatedGap.value = '20px'
    updatedGap.fire('change')
    assert.equal(h.model().styles.gap, '20px')
    assert.equal(h.changes.length, 2)
  } finally { h.destroy() }
})

test('Gallery settings listeners are revoked with the block owner', async () => {
  const h = setup()
  h.button().fire('click')
  const oldGap = await waitForGap(h)
  const originalGap = h.model().styles.gap
  h.destroy()
  oldGap.value = '1000px'
  oldGap.fire('change')
  assert.equal(h.model().styles.gap, originalGap)
  assert.equal(h.changes.length, 0)
})

test('Gallery keeps the caption focused while the IME handles Enter and Backspace', () => {
  const h = setup()
  try {
    const caption = h.instance.element.querySelector('.oe-gallery__slot-caption')
    caption.focus()
    for (const key of ['Enter', 'Backspace']) {
      assert.equal(caption.fire('keydown', { key, isComposing: true }).defaultPrevented, false)
      assert.equal(caption.fire('keydown', { key, keyCode: 229 }).defaultPrevented, false)
      assert.ok(h.doc.activeElement === caption)
    }
    assert.equal(caption.fire('keydown', { key: 'Enter' }).defaultPrevented, true)
    assert.ok(h.doc.activeElement === h.instance.element)
  } finally { h.destroy() }
})

test('Gallery retains declared caption hosts when history changes their canonical text', () => {
  const h = setup()
  try {
    const caption = () => h.instance.element.querySelector('.oe-gallery__slot-caption')
    const retained = caption()
    const fields = h.instance.editableFields()
    assert.ok(retained, 'Gallery fixture has no mounted caption')
    retained.innerHTML = 'Native authored text'
    const beforeUndo = {
      ...h.model(),
      images: h.model().images.map(image => image.id === 'first'
        ? { ...image, caption: 'Native authored text' } : image),
    }
    const restored = structuredClone(h.model())
    h.instance.update(restored, beforeUndo)
    assert.equal(caption(), retained,
      'Canonical caption projection must retain the declared author host')
    assert.deepEqual(h.instance.editableFields().map(field => field.element), fields.map(field => field.element),
      'A caption history change detached an unaffected sibling field')
    // The real structural native/public fixture verifies the restored text,
    // widgets and history after core completes these mounted rich fields.
  } finally { h.destroy() }
})

test('Gallery retains the native editing host for a style change after native input', () => {
  const h = setup()
  try {
    const original = h.instance.element.querySelector('.oe-gallery__slot-caption')
    assert.ok(original)
    original.innerHTML = 'Native authored text'
    const committed = {
      ...h.model(),
      images: h.model().images.map(image => image.id === 'first'
        ? { ...image, caption: 'Native authored text' } : image),
    }
    const withStyle = { ...committed, styles: { ...committed.styles, gap: '12px' } }
    h.instance.update(withStyle, committed)
    assert.equal(h.instance.element.querySelector('.oe-gallery__slot-caption'), original,
      'style-only canonical change detached retained native caption')
    assert.equal(original.innerHTML, 'Native authored text')
  } finally { h.destroy() }
})
