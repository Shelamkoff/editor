import assert from 'node:assert/strict'
import test from 'node:test'
import { createPersonRenderer } from './index.js'

class FakeElement {
  constructor(tagName = 'div', ownerDocument = globalThis.document) {
    this.tagName = tagName.toUpperCase()
    this.ownerDocument = ownerDocument
    this.className = ''
    this.children = []
    this.attributes = new Map()
    this.offsetWidth = 1000
  }
  appendChild(child) { this.children.push(child); child.parentNode = this; return child }
  append(...children) { children.forEach(child => this.appendChild(child)) }
  setAttribute(name, value) { this.attributes.set(name, String(value)) }
  getAttribute(name) { return this.attributes.get(name) ?? null }
  removeAttribute(name) { this.attributes.delete(name) }
  descendants(tagName) {
    return this.children.flatMap(child => child.tagName === tagName ? [child] : child.descendants(tagName))
  }
}

class FakeResizeObserver {
  static latest = null
  constructor(callback) {
    this.callback = callback
    this.disconnected = false
    FakeResizeObserver.latest = this
  }
  observe() {}
  disconnect() { this.disconnected = true }
  fire() { this.callback() }
}

test('person renderer ignores a queued resize callback after destroy', () => {
  const previousDocument = globalThis.document
  const frames = new Map()
  globalThis.document = {
    createElement: tag => new FakeElement(tag),
    defaultView: {
      ResizeObserver: FakeResizeObserver,
      requestAnimationFrame(callback) { frames.set(1, callback); return 1 },
      cancelAnimationFrame(id) { frames.delete(id) },
    },
  }
  try {
    const renderer = createPersonRenderer('test', {})
    const wrapper = renderer.render({ data: { persons: [{ name: 'A' }, { name: 'B' }] } }, value => {
      const span = new FakeElement('span')
      span.textContent = value
      return span
    })
    const carouselContainer = wrapper.children[0]
    const list = carouselContainer.children[0]
    const cards = [...list.children]
    assert.equal(cards.length, 2, 'Detached output must already contain both profiles')
    const observer = FakeResizeObserver.latest
    assert.ok(observer)
    observer.fire()
    const queuedFrame = frames.get(1)
    assert.ok(queuedFrame, 'Resize should schedule layout outside the observer callback')
    renderer.destroy(wrapper)
    assert.equal(observer.disconnected, true)
    assert.equal(frames.size, 0, 'Destroy must cancel the pending layout frame')
    Object.defineProperty(carouselContainer, 'offsetWidth', {
      get() { throw new Error('Retired observer read geometry after renderer destruction') },
    })
    observer.fire()
    queuedFrame()
    assert.deepEqual(carouselContainer.children, [list])
    assert.deepEqual(list.children, cards, 'Queued work changed the already rendered profiles')
  } finally {
    globalThis.document = previousDocument
    FakeResizeObserver.latest = null
  }
})

test('person renderer preserves the destinations of saved contact and website links', () => {
  const ownerDocument = { createElement: tag => new FakeElement(tag, ownerDocument) }
  const renderer = createPersonRenderer('test', {})
  const initial = renderer.schema.createDefault()
  const person = {
    ...initial.persons[0],
    links: [
      { id: 'mail', type: 'website', url: 'mailto:author@example.test' },
      { id: 'phone', type: 'website', url: 'tel:+1555010101' },
      { id: 'web', type: 'website', url: 'https://example.test/author' },
      { id: 'empty', type: 'website', url: '' },
    ],
  }
  const saved = renderer.schema.encode({ persons: [person] })
  const block = { id: 'profile', type: 'person', ...renderer.schema.decode(saved) }
  const output = renderer.render(block, () => { throw new Error('Empty fields have no inline text') }, { ownerDocument })

  try {
    const anchors = output.descendants('A')
    assert.deepEqual(anchors.map(target => target.getAttribute('href')), person.links.slice(0, 3).map(link => link.url))
    assert.deepEqual(anchors.map(target => target.target), [undefined, undefined, '_blank'])
    assert.equal(anchors[2].rel, 'noopener noreferrer')
  } finally { renderer.destroy(output) }
})
