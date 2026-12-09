import test from 'node:test'
import assert from 'node:assert/strict'
import { createClipboardFragment, transferBlockFromRecord } from './ClipboardFragment.js'

test('clipboard fragments capture kind and HTML getters exactly once', () => {
  const reads = { kind: 0, html: 0 }
  const part = {
    get kind() {
      reads.kind++
      return 'rich-text'
    },
    get html() {
      reads.html++
      return reads.html === 1 ? '<b>owned</b>' : '<i>changed</i>'
    },
  }
  const fragment = createClipboardFragment([part])
  assert.deepEqual(fragment.parts, [{ kind: 'rich-text', html: '<b>owned</b>' }])
  assert.deepEqual(reads, { kind: 1, html: 1 })
})

test('clipboard part kind cannot change between validation and dispatch', () => {
  let reads = 0
  const part = {
    get kind() { return ++reads === 1 ? 'unexpected' : 'block' },
    block: { type: 'paragraph', dataVersion: 2, data: { text: 'valid' } },
  }
  assert.throws(() => createClipboardFragment([part]), /part kind/)
  assert.equal(reads, 1)
})

test('clipboard fragment preparation never calls caller-owned Array.map', () => {
  const parts = [{ kind: 'rich-text', html: 'Safe' }]
  let calls = 0
  Object.defineProperty(parts, 'map', {
    value() { calls++; throw new Error('caller array map must not run') },
  })
  const result = createClipboardFragment(parts)
  assert.deepEqual(result.parts, [{ kind: 'rich-text', html: 'Safe' }])
  assert.equal(calls, 0)
})

test('clipboard block type must be an actual non-empty string, never coerced', () => {
  let coerced = 0
  const type = { toString() { coerced++; return 'paragraph' } }
  assert.throws(() => transferBlockFromRecord({
    type, dataVersion: 2, data: { text: 'Valid content' },
  }), /block type must be/)
  assert.equal(coerced, 0, 'invalid block type triggered user-owned coercion')
  for (const invalid of [0, false, null, '', [], {}]) {
    assert.throws(() => transferBlockFromRecord({
      type: invalid, dataVersion: 2, data: { text: 'Valid content' },
    }), /block type must be/)
  }
})

test('clipboard fragments reject invalid reported array lengths instead of creating empty fragments', () => {
  for (const length of [-1, 0.5, NaN, Infinity, '0', 0x100000000]) {
    const parts = new Proxy([{ kind: 'rich-text', html: 'Content' }], {
      get(target, key, receiver) {
        if (key === 'length') return length
        return Reflect.get(target, key, receiver)
      },
    })
    assert.throws(() => createClipboardFragment(parts), /valid array length/)
  }
})

test('clipboard part capture does not read an inherited entry after an earlier getter removed it', () => {
  const part = { kind: 'rich-text', html: 'Content' }
  const parts = [part, part]
  const prototype = Object.create(Array.prototype)
  Object.defineProperty(prototype, '1', { get() { throw new Error('inherited part read') } })
  Object.setPrototypeOf(parts, prototype)
  Object.defineProperty(parts, '0', { get() { delete parts[1]; return part } })
  assert.throws(() => createClipboardFragment(parts), /dense/)
})

test('each captured fragment part owns its nested payload independently of later caller reads', () => {
  const inline = { ref: { type: 'future-inline', dataVersion: 3, data: { labels: ['First'] } } }
  const record = { id: 'source', revision: 'old', type: 'future-block', dataVersion: 7,
    data: { fields: ['First'] }, tunes: { custom: { labels: ['First'] } }, inline }
  const first = { kind: 'block', block: record }
  const parts = [first, first, { kind: 'rich-text', html: '{{ref}}', inline }]
  Object.defineProperty(parts, '1', { get() {
    record.data.fields[0] = 'Second'
    record.tunes.custom.labels[0] = 'Second'
    inline.ref.data.labels[0] = 'Second'
    return first
  } })
  const expectedBlock = label => ({ type: 'future-block', dataVersion: 7,
    data: { fields: [label] }, tunes: { custom: { labels: [label] } },
    inline: { ref: { type: 'future-inline', dataVersion: 3, data: { labels: [label] } } } })
  const expected = { version: 2, parts: [
    { kind: 'block', block: expectedBlock('First') },
    { kind: 'block', block: expectedBlock('Second') },
    { kind: 'rich-text', html: '{{ref}}', inline: expectedBlock('Second').inline },
  ] }
  const fragment = createClipboardFragment(parts)
  record.data.fields.push('Caller edit')
  record.tunes.custom.labels.push('Caller tune')
  inline.ref.data.labels.push('Caller widget edit')
  assert.deepEqual(fragment, expected)
  fragment.parts[0].block.inline.ref.data.labels.push('Local edit')
  fragment.parts[1].block.data.fields.push('Local field edit')
  assert.deepEqual(fragment.parts[1].block.inline, expected.parts[1].block.inline)
  assert.deepEqual(fragment.parts[2], expected.parts[2])
  assert.deepEqual(record.data.fields, ['Second', 'Caller edit'])
  assert.deepEqual(inline.ref.data.labels, ['Second', 'Caller widget edit'])
})
