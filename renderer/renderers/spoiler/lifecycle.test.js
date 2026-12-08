import assert from 'node:assert/strict'
import test from 'node:test'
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

test('Spoiler releases only the disposed instance listener and retired controls cannot reveal content', () => {
  const document = createDocument()
  const renderer = createSpoilerRenderer('editor', {})
  const block = { data: { label: 'Title', content: 'Body' } }
  const render = () => renderer.render(block, () => document.createElement(), { ownerDocument: document })
  const first = render(), second = render()
  const button = first.children[0].children[0], body = first.children[1]
  button.dispatchEvent(new Event('click'))
  assert.equal(body.hidden, false)
  renderer.destroy(first)
  renderer.destroy(first)
  button.dispatchEvent(new Event('click'))
  assert.equal(body.hidden, false)
  assert.equal(button.getAttribute('aria-expanded'), 'true')
  second.children[0].children[0].dispatchEvent(new Event('click'))
  assert.equal(second.children[1].hidden, false)
  renderer.destroy(second)
})

test('failed Spoiler inline rendering never installs a click handler', () => {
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
  assert.throws(() => renderer.render({ data: { label: 'Title', content: 'Body' } }, () => { throw new Error('parse failure') }, { ownerDocument: document }), /parse failure/)
  assert.equal(attached, 0)
})
