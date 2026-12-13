import test from 'node:test'
import assert from 'node:assert/strict'

import { renderInlineWidgets } from '../src/renderer/inlineWidgets.js'

class FakeElement {
  constructor(ownerDocument = undefined) {
    this.ownerDocument = ownerDocument
    this.parentNode = null
    this.isConnected = false
  }
  attributes = {}
  contentEditable = 'inherit'
  setAttribute(name, value) { this.attributes[name] = value }
}

function harness(render, { registered = true } = {}) {
  const token = {
    data: 'before {{one}} after',
    parentElement: null,
    replaced: null,
    replaceWith(value) { this.replaced = value },
  }
  const ownerDocument = {
    defaultView: { HTMLElement: FakeElement },
    createTreeWalker() {
      let first = true
      return { nextNode() { if (!first) return null; first = false; return token } }
    },
    createDocumentFragment() {
      return {
        nodes: [],
        append(...nodes) {
          for (const node of nodes) {
            node.parentNode = this
            this.nodes.push(node)
          }
        },
      }
    },
    createTextNode(data) { return { data } },
  }
  const inline = { one: { type: 'third-party', dataVersion: 1, data: { label: 'One' } } }
  const registry = registered
    ? new Map([['third-party', { schema: { decode: input => input }, render }]])
    : new Map()
  const fragment = {}
  return { invoke: () => renderInlineWidgets(fragment, inline, registry, ownerDocument), token, fragment, ownerDocument, inline }
}

for (const namespace of [null, 'urn:rector:author-class']) test(`literal inline text markers (${namespace ?? 'HTML'}) never render as widgets with colliding sidecar IDs`, () => {
  let rendered = 0
  const probe = harness(() => { rendered++; return new FakeElement() })
  probe.token.data = '{{one}}'
  probe.token.parentElement = {
    closest(selector) {
      const selectors = selector.split(/\s*,\s*/)
      return selectors.includes('span[*|class~="oe-inline-literal"]')
        || namespace === null && selectors.includes('span.oe-inline-literal') ? this : null
    },
  }
  assert.equal(probe.invoke(), probe.fragment)
  assert.equal(rendered, 0, 'literal token was rendered as a widget')
  assert.equal(probe.token.replaced, null, 'literal text was removed from its author span')
})

test('a registered inline renderer cannot silently leave the widget placeholder visible', () => {
  const probe = harness(() => null)
  assert.throws(probe.invoke, /must return an HTMLElement/)
  assert.equal(probe.token.replaced, null, 'the original DOM is unchanged on failed projection')
})

test('asynchronous inline renderer completion is rejected at the rendering boundary', async () => {
  const probe = harness(() => Promise.resolve(new FakeElement()))
  assert.throws(probe.invoke, /must complete synchronously/)
  await Promise.resolve()
  assert.equal(probe.token.replaced, null)
})

test('unknown widget types remain inert and valid registered types replace their placeholder', () => {
  const unknown = harness(() => { throw new Error('not registered') }, { registered: false })
  assert.equal(unknown.invoke(), unknown.fragment)
  assert.equal(unknown.token.replaced, null)

  const valid = harness(() => new FakeElement(valid.ownerDocument))
  assert.equal(valid.invoke(), valid.fragment)
  assert.equal(valid.token.replaced.nodes.length, 3)
  assert.equal(valid.token.replaced.nodes[0].data, 'before ')
  assert.equal(valid.token.replaced.nodes[2].data, ' after')
  const element = valid.token.replaced.nodes[1]
  assert.equal(element.attributes['data-inline-plugin'], 'third-party')
  assert.equal(element.attributes['data-id'], 'one')
  assert.equal(element.contentEditable, 'false')
})

test('registered inline renderer cannot adopt an element connected to another UI', () => {
  let connected
  const probe = harness(() => connected)
  connected = new FakeElement(probe.ownerDocument)
  connected.isConnected = true

  assert.throws(probe.invoke, /must return a fresh detached HTMLElement/)
  assert.equal(probe.token.replaced, null)
  assert.equal(connected.isConnected, true, 'failed inline rendering never claims the original element')
})

test('registered inline renderer cannot adopt a foreign-document or parented element', () => {
  let node
  const probe = harness(() => node)
  node = new FakeElement({ differentDocument: true })
  assert.throws(probe.invoke, /must return an HTMLElement in the owning document/)
  assert.equal(probe.token.replaced, null)

  node = new FakeElement(probe.ownerDocument)
  const foreignFragment = { nodes: [node] }
  node.parentNode = foreignFragment
  assert.throws(probe.invoke, /must return a fresh detached HTMLElement/)
  assert.equal(node.parentNode, foreignFragment)
  assert.deepEqual(foreignFragment.nodes, [node])
  assert.equal(probe.token.replaced, null)
})

test('one inline DOM element cannot serve two occurrences in the same field', () => {
  let reused
  const probe = harness(() => reused)
  probe.token.data = '{{one}} {{one}}'
  reused = new FakeElement(probe.ownerDocument)

  assert.throws(probe.invoke, /must return a fresh detached HTMLElement/)
  assert.equal(probe.token.replaced, null, 'failed projection cannot publish a truncated pair')
})

test('distinct detached inline elements still project repeated widget occurrences', () => {
  let probe
  let created = 0
  probe = harness(() => { created++; return new FakeElement(probe.ownerDocument) })
  probe.token.data = '{{one}} {{one}}'
  assert.equal(probe.invoke(), probe.fragment)
  assert.equal(created, 2)
  assert.equal(probe.token.replaced.nodes.length, 3)
  assert.equal(probe.token.replaced.nodes[0].attributes['data-id'], 'one')
  assert.equal(probe.token.replaced.nodes[2].attributes['data-id'], 'one')
})
test('inline renderer cannot steal a node adopted during attribute initialization', () => {
  let node
  const probe = harness(() => node)
  node = new FakeElement(probe.ownerDocument)
  const outside = { owner: 'another UI' }
  const setAttribute = node.setAttribute.bind(node)
  node.setAttribute = (name, value) => {
    setAttribute(name, value)
    if (name === 'data-inline-plugin') node.parentNode = outside
  }

  assert.throws(probe.invoke, /fresh detached HTMLElement/,
    'the output node was adopted while the renderer configured its attributes')
  assert.equal(probe.token.replaced, null,
    'a reentrant owner change must not publish a partial widget replacement')
  assert.equal(node.parentNode, outside, 'the widget must not be stolen from the newer DOM owner')
})

test('inline renderer cannot steal a node adopted by a contentEditable setter', () => {
  let node
  const probe = harness(() => node)
  node = new FakeElement(probe.ownerDocument)
  const outside = { owner: 'another UI' }
  Object.defineProperty(node, 'contentEditable', {
    configurable: true,
    set(value) {
      if (value === 'false') node.parentNode = outside
    },
  })

  assert.throws(probe.invoke, /fresh detached HTMLElement/)
  assert.equal(probe.token.replaced, null)
  assert.equal(node.parentNode, outside)
})


test('inline widget occurrences preserve all authored text and receive independent data in the owning document', () => {
  const received = [], created = []
  const original = { label: 'One', nested: { tags: ['first', 'second'] } }
  const probe = harness((id, data, context) => {
    received.push({ id, data, document: context.ownerDocument, snapshot: structuredClone(data) })
    const element = new FakeElement(probe.ownerDocument)
    element.textContent = data.label + ': ' + data.nested.tags.join(', ')
    created.push(element)
    // A consumer must not change canonical data or a later occurrence even
    // if it mutates a nested value in its own rendering callback.
    data.nested.tags.push('renderer-local')
    data.label = 'Changed locally'
    return element
  })
  probe.inline.one.data = structuredClone(original)
  probe.inline.foreign = { type: 'not-registered', dataVersion: 1, data: {} }
  probe.token.data = 'Start {{missing}} {{one}} / {{foreign}} {{one}} end'

  assert.equal(probe.invoke(), probe.fragment)
  assert.equal(received.length, 2)
  assert.deepEqual(received.map(call => call.id), ['one', 'one'])
  assert.ok(received.every(call => call.document === probe.ownerDocument))
  assert.deepEqual(received.map(call => call.snapshot), [original, original])
  assert.notEqual(received[0].data, received[1].data)
  assert.notEqual(received[0].data.nested.tags, received[1].data.nested.tags)
  assert.deepEqual(probe.inline.one.data, original)
  assert.notEqual(created[0], created[1])
  assert.deepEqual(created.map(element => element.textContent), ['One: first, second', 'One: first, second'])
  const nodes = probe.token.replaced.nodes
  assert.equal(nodes.length, 5)
  assert.equal(nodes[1], created[0])
  assert.equal(nodes[3], created[1])
  assert.deepEqual([nodes[0].data, nodes[2].data, nodes[4].data], ['Start {{missing}} ', ' / {{foreign}} ', ' end'])
  for (const element of created) {
    assert.equal(element.attributes['data-inline-plugin'], 'third-party')
    assert.equal(element.attributes['data-id'], 'one')
    assert.equal(element.contentEditable, 'false')
  }
})
