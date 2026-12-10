import test from 'node:test'
import assert from 'node:assert/strict'
import { renderCarouselSettings } from './settings.js'

// Exercise the model-first form after the browser settings shell loads it.
// Signal-aware DOM controls faithfully model browser addEventListener lifetimes.
class FakeElement {
  constructor(tag, ownerDocument) {
    this.tagName = tag.toUpperCase()
    this.ownerDocument = ownerDocument
    this.parentNode = null
    this.children = []
    this.className = ''
    this.dataset = {}
    this._value = ''
    this.selected = false
    this.textContent = ''
    this.listeners = new Map()
  }
  get value() {
    return this.tagName === 'SELECT'
      ? this.children.find(item => item.selected)?.value ?? ''
      : this._value
  }
  set value(next) {
    if (this.tagName === 'SELECT') {
      for (const child of this.children) child.selected = child.value === next
    } else this._value = String(next)
  }
  append(...children) {
    for (const child of children) {
      child.remove()
      child.parentNode = this
      this.children.push(child)
    }
  }
  appendChild(child) { this.append(child); return child }
  replaceChildren(...children) {
    for (const child of this.children) child.parentNode = null
    this.children = []
    this.append(...children)
  }
  remove() {
    if (!this.parentNode) return
    const siblings = this.parentNode.children
    const index = siblings.indexOf(this)
    if (index >= 0) siblings.splice(index, 1)
    this.parentNode = null
  }
  addEventListener(type, listener, options = {}) {
    if (options.signal?.aborted) return
    const callbacks = this.listeners.get(type) ?? []
    callbacks.push(listener)
    this.listeners.set(type, callbacks)
    options.signal?.addEventListener('abort', () => {
      const current = this.listeners.get(type) ?? []
      const index = current.indexOf(listener)
      if (index >= 0) current.splice(index, 1)
    }, { once: true })
  }
  dispatch(type) {
    for (const callback of [...(this.listeners.get(type) ?? [])]) {
      callback({ type, target: this, preventDefault() {}, stopPropagation() {} })
    }
  }
}
function fixture(t, { initialSlideId, thirdSlide = false } = {}) {
  const document = {
    createElement(tag) { return new FakeElement(tag, document) },
  }
  const lifetime = new AbortController()
  t.after(() => lifetime.abort())
  const writes = [], selections = []
  let data = {
    slides: [
      { id: 'first', type: 'image', src: '/first.png', caption: 'Alpha', alt: 'First image' },
      { id: 'second', type: 'image', src: '/second.png', caption: 'Bravo', alt: 'Second image' },
      ...(thirdSlide ? [{ id: 'third', type: 'image', src: '/third.png', caption: 'Charlie', alt: 'Third image' }] : []),
    ],
    options: { autoplay: false, autoplayDelay: 3000, navigation: true, pagination: true, loop: false, thumbnails: false },
  }
  const settings = renderCarouselSettings({
    ownerDocument: document,
    t: ({ fallback }) => fallback,
    getData: () => data,
    updateData(producer) {
      writes.push(structuredClone(data))
      data = producer(structuredClone(data))
    },
  }, { initialSlideId, signal: lifetime.signal, onSlideSelected: id => selections.push(id) })
  const descend = root => {
    const nodes = []
    const walk = parent => {
      for (const item of parent.children) { nodes.push(item); walk(item) }
    }
    walk(root)
    return nodes
  }
  const selector = () => descend(settings).find(item => item.tagName === 'SELECT'
    && item.className.split(' ').includes('oe-carousel-block__slide-select'))
  const position = () => descend(settings).find(item => item.name === 'slidePosition')
  const inputByLabel = name => {
    const label = descend(settings).find(item =>
      item.tagName === 'LABEL' && item.children.some(child => child.tagName === 'SPAN'
        && child.textContent === name))
    return label?.children.find(child => child.tagName === 'INPUT')
  }
  return { data: () => data, settings, selector, position, inputByLabel,
    altInput: () => inputByLabel('Alternative text'), lifetime, writes, selections,
    replaceData(next) { data = structuredClone(next) } }
}

function change(control, value) {
  assert.ok(control, 'the requested control must exist')
  control.value = value
  control.dispatch('change')
}

test('Carousel retired slide metadata input cannot mutate either slide or start a transaction', t => {
  const panel = fixture(t)
  const original = structuredClone(panel.data())
  const stale = panel.altInput()
  const retiredSelector = panel.selector()
  assert.equal(stale.value, 'First image')
  change(retiredSelector, 'second')
  assert.deepEqual(panel.selections, ['second'])
  assert.deepEqual(panel.writes, [], 'selecting a slide is not a document edit')
  assert.equal(panel.altInput().value, 'Second image')
  assert.notEqual(panel.altInput(), stale)
  change(stale, 'Unwanted stale value')
  change(retiredSelector, 'first')
  assert.deepEqual(panel.data(), original)
  assert.deepEqual(panel.writes, [], 'a retired metadata control entered the model')
  assert.deepEqual(panel.selections, ['second'], 'a retired selector changed the active slide')
  assert.equal(panel.selector().value, 'second')
  assert.equal(panel.altInput().value, 'Second image')
})

test('Carousel active metadata input works after a slide switch and old inputs retire on commit', t => {
  const panel = fixture(t)
  const original = structuredClone(panel.data())
  change(panel.selector(), 'second')
  const active = panel.altInput()
  change(active, 'Revised second')
  const expected = structuredClone(original)
  expected.slides[1].alt = 'Revised second'
  assert.deepEqual(panel.data(), expected)
  assert.deepEqual(panel.writes, [original])
  assert.equal(panel.altInput().value, 'Revised second')
  assert.notEqual(panel.altInput(), active)
  change(active, 'Late retired edit')
  assert.deepEqual(panel.data(), expected)
  assert.deepEqual(panel.writes, [original], 'a retired input entered a second transaction')
})

test('Carousel moves the selected slide by stable identity against current model order', t => {
  const panel = fixture(t, { initialSlideId: 'second', thirdSlide: true })
  assert.equal(panel.selector().value, 'second')
  assert.equal(panel.altInput().value, 'Second image')
  const stalePosition = panel.position()
  assert.equal(stalePosition.value, '2')
  const original = structuredClone(panel.data())
  const current = { ...original, slides: [original.slides[1], original.slides[0], original.slides[2]] }
  // An external model update can change order before the form's next edit.
  panel.replaceData(current)
  change(stalePosition, '3')
  const expected = { ...original, slides: [original.slides[0], original.slides[2], original.slides[1]] }
  assert.deepEqual(panel.data(), expected)
  assert.deepEqual(panel.writes, [current])
  assert.equal(panel.selector().value, 'second')
  assert.equal(panel.position().value, '3')
  assert.equal(panel.altInput().value, 'Second image')
  assert.notEqual(panel.position(), stalePosition)
  change(stalePosition, '1')
  assert.deepEqual(panel.data(), expected)
  assert.deepEqual(panel.writes, [current])
  change(panel.altInput(), 'New second')
  const edited = structuredClone(expected)
  edited.slides[2].alt = 'New second'
  assert.deepEqual(panel.data(), edited)
  assert.deepEqual(panel.writes, [current, expected])
  assert.deepEqual(panel.selections, [], 'moving a selected slide must not select a different slide')
})

test('Carousel panel abort retires selectors and all basic edits without affecting an independent panel', t => {
  const retired = fixture(t), live = fixture(t)
  change(retired.selector(), 'second')
  const original = structuredClone(retired.data())
  const select = retired.selector(), alt = retired.altInput(), position = retired.position()
  const loop = retired.inputByLabel('Loop')
  assert.equal(select.value, 'second')
  assert.equal(loop.checked, false)
  retired.lifetime.abort()
  change(select, 'first')
  change(alt, 'Late metadata')
  change(position, '1')
  loop.checked = true
  loop.dispatch('change')
  assert.deepEqual(retired.data(), original)
  assert.deepEqual(retired.writes, [])
  assert.deepEqual(retired.selections, ['second'])
  const liveOriginal = structuredClone(live.data())
  change(live.altInput(), 'Live metadata')
  const expected = structuredClone(liveOriginal)
  expected.slides[0].alt = 'Live metadata'
  assert.deepEqual(live.data(), expected)
  assert.deepEqual(live.writes, [liveOriginal])
})

test('Carousel autoplay delay rejects invalid input and displays the persisted canonical value', t => {
  const panel = fixture(t)
  const original = structuredClone(panel.data())
  const delay = panel.inputByLabel('Autoplay delay, ms')
  assert.equal(delay.value, '3000')
  for (const value of ['0', '-1', '']) {
    change(delay, value)
    assert.equal(delay.value, '3000')
    assert.deepEqual(panel.data(), original)
    assert.deepEqual(panel.writes, [])
  }
  change(delay, '1500.9')
  const expected = structuredClone(original)
  expected.options.autoplayDelay = 1500
  assert.deepEqual(panel.data(), expected)
  assert.deepEqual(panel.writes, [original])
  assert.equal(panel.inputByLabel('Autoplay delay, ms').value, '1500')
  change(delay, '6000')
  assert.deepEqual(panel.data(), expected)
  assert.deepEqual(panel.writes, [original])
})

test('Carousel aspect ratio editing preserves the current document on invalid values and clears an explicit ratio', t => {
  const panel = fixture(t)
  const original = structuredClone(panel.data())
  const ratio = panel.inputByLabel('Aspect ratio')
  change(ratio, ' 4 / 3 ')
  const expected = structuredClone(original)
  expected.options.aspectRatio = '4 / 3'
  assert.deepEqual(panel.data(), expected)
  assert.deepEqual(panel.writes, [original])
  const active = panel.inputByLabel('Aspect ratio')
  assert.equal(active.value, '4 / 3')
  change(active, '0 / 3')
  assert.equal(active.value, '4 / 3')
  assert.deepEqual(panel.data(), expected)
  assert.deepEqual(panel.writes, [original])
  change(active, '')
  assert.deepEqual(panel.data(), original)
  assert.deepEqual(panel.writes, [original, expected])
  assert.equal(panel.inputByLabel('Aspect ratio').value, '')
})
