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
    this.attributes = new Map()
    this.classList = {
      add: (...names) => { this.className = [...new Set([...this.className.split(' ').filter(Boolean), ...names])].join(' ') },
    }
  }
  get isConnected() {
    return this === this.ownerDocument.body || Boolean(this.parentNode?.isConnected)
  }
  get lastElementChild() { return this.children.at(-1) ?? null }
  setAttribute(name, value) { this.attributes.set(name, String(value)) }
  getAttribute(name) { return this.attributes.get(name) ?? null }
  getClientRects() { return this.isConnected && !this.hidden ? [{}] : [] }
  focus() { this.ownerDocument.activeElement = this }
  checkValidity() {
    if (this.disabled || this.type !== 'number' || this.value === '') return true
    const value = Number(this.value)
    return Number.isFinite(value)
      && (this.min === undefined || value >= Number(this.min))
      && (this.max === undefined || value <= Number(this.max))
  }
  querySelectorAll(selector) {
    // Model the simple selectors used by the settings form.
    const attribute = selector.startsWith('[') ? selector.slice(1, -1).split('=') : null
    const matches = attribute
      ? node => (node.getAttribute(attribute[0]) ?? node[attribute[0]]) === attribute[1].slice(1, -1)
      : selector.startsWith('.')
        ? node => node.className.split(' ').includes(selector.slice(1))
        : node => node.tagName.toLowerCase() === selector
    const result = []
    const walk = node => {
      for (const child of node.children) {
        if (matches(child)) result.push(child)
        walk(child)
      }
    }
    walk(this)
    return result
  }
  querySelector(selector) { return this.querySelectorAll(selector)[0] ?? null }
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
  insertBefore(child, reference) {
    child.remove()
    const index = this.children.indexOf(reference)
    assert.notEqual(index, -1, 'reference must be a child')
    child.parentNode = this
    this.children.splice(index, 0, child)
    return child
  }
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
    const event = {
      type, target: this, defaultPrevented: false,
      preventDefault() { this.defaultPrevented = true },
      stopPropagation() {},
    }
    for (const callback of [...(this.listeners.get(type) ?? [])]) callback(event)
    return event
  }
}
function fixture(t, { initialSlideId, thirdSlide = false, initialOptions = {} } = {}) {
  const document = {
    createElement(tag) { return new FakeElement(tag, document) },
    createElementNS(_namespace, tag) { return new FakeElement(tag, document) },
  }
  document.body = document.createElement('body')
  document.activeElement = document.body
  const lifetime = new AbortController()
  t.after(() => lifetime.abort())
  const writes = [], selections = []
  let data = {
    slides: [
      { id: 'first', type: 'image', src: '/first.png', caption: 'Alpha', alt: 'First image' },
      { id: 'second', type: 'image', src: '/second.png', caption: 'Bravo', alt: 'Second image' },
      ...(thirdSlide ? [{ id: 'third', type: 'image', src: '/third.png', caption: 'Charlie', alt: 'Third image' }] : []),
    ],
    options: { autoplay: false, autoplayDelay: 3000, navigation: true, pagination: true, loop: false, thumbnails: false, ...initialOptions },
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
  document.body.append(settings)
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
    replaceData(next) { data = structuredClone(next) },
    openAdvanced() {
      const section = settings.querySelector('.oe-carousel-block__advanced')
      assert.ok(section)
      section.open = true
      section.dispatch('toggle')
      const form = section.querySelector('form')
      assert.ok(form, 'an open advanced section must mount its form')
      return { section, form }
    } }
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

function named(root, name) {
  const control = root.querySelector('[name="' + name + '"]')
  assert.ok(control, 'missing control: ' + name)
  return control
}

function breakpointRows(form) {
  return form.querySelectorAll('.oe-carousel-block__breakpoint')
}

function submit(form) {
  assert.equal(form.dispatch('submit').defaultPrevented, true, 'Apply must consume native form submission')
}

test('removing the same retired breakpoint twice cannot remove a different draft row', t => {
  const panel = fixture(t, { initialOptions: { breakpoints: { 480: { gap: 8 }, 960: { gap: 16 } } } })
  const before = structuredClone(panel.data())
  const { form } = panel.openAdvanced()
  const [first, second] = breakpointRows(form)
  assert.equal(named(first, 'breakpointWidth').value, '480')
  assert.equal(named(second, 'breakpointWidth').value, '960')
  const retired = named(first, 'removeBreakpoint')
  retired.dispatch('click')
  assert.deepEqual(breakpointRows(form).map(row => named(row, 'breakpointWidth').value), ['960'])
  retired.dispatch('click')
  assert.deepEqual(breakpointRows(form).map(row => named(row, 'breakpointWidth').value), ['960'])
  named(second, 'gap').value = '21'
  assert.deepEqual(panel.data(), before, 'draft changes must not persist before Apply')
  assert.deepEqual(panel.writes, [])
  submit(form)
  const expected = structuredClone(before)
  expected.options.breakpoints = { 960: { gap: 21 } }
  assert.deepEqual(panel.data(), expected, 'a stale row removal discarded an unrelated breakpoint')
  assert.deepEqual(panel.writes, [before])
  assert.equal(form.isConnected, false)
})

test('advanced edits merge into the live model and retain concurrently added breakpoints and unchanged fields', t => {
  const panel = fixture(t, { initialSlideId: 'second', initialOptions: {
    gap: 3, breakpoints: { 480: { gap: 8, slidesPerView: 2 } },
  } })
  const { form } = panel.openAdvanced()
  const [row] = breakpointRows(form)
  named(row, 'gap').value = '12'
  named(form, 'meta').value = '{"chapter":2}'
  const current = structuredClone(panel.data())
  current.options.gap = 19
  current.options.breakpoints[480].slidesPerView = 3
  current.options.breakpoints[1200] = { gap: 24 }
  current.slides[0].alt = 'New external metadata'
  panel.replaceData(current)
  assert.deepEqual(panel.writes, [])
  submit(form)
  const expected = structuredClone(current)
  expected.options.breakpoints[480].gap = 12
  expected.slides[1].meta = { chapter: 2 }
  assert.deepEqual(panel.data(), expected)
  assert.deepEqual(panel.writes, [current])
  assert.equal(panel.selector().value, 'second')
})

test('renaming a breakpoint cannot overwrite one created concurrently; a corrected draft can still commit', t => {
  const panel = fixture(t, { initialOptions: { breakpoints: { 480: { gap: 8 } } } })
  const { form } = panel.openAdvanced()
  const [row] = breakpointRows(form)
  named(row, 'breakpointWidth').value = '960'
  named(form, 'gap').value = '17'
  const current = structuredClone(panel.data())
  current.options.breakpoints[960] = { slidesPerView: 3 }
  panel.replaceData(current)
  submit(form)
  assert.deepEqual(panel.data(), current, 'invalid draft must not partially apply other settings')
  assert.deepEqual(panel.writes, [current])
  const feedback = form.querySelector('[role="alert"]')
  assert.ok(feedback && !feedback.hidden && feedback.textContent.trim())
  assert.equal(form.isConnected, true, 'a rejected draft must stay editable')
  named(row, 'breakpointWidth').value = '720'
  submit(form)
  const expected = structuredClone(current)
  delete expected.options.breakpoints[480]
  expected.options.breakpoints[720] = { gap: 8 }
  expected.options.gap = 17
  assert.deepEqual(panel.data(), expected)
  assert.deepEqual(panel.writes, [current, current])
  assert.equal(form.isConnected, false)
})

test('closing an advanced draft retires its submission and reopening reads current model data', t => {
  const panel = fixture(t, { initialOptions: { gap: 4 } })
  const { section, form } = panel.openAdvanced()
  named(form, 'gap').value = '30'
  section.open = false
  section.dispatch('toggle')
  assert.equal(form.isConnected, false)
  const current = structuredClone(panel.data())
  current.options.gap = 9
  panel.replaceData(current)
  form.dispatch('submit')
  assert.deepEqual(panel.writes, [])
  assert.deepEqual(panel.data(), current)
  const reopened = panel.openAdvanced().form
  assert.notEqual(reopened, form)
  assert.equal(named(reopened, 'gap').value, '9')
  named(reopened, 'gap').value = '18'
  submit(reopened)
  const expected = structuredClone(current)
  expected.options.gap = 18
  assert.deepEqual(panel.data(), expected)
  assert.deepEqual(panel.writes, [current])
})
