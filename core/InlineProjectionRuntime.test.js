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
