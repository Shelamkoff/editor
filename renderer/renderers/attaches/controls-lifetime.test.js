import assert from 'node:assert/strict'
import { getEventListeners } from 'node:events'
import test from 'node:test'
import { createAttachesRenderer } from './index.js'

function createDocument() {
  const document = { defaultView: {} }
  document.createElement = () => {
    const classes = new Set(), attributes = new Map(), children = []
    return Object.assign(new EventTarget(), {
      ownerDocument: document, children, style: {},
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
      setAttribute(name, value) { attributes.set(name, String(value)) },
      getAttribute(name) { return attributes.get(name) ?? null },
      removeAttribute(name) { attributes.delete(name) },
    })
  }
  const create = document.createElement
  document.createElement = () => {
    const element = create()
    Object.defineProperty(element, 'href', {
      get() { return this.getAttribute('href') ?? '' },
      set(value) { this.setAttribute('href', value) },
    })
    return element
  }
  return document
}

function controls(wrapper) {
  const [header, body] = wrapper.children[0].children
  const [, info, chevron] = header.children
  const archive = info.children[1].children.at(-1)
  return { header, body, chevron, archive }
}

const click = element => element.dispatchEvent(new Event('click', { cancelable: true }))

test('destroy retires only the owned attachment group controls and preserves individual file links', () => {
  const ownerDocument = createDocument()
  const renderer = createAttachesRenderer('test', {})
  const render = () => renderer.render({ data: { variant: 'a', files: [
    { id: 'one', url: '/one.txt', name: 'one.txt', size: 1, extension: 'txt' },
    { id: 'two', url: '/two.txt', name: 'two.txt', size: 2, extension: 'txt' },
  ] } }, () => {}, { ownerDocument })
  const first = render(), second = render()
  const retired = controls(first), sibling = controls(second)
  const external = () => {}
  const owned = ({ header, chevron, archive }) => [header, chevron, archive]
  const state = ({ body, chevron }, open) => {
    assert.equal(body.classList.contains('test-attaches__group-body--open'), open)
    assert.equal(chevron.getAttribute('aria-expanded'), String(open))
  }
  try {
    for (const control of owned(retired)) control.addEventListener('click', external)
    const siblingHandlers = owned(sibling).map(control => getEventListeners(control, 'click'))
    assert.ok(siblingHandlers.every(listeners => listeners.length > 0))
    state(retired, false)
    state(sibling, false)
    click(retired.header)
    state(retired, true)
    click(retired.chevron)
    state(retired, false)
    click(sibling.chevron)
    state(sibling, true)

    renderer.destroy(first)
    renderer.destroy(first)
    for (const control of owned(retired)) {
      assert.deepEqual(getEventListeners(control, 'click'), [external])
    }
    click(retired.header)
    click(retired.chevron)
    state(retired, false)
    assert.equal(retired.archive.getAttribute('href'), null)
    assert.deepEqual(retired.body.children.map(row => row.children[0].getAttribute('href')), ['/one.txt', '/two.txt'])
    assert.deepEqual(owned(sibling).map(control => getEventListeners(control, 'click')), siblingHandlers)
    assert.equal(sibling.archive.getAttribute('href'), '#')
    state(sibling, true)
    click(sibling.header)
    state(sibling, false)
    click(sibling.chevron)
    state(sibling, true)
  } finally { renderer.destroy(first); renderer.destroy(second) }
  for (const control of owned(sibling)) assert.deepEqual(getEventListeners(control, 'click'), [])
})

for (const suffix of ['group-header', 'chevron', 'download']) {
  test(`failed registration of the attachment ${suffix} control releases all provisional subscriptions`, () => {
    const ownerDocument = createDocument(), created = []
    const create = ownerDocument.createElement
    const failure = new Error('registration failed')
    ownerDocument.createElement = () => {
      const element = create()
      created.push(element)
      const add = element.addEventListener.bind(element)
      element.addEventListener = (name, callback) => {
        add(name, callback)
        if (name === 'click' && element.className === `test-attaches__${suffix}`) throw failure
      }
      return element
    }
    const renderer = createAttachesRenderer('test', {})
    assert.throws(() => renderer.render({ data: { variant: 'a', files: [
      { id: 'one', url: '/one.txt', name: 'one.txt', size: 1, extension: 'txt' },
      { id: 'two', url: '/two.txt', name: 'two.txt', size: 2, extension: 'txt' },
    ] } }, () => {}, { ownerDocument }), error => error === failure)
    assert.ok(created.length > 0)
    for (const element of created) assert.deepEqual(getEventListeners(element, 'click'), [])
  })
}

test('failed attachment group insertion releases provisional control subscriptions', () => {
  const ownerDocument = createDocument(), created = []
  const create = ownerDocument.createElement
  const failure = new Error('group insertion failed')
  ownerDocument.createElement = () => {
    const element = create()
    created.push(element)
    const append = element.appendChild.bind(element)
    element.appendChild = node => {
      const result = append(node)
      if (element.className === 'test-attaches' && node.className === 'test-attaches__group') throw failure
      return result
    }
    return element
  }
  const renderer = createAttachesRenderer('test', {})
  assert.throws(() => renderer.render({ data: { variant: 'a', files: [
    { id: 'one', url: '/one.txt', name: 'one.txt', size: 1, extension: 'txt' },
    { id: 'two', url: '/two.txt', name: 'two.txt', size: 2, extension: 'txt' },
  ] } }, () => {}, { ownerDocument }), error => error === failure)
  assert.ok(created.length > 0)
  for (const element of created) assert.deepEqual(getEventListeners(element, 'click'), [])
})
