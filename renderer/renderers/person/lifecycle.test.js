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
    return this.children.flatMap(child => [
      ...(child.tagName === tagName ? [child] : []), ...child.descendants(tagName),
    ])
  }
}

// Keep the real renderer and model the owning document's resize/frame ports.
// A saved callback can still be delivered after cancellation by the browser.
function layoutDocument() {
  const observers = [], frames = new Map()
  let serial = 40
  class ResizeObserver {
    constructor(callback) { this.callback = callback; this.targets = new Set(); observers.push(this) }
    observe(target) { this.targets.add(target) }
    disconnect() { this.targets.clear() }
    fire() { this.callback() }
  }
  const document = {
    createElement: tag => new FakeElement(tag, document),
    defaultView: {
      ResizeObserver,
      requestAnimationFrame(callback) { const id = ++serial; frames.set(id, callback); return id },
      cancelAnimationFrame(id) { frames.delete(id) },
    },
  }
  return { document, observers, frames,
    flushFrame(id) {
      const callback = frames.get(id)
      assert.equal(typeof callback, 'function')
      frames.delete(id)
      callback()
    },
  }
}

test('person renderer owns each resize target and retires only its own queued layout', () => {
  const f = layoutDocument()
  const renderer = createPersonRenderer('test', {})
  const parse = value => Object.assign(f.document.createElement('span'), { textContent: value })
  const render = (a, b) => renderer.render({ data: { persons: [{ name: a }, { name: b }] } }, parse, { ownerDocument: f.document })
  const first = render('A', 'B'), second = render('C', 'D')
  const [firstObserver, secondObserver] = f.observers
  const firstContainer = first.children[0], secondContainer = second.children[0]
  const firstList = firstContainer.children[0], secondList = secondContainer.children[0]
  const firstCards = [...firstList.children], secondCards = [...secondList.children]
  let measurements = 0
  Object.defineProperty(secondContainer, 'offsetWidth', { get() { measurements++; return 1000 } })
  try {
    assert.equal(f.observers.length, 2)
    assert.deepEqual([...firstObserver.targets], [firstContainer])
    assert.deepEqual([...secondObserver.targets], [secondContainer])
    assert.equal(firstCards.length, 2, 'Detached output must already contain both profiles')
    assert.equal(secondCards.length, 2)
    firstObserver.fire()
    const [firstFrame] = f.frames.keys()
    const queuedFrame = f.frames.get(firstFrame)
    assert.equal(typeof queuedFrame, 'function')
    firstObserver.fire()
    firstObserver.fire()
    assert.deepEqual([...f.frames.keys()], [firstFrame], 'Repeated resize notifications must coalesce into one pending layout')
    secondObserver.fire()
    const secondFrame = [...f.frames.keys()].find(id => id !== firstFrame)
    assert.ok(secondFrame !== undefined)
    assert.equal(measurements, 0, 'Geometry must not be read in the resize observer callback')

    renderer.destroy(first)
    renderer.destroy(first)
    assert.equal(firstObserver.targets.size, 0)
    assert.deepEqual([...secondObserver.targets], [secondContainer])
    assert.deepEqual([...f.frames.keys()], [secondFrame], 'Destroy must cancel only the retired output’s pending layout frame')
    Object.defineProperty(firstContainer, 'offsetWidth', {
      get() { throw new Error('Retired observer read geometry after renderer destruction') },
    })
    firstObserver.fire()
    queuedFrame()
    assert.deepEqual([...f.frames.keys()], [secondFrame])
    assert.deepEqual(firstContainer.children, [firstList])
    assert.deepEqual(firstList.children, firstCards, 'Queued work changed the already rendered profiles')
    f.flushFrame(secondFrame)
    assert.equal(measurements, 1, 'The surviving output must still measure its own container')
    assert.deepEqual(secondContainer.children, [secondList])
    assert.deepEqual(secondList.children, secondCards)
    secondObserver.fire()
    assert.equal(f.frames.size, 1, 'The surviving output must accept another resize')
    renderer.destroy(second)
    assert.equal(secondObserver.targets.size, 0)
    assert.equal(f.frames.size, 0)
  } finally { renderer.destroy(first); renderer.destroy(second) }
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


test('person renderer delivers the authored profile fields to the inline parser in the owning document', () => {
  const ownerDocument = { createElement: tag => new FakeElement(tag, ownerDocument) }
  const renderer = createPersonRenderer('profile', {})
  const person = {
    ...renderer.schema.createDefault().persons[0],
    name: 'Ada <b>Lovelace</b>', role: 'Author', bio: 'A distinct biography',
    avatar: 'https://example.test/ada.png', links: [],
  }
  const block = { id: 'profile', type: 'person', ...renderer.schema.decode(renderer.schema.encode({ persons: [person] })) }
  const calls = []
  const rendered = renderer.render(block, value => {
    calls.push(value)
    return Object.assign(ownerDocument.createElement('span'), { textContent: value === person.name ? 'Ada Lovelace' : value })
  }, { ownerDocument })
  try {
    assert.ok([person.name, person.role, person.bio].every(value => calls.includes(value)))
    for (const [field, expected] of [['name', 'Ada Lovelace'], ['role', 'Author'], ['bio', 'A distinct biography']]) {
      const host = rendered.descendants('DIV').find(node => node.className === 'profile-person__' + field)
      assert.ok(host, field + ' was not rendered')
      assert.equal(host.children.length, 1)
      assert.equal(host.children[0].ownerDocument, ownerDocument)
      assert.equal(host.children[0].textContent, expected)
    }
    const [avatar] = rendered.descendants('IMG')
    assert.equal(avatar.getAttribute('src'), person.avatar)
    assert.equal(avatar.alt, 'Ada Lovelace')
  } finally { renderer.destroy(rendered) }
})

for (const stage of ['before', 'after']) test(`failed Person observation (${stage} registration) retires only its provisional layout`, () => {
  const f = layoutDocument()
  const renderer = createPersonRenderer('test', {})
  const render = () => renderer.render({ data: { persons: [{ name: 'A' }, { name: 'B' }] } },
    value => Object.assign(f.document.createElement('span'), { textContent: value }), { ownerDocument: f.document })
  const live = render(), liveObserver = f.observers[0]
  liveObserver.fire()
  const [liveFrame] = f.frames.keys()
  const observerPrototype = f.document.defaultView.ResizeObserver.prototype
  const observe = observerPrototype.observe
  const failure = new Error('observe failed')
  let failedTarget, lateFrame
  observerPrototype.observe = function (target) {
    failedTarget = target
    if (stage === 'after') {
      observe.call(this, target)
      this.fire()
      lateFrame = [...f.frames.entries()].find(([id]) => id !== liveFrame)?.[1]
    }
    throw failure
  }
  let recovered
  try {
    assert.throws(render, error => error === failure)
    const retired = f.observers[1]
    assert.equal(retired.targets.size, 0)
    assert.deepEqual([...f.frames.keys()], [liveFrame])
    assert.deepEqual([...liveObserver.targets], [live.children[0]])
    Object.defineProperty(failedTarget, 'offsetWidth', {
      get() { throw new Error('Failed renderer must not measure layout') },
    })
    retired.fire()
    lateFrame?.()
    assert.deepEqual([...f.frames.keys()], [liveFrame])
    f.flushFrame(liveFrame)
    observerPrototype.observe = observe
    recovered = render()
    const active = f.observers[2]
    assert.deepEqual([...active.targets], [recovered.children[0]])
    active.fire()
    assert.equal(f.frames.size, 1)
  } finally {
    observerPrototype.observe = observe
    if (recovered) renderer.destroy(recovered)
    renderer.destroy(live)
    f.observers.forEach(observer => observer.disconnect())
    f.frames.clear()
  }
})

test('Person destroy cancels queued layout even when observer disconnection fails', () => {
  const f = layoutDocument()
  const renderer = createPersonRenderer('test', {})
  const output = renderer.render({ data: { persons: [{ name: 'A' }, { name: 'B' }] } },
    value => Object.assign(f.document.createElement('span'), { textContent: value }), { ownerDocument: f.document })
  const observer = f.observers[0]
  observer.fire()
  const [frame] = f.frames.keys(), lateFrame = f.frames.get(frame)
  const disconnect = observer.disconnect.bind(observer)
  const failure = new Error('disconnect failed')
  observer.disconnect = () => { disconnect(); throw failure }
  try {
    assert.throws(() => renderer.destroy(output), error => error === failure)
    assert.equal(observer.targets.size, 0)
    assert.equal(f.frames.size, 0)
    Object.defineProperty(output.children[0], 'offsetWidth', {
      get() { throw new Error('Destroyed renderer must not measure layout') },
    })
    observer.fire()
    lateFrame()
    assert.equal(f.frames.size, 0)
    renderer.destroy(output)
  } finally {
    observer.disconnect = disconnect
    renderer.destroy(output)
    disconnect()
    f.frames.clear()
  }
})
