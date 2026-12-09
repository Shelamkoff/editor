import test from 'node:test'
import assert from 'node:assert/strict'

import { DocumentStore } from './DocumentStore.js'

function block(id, text = id) {
  return { id, type: 'paragraph', dataVersion: 2, data: { text } }
}

test('DocumentStore owns detached canonical records and preserves order', () => {
  const source = {
    version: '2.0.0',
    blocks: [block('a'), block('b')],
  }
  const store = new DocumentStore(source)
  source.blocks[0].data.text = 'mutated'

  assert.deepEqual(store.list().map(item => item.id), ['a', 'b'])
  assert.equal(store.get('a').data.text, 'a')

  const exported = store.export()
  exported.blocks[0].data.text = 'consumer'
  assert.equal(store.get('a').data.text, 'a')
})

test('draft mutations do not affect committed state before swap', () => {
  const store = new DocumentStore({ version: '2.0.0', blocks: [block('a')] })
  const draft = store.createDraft()

  draft.update('a', { ...block('a'), data: { text: 'next' } })
  draft.insert(1, block('b'))

  assert.equal(store.get('a').data.text, 'a')
  assert.equal(store.get('b'), undefined)
  assert.equal(draft.get('a').data.text, 'next')
  assert.deepEqual(draft.list().map(item => item.id), ['a', 'b'])

  store.commit(draft)
  assert.equal(store.get('a').data.text, 'next')
  assert.deepEqual(store.list().map(item => item.id), ['a', 'b'])
})

test('draft emits reversible insert update move and remove changes', () => {
  const store = new DocumentStore({
    version: '2.0.0',
    blocks: [block('a'), block('b'), block('c')],
  })
  const draft = store.createDraft()

  draft.update('a', { ...block('a'), data: { text: 'A2' } })
  draft.insert(1, block('x'))
  draft.move('c', 0)
  draft.remove('b')

  assert.deepEqual(draft.changes.map(change => change.kind), [
    'block.update',
    'block.insert',
    'block.move',
    'block.remove',
  ])
  assert.deepEqual(draft.list().map(item => item.id), ['c', 'a', 'x'])

  const reverse = store.createDraftFrom(draft.export())
  reverse.applyChanges(draft.changes, 'backward')
  assert.deepEqual(reverse.export(), {
    version: '2.0.0',
    blocks: [block('a'), block('b'), block('c')],
  })

  reverse.applyChanges(draft.changes, 'forward')
  assert.deepEqual(reverse.export(), draft.export())
})

test('move uses final zero-based index and rejects invalid operations', () => {
  const store = new DocumentStore({ version: '2.0.0', blocks: [block('a'), block('b')] })
  const draft = store.createDraft()

  draft.move('a', 1)
  assert.deepEqual(draft.list().map(item => item.id), ['b', 'a'])

  assert.throws(() => draft.move('missing', 0), /Unknown block id: missing/)
  assert.throws(() => draft.move('a', -1), /Final block index is out of range/)
  assert.throws(() => draft.insert(3, block('x')), /Insert index is out of range/)
  assert.throws(() => draft.insert(0, block('a')), /Duplicate block id: a/)
})

test('whole-document replacement is one reversible change', () => {
  const store = new DocumentStore({ version: '2.0.0', blocks: [block('a')] })
  const draft = store.createDraft()

  draft.replace({ version: '2.0.0', blocks: [block('x'), block('y')] })

  assert.equal(draft.changes.length, 1)
  assert.equal(draft.changes[0].kind, 'document.replace')
  assert.deepEqual(draft.list().map(item => item.id), ['x', 'y'])

  draft.applyChanges(draft.changes, 'backward')
  assert.deepEqual(draft.list().map(item => item.id), ['a'])
})


test('unchanged canonical records retain identity across draft commit', () => {
  const store = new DocumentStore({
    version: '2.0.0',
    blocks: [block('a'), block('b'), block('c')],
  })
  const aBefore = store.peek('a')
  const cBefore = store.peek('c')
  const draft = store.createDraft()

  draft.update('b', block('b', 'changed'))
  store.commit(draft)

  assert.equal(store.peek('a'), aBefore)
  assert.equal(store.peek('c'), cBefore)
  assert.notEqual(store.peek('b'), undefined)
  assert.ok(Object.isFrozen(store.peek('a')))
  assert.ok(Object.isFrozen(store.peek('a').data))
})

test('prepared store commit is inert until commit and advances revision monotonically', () => {
  const store = new DocumentStore({ version: '2.0.0', blocks: [block('a')] })
  const draft = store.createDraft()
  draft.update('a', block('a', 'next'))
  const prepared = store.prepareCommit(draft)

  assert.equal(store.revision, 0)
  assert.equal(store.generation, 1)
  assert.equal(store.get('a').data.text, 'a')
  assert.equal(prepared.revision, 1)
  prepared.commit()
  assert.equal(store.revision, 1)
  assert.equal(store.get('a').data.text, 'next')

  const replacement = store.createDraft()
  replacement.replace({ version: '2.0.0', blocks: [block('b')] })
  store.commit(replacement, { newGeneration: true })
  assert.equal(store.revision, 2)
  assert.equal(store.generation, 2)
})


test('metadata queries do not read block payloads on a 1000-block document', () => {
  const blocks = Array.from({ length: 1000 }, (_, index) => ({
    id: `block-${index}`,
    type: 'table',
    dataVersion: 2,
    data: {
      rows: Array.from({ length: 8 }, (__, row) => ({
        id: `r-${index}-${row}`,
        cells: Array.from({ length: 8 }, (___, column) => ({
          id: `c-${index}-${row}-${column}`,
          text: 'x'.repeat(64),
        })),
      })),
    },
  }))
  const store = new DocumentStore({ version: '2.0.0', blocks })

  const originalGet = Map.prototype.get
  let result
  try {
    Map.prototype.get = function forbiddenPayloadRead() {
      throw new Error('metadata query read a block record')
    }
    result = {
      size: store.size,
      has: store.has('block-999'),
      missing: store.has('missing'),
      first: store.idAt(0),
      last: store.idAt(999),
      invalidLow: store.idAt(-1),
      invalidHigh: store.idAt(1000),
      index: store.indexOf('block-777'),
      missingIndex: store.indexOf('missing'),
      ids: store.ids(),
    }
  } finally {
    Map.prototype.get = originalGet
  }

  assert.equal(result.size, 1000)
  assert.equal(result.has, true)
  assert.equal(result.missing, false)
  assert.equal(result.first, 'block-0')
  assert.equal(result.last, 'block-999')
  assert.equal(result.invalidLow, undefined)
  assert.equal(result.invalidHigh, undefined)
  assert.equal(result.index, 777)
  assert.equal(result.missingIndex, -1)
  assert.equal(result.ids.length, 1000)
  assert.equal(result.ids[500], 'block-500')
})

test('peek is an internal frozen identity while detached snapshot APIs remain isolated', () => {
  const store = new DocumentStore({ version: '2.0.0', blocks: [block('a')] })
  const canonical = store.peek('a')
  assert.ok(canonical)
  assert.ok(Object.isFrozen(canonical))
  assert.ok(Object.isFrozen(canonical.data))
  assert.equal(store.peek('a'), canonical)

  const detached = store.get('a')
  assert.notEqual(detached, canonical)
  detached.data.text = 'consumer'
  assert.equal(store.peek('a').data.text, 'a')

  const listed = store.list()
  listed[0].data.text = 'consumer-list'
  assert.equal(store.peek('a').data.text, 'a')
})
test('semantically identical block updates leave a draft unchanged', () => {
  const source = {
    id: 'a', type: 'paragraph', dataVersion: 2,
    data: { text: 'stable', nested: { first: 1, second: 2 } },
  }
  const store = new DocumentStore({ version: '2.0.0', blocks: [source] })
  const current = store.peek('a')
  const draft = store.createDraft()
  draft.update('a', {
    data: { nested: { second: 2, first: 1 }, text: 'stable' },
    type: 'paragraph', dataVersion: 2, id: 'a',
  })
  assert.deepEqual(draft.changes, [],
    'semantically equal JSON manufactured a block.update and an Undo step')
  assert.equal(draft.peek('a'), current,
    'an equal update unnecessarily replaced the canonical frozen record')
  draft.update('a', {
    ...source, data: { ...source.data, text: 'edited' },
  })
  assert.deepEqual(draft.changes.map(change => change.kind), ['block.update'])
  assert.equal(draft.changes[0].before.data.text, 'stable')
  assert.equal(draft.changes[0].after.data.text, 'edited')
})


test('a stale prepared document commit cannot replace a newer canonical revision', () => {
  const store = new DocumentStore({ version: '2.0.0', blocks: [block('a', 'base')] })
  const staleDraft = store.createDraft()
  staleDraft.update('a', block('a', 'stale'))
  const stale = store.prepareCommit(staleDraft)

  const freshDraft = store.createDraft()
  freshDraft.update('a', block('a', 'fresh'))
  const fresh = store.prepareCommit(freshDraft)
  fresh.commit()

  const preserved = store.export()
  assert.throws(() => stale.commit(), /stale/i)
  assert.deepEqual(store.export(), preserved)
  assert.equal(store.revision, 1)
  assert.equal(store.generation, 1)
  assert.doesNotThrow(() => fresh.commit(), 'retrying a successful plan must remain idempotent')
  assert.deepEqual(store.export(), preserved)
})

test('a draft created before a later commit cannot prepare against the newer revision', () => {
  const store = new DocumentStore({ version: '2.0.0', blocks: [block('a', 'base')] })
  const staleDraft = store.createDraft()
  staleDraft.update('a', block('a', 'stale'))

  const replacement = store.createDraft()
  replacement.replace({ version: '2.0.0', blocks: [block('b', 'replacement')] })
  store.commit(replacement, { newGeneration: true })
  const preserved = store.export()

  assert.throws(() => store.prepareCommit(staleDraft), /stale/i)
  assert.deepEqual(store.export(), preserved)
  assert.equal(store.revision, 1)
  assert.equal(store.generation, 2)
})

test('a stale prepared replacement cannot rewind the generation after a successor', () => {
  const store = new DocumentStore({ version: '2.0.0', blocks: [block('a', 'base')] })
  const staleDraft = store.createDraft()
  staleDraft.replace({ version: '2.0.0', blocks: [block('old', 'old')] })
  const stale = store.prepareCommit(staleDraft, { newGeneration: true })

  const freshDraft = store.createDraft()
  freshDraft.replace({ version: '2.0.0', blocks: [block('new', 'new')] })
  store.commit(freshDraft, { newGeneration: true })
  const nextDraft = store.createDraft()
  nextDraft.update('new', block('new', 'latest'))
  store.commit(nextDraft)
  const preserved = store.export()

  assert.throws(() => stale.commit(), /stale/i)
  assert.deepEqual(store.export(), preserved)
  assert.equal(store.revision, 2)
  assert.equal(store.generation, 2)
})


test('a reentrant commit during draft snapshot preparation invalidates the outer plan', () => {
  const store = new DocumentStore({ version: '2.0.0', blocks: [block('a', 'base')] })
  const outer = store.createDraft()
  outer.update('a', block('a', 'outer'))
  const successor = store.createDraft()
  successor.update('a', block('a', 'successor'))

  const originalPreparedState = outer.preparedState.bind(outer)
  outer.preparedState = (...args) => {
    store.commit(successor)
    return originalPreparedState(...args)
  }

  assert.throws(() => store.prepareCommit(outer), /stale/i)
  assert.equal(store.get('a').data.text, 'successor')
  assert.equal(store.revision, 1)
})

test('a reentrant commit during external document cloning revokes the incoming draft', () => {
  const store = new DocumentStore({ version: '2.0.0', blocks: [block('a', 'base')] })
  const successor = store.createDraft()
  successor.update('a', block('a', 'successor'))
  let reads = 0
  const external = {
    get version() {
      reads++
      store.commit(successor)
      return '2.0.0'
    },
    blocks: [block('outside', 'outside')],
  }

  const incoming = store.createDraftFrom(external)
  assert.equal(reads, 1)
  assert.throws(() => store.prepareCommit(incoming), /stale/i)
  assert.equal(store.get('a').data.text, 'successor')
  assert.equal(store.revision, 1)
})


test('terminal store disposal releases canonical records and revokes pending plans without authoring', () => {
  const store = new DocumentStore({ version: '2.0.0', blocks: [block('a', 'base')] })
  const draft = store.createDraft()
  draft.update('a', block('a', 'pending'))
  const prepared = store.prepareCommit(draft)
  const revision = store.revision
  store.destroy()
  store.destroy()
  assert.deepEqual(store.export().blocks, [])
  assert.equal(store.revision, revision)
  assert.throws(() => store.createDraft(), /destroyed/)
  assert.throws(() => store.prepareCommit(draft), /destroyed/)
  assert.throws(() => prepared.commit(), /destroyed/)
  assert.equal(store.peek('a'), undefined)
})

// A journal may be replayed against a different revision. Refuse an invalid
// individual transition before touching the draft; a failed composite replay
// is abandoned by the transaction engine rather than committed to the store.
for (const [name, change, direction, message] of [
  ['unsupported direction', { kind: 'block.update', id: 'a', before: block('a'), after: block('a', 'Edited') }, 'sideways', /direction must be forward or backward/],
  ['wrong removal index', { kind: 'block.remove', index: 0, block: block('b') }, 'forward', /Replay block index mismatch/],
  ['wrong inverse insertion index', { kind: 'block.insert', index: 0, block: block('b') }, 'backward', /Replay block index mismatch/],
  ['changed identity', { kind: 'block.update', id: 'a', before: block('a'), after: block('different') }, 'forward', /Replay update cannot change block id/],
  ['unknown update target', { kind: 'block.update', id: 'missing', before: block('missing'), after: block('missing', 'Edited') }, 'forward', /Unknown block id during replay/],
  ['invalid final index', { kind: 'block.move', id: 'a', from: 0, to: 2 }, 'forward', /Replay move index is out of range/],
  ['invalid insertion index', { kind: 'block.insert', index: 3, block: block('new') }, 'forward', /Replay insert index is out of range/],
]) {
  test(`invalid journal transition (${name}) leaves the draft and canonical document untouched`, () => {
    const before = { version: '2.0.0', blocks: [block('a'), block('b')] }
    const store = new DocumentStore(before)
    const draft = store.createDraft()
    assert.throws(() => draft.applyChanges([change], direction), message)
    assert.deepEqual(draft.export(), before)
    assert.deepEqual(draft.changes, [])
    assert.deepEqual(store.export(), before)
    assert.equal(store.revision, 0)
    // Positive control: this exact draft still accepts a valid authored replay.
    draft.applyChanges([{ kind: 'block.update', id: 'a', before: block('a'), after: block('a', 'Accepted') }], 'forward')
    assert.deepEqual(draft.export(), { version: '2.0.0', blocks: [block('a', 'Accepted'), block('b')] })
    assert.deepEqual(store.export(), before)
  })
}

test('only a current store-owned draft can publish a journal', () => {
  const before = { version: '2.0.0', blocks: [block('a')] }
  const store = new DocumentStore(before), other = new DocumentStore(before)
  const stale = store.createDraft(), foreign = other.createDraft(), current = store.createDraft()
  stale.update('a', block('a', 'Stale'))
  foreign.update('a', block('a', 'Foreign'))
  current.update('a', block('a', 'Accepted'))
  assert.deepEqual(store.captureJournal(current), [
    { kind: 'block.update', id: 'a', before: block('a'), after: block('a', 'Accepted') },
  ])
  assert.throws(() => store.captureJournal(foreign), /owner|another store/i)
  store.commit(current)
  assert.throws(() => store.captureJournal(stale), /stale/i)
  assert.deepEqual(store.export(), { version: '2.0.0', blocks: [block('a', 'Accepted')] })
  assert.deepEqual(other.export(), before)
  assert.equal(store.revision, 1)
})
