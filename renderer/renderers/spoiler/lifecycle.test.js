import assert from 'node:assert/strict'
import test from 'node:test'
import { getEventListeners } from 'node:events'
import { createSpoilerRenderer } from './index.js'

function createDocument() {
  const document = { defaultView: {} }
  document.createElement = () => {
    const element = new EventTarget()
    const classes = new Set(), attributes = new Map(), children = []
    return Object.assign(element, {
      ownerDocument: document, children,
      classList: {
        contains: name => classes.has(name),
        toggle(name, force = !classes.has(name)) {
          if (force) classes.add(name)
          else classes.delete(name)
          return force
        },
      },
      append(...nodes) { children.push(...nodes) },
      appendChild(node) { children.push(node); return node },
      querySelector() { return null },
      setAttribute(name, value) { attributes.set(name, value) },
      getAttribute(name) { return attributes.get(name) },
    })
  }
  return document
}

test('Spoiler exposes independent disclosure states and releases only the retired listener', () => {
  const document = createDocument()
  const renderer = createSpoilerRenderer('editor', { 'renderer.spoiler.toggle': 'Show details' })
  const render = (id, label, content) => renderer.render(
    { id, type: 'spoiler', dataVersion: 1, data: { label, content } },
    value => Object.assign(document.createElement(), { textContent: value }),
    { ownerDocument: document },
  )
  const first = render('a', 'First title', 'First body')
  const second = render('b', 'Second title', 'Second body')
  const button = first.children[0].children[0], body = first.children[1]
  const otherButton = second.children[0].children[0], otherBody = second.children[1]
  let externalClicks = 0
  const external = () => { externalClicks++ }
  button.addEventListener('click', external)
  const listeners = getEventListeners(otherButton, 'click')
  const state = (control, content, open) => {
    assert.equal(content.hidden, !open)
    assert.equal(control.getAttribute('aria-expanded'), String(open))
  }
  const click = control => control.dispatchEvent(new Event('click'))
  try {
    assert.equal(first.children[0].children[1].children[0].textContent, 'First title')
    assert.equal(body.children[0].textContent, 'First body')
    assert.equal(otherBody.children[0].textContent, 'Second body')
    assert.equal(button.getAttribute('aria-label'), 'Show details')
    for (const [control, content] of [[button, body], [otherButton, otherBody]]) {
      assert.ok(content.id)
      assert.equal(control.getAttribute('aria-controls'), content.id)
      state(control, content, false)
    }
    assert.notEqual(body.id, otherBody.id, 'each disclosure must control its own content')
    assert.equal(getEventListeners(button, 'click').length, 2)
    assert.equal(listeners.length, 1)
    click(button)
    state(button, body, true)
    state(otherButton, otherBody, false)
    click(button)
    state(button, body, false)
    click(otherButton)
    state(otherButton, otherBody, true)
    state(button, body, false)

    renderer.destroy(first)
    renderer.destroy(first)
    assert.deepEqual(getEventListeners(button, 'click'), [external], 'disposal must remove the actual subscription')
    assert.deepEqual(getEventListeners(otherButton, 'click'), listeners, 'disposing one output must preserve its sibling subscription')
    click(button)
    assert.equal(externalClicks, 3)
    state(button, body, false)
    click(otherButton)
    state(otherButton, otherBody, false)
    click(otherButton)
    state(otherButton, otherBody, true)
    renderer.destroy(second)
    assert.deepEqual(getEventListeners(otherButton, 'click'), [])
    click(otherButton)
    state(otherButton, otherBody, true)
  } finally { renderer.destroy(first); renderer.destroy(second) }
})

for (const failedField of ['Title', 'Body']) test(`failed Spoiler ${failedField} rendering never installs a click handler`, () => {
  const document = createDocument()
  const createElement = document.createElement
  let attached = 0
  document.createElement = () => {
    const element = createElement()
    const add = element.addEventListener.bind(element)
    element.addEventListener = (...args) => { attached++; return add(...args) }
    return element
  }
  const renderer = createSpoilerRenderer('editor', {})
  const failure = new Error('parse failure')
  assert.throws(() => renderer.render({ data: { label: 'Title', content: 'Body' } }, value => {
    if (value === failedField) throw failure
    return document.createElement()
  }, { ownerDocument: document }), error => error === failure)
  assert.equal(attached, 0)
})

for (const stage of ['before', 'after']) test(`failed Spoiler listener registration (${stage} installation) retires only the provisional disclosure`, () => {
  const ownerDocument = createDocument()
  const renderer = createSpoilerRenderer('article', {})
  const render = () => renderer.render({ data: { label: 'Title', content: 'Body' } },
    value => Object.assign(ownerDocument.createElement('span'), { textContent: value }), { ownerDocument })
  const live = render(), liveButton = live.children[0].children[0], liveBody = live.children[1]
  const failure = new Error('registration failed')
  const external = () => {}
  const create = ownerDocument.createElement
  let failedButton
  ownerDocument.createElement = tag => {
    const element = create(tag)
    if (tag === 'button') {
      failedButton = element
      const add = element.addEventListener.bind(element)
      add('click', external)
      element.addEventListener = (name, callback) => {
        if (stage === 'after') add(name, callback)
        throw failure
      }
    }
    return element
  }
  try {
    assert.throws(render, error => error === failure)
    assert.ok(failedButton)
    assert.deepEqual(getEventListeners(failedButton, 'click'), [external])
    failedButton.dispatchEvent(new Event('click'))
    assert.equal(failedButton.getAttribute('aria-expanded'), 'false')
    liveButton.dispatchEvent(new Event('click'))
    assert.equal(liveButton.getAttribute('aria-expanded'), 'true')
    assert.equal(liveBody.hidden, false)
    ownerDocument.createElement = create
    const recovered = render()
    try {
      recovered.children[0].children[0].dispatchEvent(new Event('click'))
      assert.equal(recovered.children[1].hidden, false)
    } finally { renderer.destroy(recovered) }
  } finally {
    ownerDocument.createElement = create
    renderer.destroy(live)
    if (failedButton) for (const listener of getEventListeners(failedButton, 'click')) {
      failedButton.removeEventListener('click', listener)
    }
  }
})
