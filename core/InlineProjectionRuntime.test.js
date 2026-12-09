import test from 'node:test'
import assert from 'node:assert/strict'
import { InlineProjectionRuntime } from './InlineProjectionRuntime.js'
import { plainTextTemplate } from '../tests/helpers/plainTextTemplate.js'

// Only the detached plain-text parsing boundary is modeled. These tests
// exercise unmounted fields and data ownership, not browser HTML projection.
function plainTextDocument() {
  const document = {
    createElement(tag) {
      assert.equal(tag, 'template')
      const template = plainTextTemplate(document)
      Object.defineProperty(template.content, 'firstChild', {
        get() { return this.childNodes[0] ?? null },
      })
      template.content.querySelectorAll = selector => {
        assert.equal(selector, '*')
        return []
      }
      return template
    },
    createTreeWalker(root, filter) {
      assert.equal(filter, 4)
      const nodes = root.childNodes.values()
      return { nextNode() {
        const node = nodes.next().value
        if (!node) return null
        assert.equal(node.nodeType, 3)
        return Object.assign(node, { data: node.textContent })
      } }
    },
  }
  return document
}

const definition = { schema: { mapRichText(data, visit) {
  for (const field of data.fields) field.html = visit(field.html, field.key)
  return data
} } }

function projection() {
  return new InlineProjectionRuntime({ ownerDocument: plainTextDocument(), registry: {} })
}

test('serialization retains the accepted unmounted rich fields while admitting new authored fields', t => {
  const runtime = projection()
  t.after(() => runtime.destroy())
  const record = {
    data: { fields: [
      { key: 'hidden', html: 'Original {{ref}}' },
      { key: 'removed', html: 'Retired field' },
      { key: 'other', html: 'Keep other field' },
    ], title: 'Old title' },
    inline: { ref: { type: 'unloaded', dataVersion: 3, data: { label: 'Reference' } } },
  }
  const readData = { fields: [
    { key: 'other', html: 'Not mounted other value' },
    { key: 'added', html: 'New authored field' },
    { key: 'hidden', html: 'Stale presentation value' },
  ], title: 'New title' }
  const original = structuredClone(record), candidate = structuredClone(readData)
  const result = runtime.serializeBlock('block', record, definition,
    [{ key: 'code', mode: 'plain-text', element: {} }], readData)
  assert.deepEqual(result, {
    data: { fields: [
      { key: 'other', html: 'Keep other field' },
      { key: 'added', html: 'New authored field' },
      { key: 'hidden', html: 'Original {{ref}}' },
    ], title: 'New title' },
    inline: original.inline,
  })
  assert.deepEqual(record, original)
  assert.deepEqual(readData, candidate)
})

test('serialization keeps all sidecars until assembly and returns independently owned data', t => {
  const runtime = projection()
  t.after(() => runtime.destroy())
  const record = {
    data: { fields: [{ key: 'hidden', html: '{{x}}' }] },
    inline: {
      x: { type: 'probe', dataVersion: 1, data: { labels: ['Accepted'] } },
      orphan: { type: 'unloaded', dataVersion: 9, data: { labels: ['Not yet normalized'] } },
    },
  }
  const readData = { fields: [{ key: 'hidden', html: 'Old DOM' }], meta: { tags: ['Caller'] } }
  const original = structuredClone(record), candidate = structuredClone(readData)
  const first = runtime.serializeBlock('block', record, definition, [], readData)
  assert.deepEqual(first.inline, original.inline)
  first.inline.x.data.labels.push('Local edit')
  first.inline.orphan.data.labels[0] = 'Local orphan edit'
  first.data.meta.tags.push('Local tag')
  first.data.fields[0].html = 'Local field edit'
  assert.deepEqual(record, original)
  assert.deepEqual(readData, candidate)
  const second = runtime.serializeBlock('block', record, definition, [], readData)
  assert.deepEqual(second, {
    data: { fields: [{ key: 'hidden', html: '{{x}}' }], meta: { tags: ['Caller'] } },
    inline: original.inline,
  })
})


// A connected host, fresh fields and text/fragment movement are sufficient
// to exercise staged widget ownership. HTML parsing and custom-element
// reactions are intentionally left to the existing browser suites.
function widgetProjection(t, { failMode } = {}) {
  const document = plainTextDocument()
  const createTemplate = document.createElement.bind(document)
  class Node {
    constructor(nodeType) { this.nodeType = nodeType; this.childNodes = []; this.parentNode = null; this.ownerDocument = document }
    get isConnected() { return this === host || (this.parentNode?.isConnected ?? false) }
    get textContent() { return this.childNodes.map(child => child.textContent).join('') }
    contains(node) { for (let current = node; current; current = current.parentNode) if (current === this) return true; return false }
    remove() {
      if (!this.parentNode) return
      const siblings = this.parentNode.childNodes
      siblings.splice(siblings.indexOf(this), 1)
      this.parentNode = null
    }
    appendChild(node) {
      if (node.nodeType === 11) { for (const child of [...node.childNodes]) this.appendChild(child); return node }
      node.remove(); this.childNodes.push(node); node.parentNode = this; return node
    }
    replaceWith(fragment) {
      const parent = this.parentNode
      assert.ok(parent, 'replacement must have a parent')
      const index = parent.childNodes.indexOf(this)
      const nodes = fragment.nodeType === 11 ? [...fragment.childNodes] : [fragment]
      this.remove()
      for (const [offset, node] of nodes.entries()) {
        node.remove(); parent.childNodes.splice(index + offset, 0, node); node.parentNode = parent
      }
    }
  }
  class Text extends Node {
    constructor(data) { super(3); this.data = data }
    get textContent() { return this.data }
  }
  class Element extends Node {
    constructor(tag) { super(1); this.localName = tag; this.tagName = tag.toUpperCase(); this.attributes = new Map() }
    setAttribute(name, value) { this.attributes.set(name, String(value)) }
    hasAttribute(name) { return this.attributes.has(name) }
    hasAttributeNS(namespace, name) { assert.equal(namespace, null); return this.hasAttribute(name) }
    get innerHTML() {
      assert.ok(this.childNodes.every(child => child.nodeType === 3), 'fixture only reads unhydrated plain text')
      return this.textContent
    }
    querySelectorAll(selector) {
      assert.equal(selector, '[data-oe-caret-padding]')
      return [] // No line breaks in this fixture.
    }
  }
  const host = new Element('section')
  document.defaultView = { HTMLElement: Element, AbortController }
  document.createElement = tag => tag === 'template' ? createTemplate(tag) : new Element(tag)
  document.createTextNode = value => new Text(value)
  document.createDocumentFragment = () => new Node(11)
  const scanTemplate = document.createTreeWalker.bind(document)
  document.createTreeWalker = (root, filter) => {
    if (!(root instanceof Node)) return scanTemplate(root, filter)
    assert.equal(filter, 5)
    const nodes = root.childNodes.values()
    return { nextNode() { return nodes.next().value ?? null } }
  }
  const acquired = new Map(), released = []
  let context
  const runtime = new InlineProjectionRuntime({ ownerDocument: document, registry: {
    getInlineDefinition: () => ({ schema: { decode: input => input } }),
    getInlineRuntime: () => ({ create(id, data, authority) {
      const { label } = data
      assert.equal(id, 'x')
      const element = document.createElement('span')
      element.appendChild(document.createTextNode(label))
      const entry = { element, authority, signal: context.signal, scope: context.scope, changes: context.changes }
      acquired.set(label, entry)
      return { element, setReadOnly() { if (label === failMode?.label) throw failMode.error }, destroy() {
        released.push({ label, scopeRevoked: entry.scope.revoked, signalAborted: entry.signal.aborted })
      } }
    } }),
  } })
  t.after(() => runtime.destroy())
  const prepare = (label, blockId = 'a') => {
    const field = new Element('div')
    field.appendChild(document.createTextNode('{{x}}'))
    host.appendChild(field)
    const record = { data: { fields: [{ key: 'text', html: '{{x}}' }] },
      inline: { x: { type: 'probe', dataVersion: 1, data: { label } } } }
    const handle = runtime.prepareBlock(blockId, record, definition, [{ key: 'text', mode: 'rich-text', element: field }], {
      createInlineWidgetContext(_fieldKey, _id, _type, signal, scope) {
        const changes = []
        context = { signal, scope, changes }
        // Observe independent scope and host-signal retirement. No fake scope
        // or fabricated success of a data task is used.
        return scope.createAuthority({ readData: () => ({ label }),
          updateData: producer => changes.push(producer({ label })), prepareValue: operation => operation() })
      },
    }, 1)
    return { handle, ...acquired.get(label) }
  }
  return { runtime, prepare, acquired, released }
}

test('prepared widget authority activates only on finalize and rollback preserves the accepted owner', t => {
  const { runtime, prepare, released } = widgetProjection(t)
  const base = prepare('base')
  assert.throws(() => base.authority.beginTask(), { name: 'AbortError' })
  base.handle.apply()
  assert.equal(runtime.resolveWidgetElement(base.element), base.element)
  assert.throws(() => base.authority.beginTask(), { name: 'AbortError' })
  assert.throws(() => base.authority.updateData(() => assert.fail('staged mutation ran')), /staged/)
  base.handle.finalize()
  const liveTask = base.authority.beginTask()
  const candidate = prepare('candidate')
  candidate.handle.apply()
  assert.equal(runtime.resolveWidgetElement(base.element), null)
  assert.throws(() => candidate.authority.beginTask(), { name: 'AbortError' })
  candidate.handle.recover()
  assert.equal(runtime.resolveWidgetElement(base.element), base.element)
  assert.equal(candidate.element.isConnected, false)
  assert.equal(candidate.signal.aborted, true)
  assert.throws(() => candidate.authority.getData(), { name: 'AbortError' })
  assert.equal(base.signal.aborted, false)
  assert.equal(liveTask.signal.aborted, false)
  assert.equal(liveTask.commit(() => ({ label: 'accepted edit' })), true)
  assert.deepEqual(base.changes, [{ label: 'accepted edit' }])

  const nextTask = base.authority.beginTask()
  const successor = prepare('successor')
  successor.handle.apply()
  successor.handle.finalize()
  assert.equal(nextTask.signal.aborted, true)
  assert.equal(nextTask.commit(() => assert.fail('retired producer ran')), false)
  assert.equal(base.signal.aborted, true)
  assert.equal(base.element.isConnected, false)
  assert.equal(runtime.resolveWidgetElement(successor.element), successor.element)
  assert.equal(successor.authority.beginTask().commit(() => ({ label: 'new edit' })), true)
  assert.deepEqual(successor.changes, [{ label: 'new edit' }])
  runtime.destroy()
  assert.deepEqual(released, ['candidate', 'base', 'successor'].map(label => ({ label, scopeRevoked: true, signalAborted: true })))
})

test('failed prepared widget initialization retires its authority before disposal and preserves the accepted block', t => {
  const failure = new Error('Widget initialization failed')
  const { runtime, prepare, acquired, released } = widgetProjection(t, { failMode: { label: 'broken', error: failure } })
  const base = prepare('accepted')
  base.handle.apply(); base.handle.finalize()
  const task = base.authority.beginTask()
  assert.throws(() => prepare('broken'), error => error === failure)
  const failed = acquired.get('broken')
  assert.ok(failed, 'failure must occur after acquisition')
  assert.equal(failed.element.parentNode, null)
  assert.equal(failed.signal.aborted, true)
  assert.throws(() => failed.authority.getData(), { name: 'AbortError' })
  assert.deepEqual(released, [{ label: 'broken', scopeRevoked: true, signalAborted: true }])
  assert.equal(runtime.resolveWidgetElement(base.element), base.element)
  assert.equal(task.commit(() => ({ label: 'still accepted' })), true)
  const retry = prepare('retry')
  retry.handle.apply(); retry.handle.finalize()
  assert.equal(runtime.resolveWidgetElement(retry.element), retry.element)
  assert.equal(base.signal.aborted, true)
  runtime.destroy()
  assert.deepEqual(released, ['broken', 'accepted', 'retry'].map(label => ({ label, scopeRevoked: true, signalAborted: true })))
})
