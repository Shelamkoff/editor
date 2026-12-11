import test from 'node:test'
import assert from 'node:assert/strict'
import { DocumentStore } from './DocumentStore.js'
import { PersistentBlockMap } from './PersistentBlockMap.js'

const block = (id, text = id) => ({ id, type: 'paragraph', dataVersion: 2, data: { text } })
const document = () => ({ version: '2.0.0', blocks: [block('a'), block('b'), block('c')] })

test('independent drafts retain their canonical snapshot after another draft commits', () => {
  const store = new DocumentStore(document())
  const first = store.createDraft(), second = store.createDraft()
  first.update('a', block('a', 'first'))
  store.commit(first)
  assert.equal(store.get('a').data.text, 'first')
  assert.equal(second.get('a').data.text, 'a')
  second.update('b', block('b', 'second'))
  assert.equal(store.get('b').data.text, 'b')
})

test('prepared commit cannot be changed by later mutations to the same draft', () => {
  const store = new DocumentStore(document()), draft = store.createDraft()
  draft.update('a', block('a', 'committed'))
  const prepared = store.prepareCommit(draft)
  draft.update('a', block('a', 'later'))
  draft.move('c', 0)
  draft.insert(1, block('d'))
  prepared.commit()
  assert.deepEqual(store.ids(), ['a', 'b', 'c'])
  assert.equal(store.get('a').data.text, 'committed')
  assert.equal(store.has('d'), false)
})

test('public snapshotState continues returning detached mutable containers', () => {
  const store = new DocumentStore(document()), draft = store.createDraft()
  const detached = draft.snapshotState(store)
  detached.order.reverse()
  detached.blocks.set('a', Object.freeze(block('a', 'injected')))
  assert.deepEqual(store.ids(), ['a', 'b', 'c'])
  assert.deepEqual(draft.ids(), ['a', 'b', 'c'])
  assert.equal(store.get('a').data.text, 'a')
})

test('immutable block index keeps its records through ordered updates and deletions', () => {
  let index = new PersistentBlockMap()
  const previous = index
  for (let i = 0; i < 20000; i++) index = index.withSet('key-' + String(i).padStart(6, '0'), i)
  assert.equal(previous.get('key-000001'), undefined)
  for (let i = 0; i < 20000; i++) assert.equal(index.get('key-' + String(i).padStart(6, '0')), i)
  const beforeDeletes = index
  for (let i = 0; i < 20000; i += 2) index = index.withDelete('key-' + String(i).padStart(6, '0'))
  for (let i = 0; i < 20000; i++) assert.equal(index.has('key-' + String(i).padStart(6, '0')), i % 2 === 1)
  assert.equal(beforeDeletes.get('key-000002'), 2)
  assert.equal([...index].length, 10000)
})

test('persistent index agrees with a mutable oracle while preserving earlier owners', () => {
  // Deterministic keys and updates cover AVL rotations, replacement, missing
  // deletions, long-lived snapshots and the iteration order used by exports.
  for (let seed = 1; seed <= 5; seed++) {
    let state = seed >>> 0
    const random = () => {
      state ^= state << 13
      state ^= state >>> 17
      state ^= state << 5
      return state >>> 0
    }
    let index = new PersistentBlockMap()
    const reference = new Map()
    const snapshots = []
    for (let step = 0; step < 10000; step++) {
      const key = 'key-' + (random() % 1400)
      const previous = index
      const previousValue = previous.get(key)
      if (random() % 4 === 0) {
        index = index.withDelete(key)
        reference.delete(key)
      } else {
        const value = random()
        index = index.withSet(key, value)
        reference.set(key, value)
      }
      assert.equal(previous.get(key), previousValue, 'prior snapshot is immutable')
      if (step % 1000 === 0) snapshots.push({
        index,
        entries: [...reference.entries()],
      })
      if (step % 250 === 0) {
        assert.deepEqual([...index], [...reference.entries()].sort(([a], [b]) => a.localeCompare(b)))
      }
    }
    for (const snapshot of snapshots) {
      assert.deepEqual([...snapshot.index],
        snapshot.entries.sort(([a], [b]) => a.localeCompare(b)))
    }
  }
})

test('index keeps exact string keys, independent branches and detached iteration entries', () => {
  const keys = ['é', '', 'A', '__proto__', 'constructor', 'a', 'a\u0000', 'a\u0301', 'e\u0301', '🙂', '10', '2']
  const entries = keys.map((key, index) => [key, Object.freeze({ index })])
  const original = PersistentBlockMap.fromEntries(entries)
  const expected = [...keys].sort().map(key => entries.find(entry => entry[0] === key))
  assert.deepEqual([...original], expected)
  const iteration = original[Symbol.iterator]()
  const first = iteration.next().value
  assert.equal(first[0], '')
  first[0] = 'caller-owned pair'
  first[1] = 'caller-owned value'
  const replacement = Object.freeze({ index: 99 })
  const left = original.withDelete('constructor').withSet('é', replacement)
  const right = original.withDelete('é').withSet('new', replacement)
  assert.deepEqual([...original], expected)
  assert.deepEqual([...iteration], expected.slice(1))
  assert.deepEqual([...left], expected.filter(([key]) => key !== 'constructor').map(entry => entry[0] === 'é' ? ['é', replacement] : entry))
  assert.deepEqual([...right], [...expected.filter(([key]) => key !== 'é'), ['new', replacement]].sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0))
  for (const [key, value] of entries) assert.equal(original.get(key), value)
  assert.equal(left.get('é'), replacement)
  assert.equal(right.has('é'), false)
  assert.equal(left.has('new'), false)
  assert.equal(right.get('new'), replacement)
})

test('nonstring lookups and deletions never coerce keys and cannot change a string-keyed index', () => {
  const value = Object.freeze({ text: 'one' })
  const original = PersistentBlockMap.fromEntries([['1', value]])
  let coercions = 0
  const object = { [Symbol.toPrimitive]() { coercions++; return '1' } }
  for (const key of [1, null, undefined, object, Symbol('1')]) {
    assert.equal(original.get(key), undefined)
    assert.equal(original.has(key), false)
    assert.deepEqual([...original.withDelete(key)], [['1', value]])
    assert.throws(() => original.withSet(key, value), /id must be a string/)
  }
  assert.equal(coercions, 0)
  assert.equal(original.get('1'), value)
})
