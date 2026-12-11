import test from 'node:test'
import assert from 'node:assert/strict'
import { getEventListeners } from 'node:events'
import { createCarouselRenderer } from './index.js'

// Exercise the real static renderer and embedded-frame lifetime. Model only
// detached DOM operations; actual frame admission/layout belongs to browsers.
function detachedDocument() {
  const elements = []
  const document = { defaultView: null, onAppend: null }
  document.createElement = tag => {
    const classes = new Set(), attributes = new Map(), children = []
    const node = Object.assign(new EventTarget(), {
      tagName: tag, ownerDocument: document, parentNode: null, isConnected: false,
      children, style: {}, attributes,
      classList: {
        add(...names) { names.forEach(name => classes.add(name)) },
        remove(...names) { names.forEach(name => classes.delete(name)) },
        contains(name) { return classes.has(name) },
      },
      setAttribute(name, value) { attributes.set(name, String(value)) },
      getAttribute(name) { return attributes.get(name) ?? null },
      removeAttribute(name) { attributes.delete(name) },
      hasChildNodes() { return children.length > 0 },
      insertBefore(child, reference) {
        child.remove()
        const index = reference === null ? children.length : children.indexOf(reference)
        assert.ok(index >= 0)
        children.splice(index, 0, child)
        child.parentNode = this
        return child
      },
      appendChild(child) { return this.insertBefore(child, null) },
      append(child) {
        document.onAppend?.('before', this, child)
        this.appendChild(child)
        document.onAppend?.('after', this, child)
      },
      remove() {
        if (!this.parentNode) return
        const siblings = this.parentNode.children
        siblings.splice(siblings.indexOf(this), 1)
        this.parentNode = null
      },
    })
    elements.push(node)
    return node
  }
  return { document, elements }
}

const block = { data: {
  slides: [{ id: 'html', type: 'html', html: '<p>Author content</p>' }],
  options: { aspectRatio: 'auto' },
} }
const parse = () => { throw new Error('No caption is expected in this fixture') }
const frames = f => f.elements.filter(node => node.tagName === 'iframe')

test('static Carousel owns its embedded frame until its own output is destroyed', () => {
  const f = detachedDocument(), renderer = createCarouselRenderer('editor', {})
  const first = renderer.render(block, parse, { ownerDocument: f.document })
  const second = renderer.render(block, parse, { ownerDocument: f.document })
  const [a, b] = frames(f)
  try {
    assert.ok(a.parentNode && b.parentNode)
    assert.equal(getEventListeners(a, 'load').length, 1)
    assert.equal(getEventListeners(b, 'load').length, 1)
    renderer.destroy(first)
    renderer.destroy(first)
    assert.equal(a.parentNode, null)
    assert.equal(getEventListeners(a, 'load').length, 0)
    assert.ok(b.parentNode)
    assert.equal(getEventListeners(b, 'load').length, 1)
  } finally { renderer.destroy(first); renderer.destroy(second) }
  assert.equal(b.parentNode, null)
  assert.equal(getEventListeners(b, 'load').length, 0)
})

for (const stage of ['before', 'after']) {
  test(`Carousel retires HTML acquired ${stage} frame attachment after its owner is destroyed`, () => {
    const f = detachedDocument(), renderer = createCarouselRenderer('editor', {})
    const sibling = renderer.render(block, parse, { ownerDocument: f.document })
    const [active] = frames(f)
    const start = f.elements.length
    let retired, attachment, releases = 0
    f.document.onAppend = (when, host, child) => {
      if (when !== stage || child.tagName !== 'iframe') return
      retired = f.elements[start]
      attachment = child
      const remove = child.removeEventListener.bind(child)
      child.removeEventListener = (name, listener) => {
        if (name === 'load') releases++
        remove(name, listener)
      }
      renderer.destroy(retired)
    }
    try {
      assert.throws(() => renderer.render(block, parse, { ownerDocument: f.document }), /no longer belongs|must remain detached/)
      assert.ok(retired && attachment, 'the retirement must occur during the real frame mount')
      assert.equal(attachment.parentNode, null)
      assert.equal(getEventListeners(attachment, 'load').length, 0)
      assert.equal(releases, 1)
      assert.equal(retired.children.length, 0, 'retired output must not publish the late slide')
      renderer.destroy(retired)
      assert.equal(releases, 1)
      assert.ok(active.parentNode)
      assert.equal(getEventListeners(active, 'load').length, 1)
    } finally { f.document.onAppend = null; renderer.destroy(sibling); if (retired) renderer.destroy(retired) }
  })
}
