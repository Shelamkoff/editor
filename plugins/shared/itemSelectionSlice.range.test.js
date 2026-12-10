import assert from 'node:assert/strict'
import test from 'node:test'
import { createItemSelectionSlice } from './itemSelectionSlice.js'

const capability = createItemSelectionSlice()
const point = (id, offset) => ({ fieldKey: `item:${id}`, offset })
const data = Object.freeze({ style: 'ordered', items: Object.freeze([
  Object.freeze({ id: 'outside-left', text: '', checked: true }),
  Object.freeze({ id: 'a', text: '<b>Alpha</b>', checked: false }),
  Object.freeze({ id: 'blank', text: '', checked: true }),
  Object.freeze({ id: 'middle', text: '<i>Middle</i>', checked: false }),
  Object.freeze({ id: 'b', text: '<s>Bravo</s>', checked: true }),
  Object.freeze({ id: 'outside-right', text: '', checked: false }),
]) })

// Model the supplied slicing port for these simple marked text fields only.
// Clamp ranges at the logical length, without requiring a particular sentinel.
function context({ omitLength = false, unavailable } = {}) {
  const fields = {
    'item:outside-left': ['', ''],
    'item:a': ['Alpha', 'b'],
    'item:blank': ['', ''],
    'item:middle': ['Middle', 'i'],
    'item:b': ['Bravo', 's'],
    'item:outside-right': ['', ''],
  }
  return {
    createId: () => 'fresh',
    sliceField(key, { start, end }) {
      if (key === unavailable || !Object.hasOwn(fields, key)) return null
      const [text, tag] = fields[key]
      const from = Math.max(0, Math.min(start, text.length))
      const to = Math.max(from, Math.min(end, text.length))
      const marked = part => tag && part ? `<${tag}>${part}</${tag}>` : part
      return {
        before: marked(text.slice(0, from)),
        selected: marked(text.slice(from, to)),
        after: marked(text.slice(to)),
        ...(omitLength ? {} : { length: text.length }),
      }
    },
  }
}

const expected = {
  before: { style: 'ordered', items: [
    { id: 'outside-left', text: '', checked: true },
    { id: 'a', text: '<b>Al</b>', checked: false },
  ] },
  selected: { kind: 'rich-text', data: {
    text: '<b>pha</b><br><br><i>Middle</i><br><s>Bra</s>', style: 'ordered',
  } },
  after: { style: 'ordered', items: [
    { id: 'b', text: '<s>vo</s>', checked: true },
    { id: 'outside-right', text: '', checked: false },
  ] },
}

test('partial multi-item selection keeps marked residuals, IDs, checks and selected empty lines', () => {
  assert.deepEqual(capability.slice(data, point('a', 2), point('b', 3), context()), expected)
})

test('multi-item selection supports a slice provider without optional logical lengths', () => {
  assert.deepEqual(capability.slice(data, point('a', 2), point('b', 3), context({ omitLength: true })), expected)
})

test('single-item selection keeps its suffix when the provider omits the optional length', () => {
  const single = Object.freeze({ items: Object.freeze([data.items[1]]) })
  assert.deepEqual(capability.slice(single, point('a', 0), point('a', 2), context({ omitLength: true })), {
    before: null,
    selected: { kind: 'rich-text', data: { text: '<b>Al</b>' } },
    after: { items: [{ id: 'a', text: '<b>pha</b>', checked: false }] },
  })
})

for (const unavailable of ['item:a', 'item:b']) {
  test(`multi-item selection declines when ${unavailable} has no slice`, () => {
    assert.equal(capability.slice(data, point('a', 2), point('b', 3), context({ unavailable })), null)
  })
}

test('single-item selection declines when its field has no slice', () => {
  assert.equal(capability.slice(data, point('a', 1), point('a', 3), context({ unavailable: 'item:a' })), null)
})

test('unknown and reversed item ranges do not produce a conversion payload', () => {
  for (const [start, end] of [
    [point('missing', 0), point('b', 3)],
    [point('a', 2), point('missing', 0)],
    [point('b', 1), point('a', 3)],
    [{ fieldKey: 'a', offset: 2 }, point('b', 3)],
    [point('a', 2), { fieldKey: 'b', offset: 3 }],
  ]) {
    assert.equal(capability.slice(data, start, end, context()), null)
  }
})

test('empty selected item does not produce a rich-text conversion payload', () => {
  assert.equal(capability.slice(data, point('blank', 0), point('blank', 0), context()), null)
})
