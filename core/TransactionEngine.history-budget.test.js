import test from 'node:test'
import assert from 'node:assert/strict'
import { DocumentStore } from './DocumentStore.js'
import { HistoryStore } from './HistoryStore.js'
import { TransactionEngine } from './TransactionEngine.js'

const block = (id, text = id) => ({ id, type: 'paragraph', dataVersion: 1, data: { text } })
const bookmark = offset => ({
  anchor: { blockId: 'a', fieldKey: 'text', offset },
  focus: { blockId: 'a', fieldKey: 'text', offset },
})

function fixture(maxBytes = 1) {
  const store = new DocumentStore({ version: '2.0.0', blocks: [block('a'), block('b')] })
  const history = new HistoryStore({ maxBytes })
  const flags = { failApply: false }
  const recovered = []
  const restored = []
  const events = []
  const engine = new TransactionEngine({
    store, history,
    selection: { capture: () => bookmark(1), restore: value => restored.push(value) },
    projector: {
      prepare() {
        return {
          apply() { if (flags.failApply) throw new Error('projection failed') },
          recover() { recovered.push(true) },
          finalize() {}, discard() {},
        }
      },
    },
    onCommit: event => events.push(event),
  })
  const edit = text => engine.execute({ origin: 'external', name: 'block.update' },
    tx => tx.update('a', block('a', text)))
  return { store, history, engine, flags, recovered, restored, events, edit }
}

test('an oversized semantic action keeps all blocks and selection through real history replay', () => {
  const h = fixture()
  const initial = { version: '2.0.0', blocks: [block('a'), block('b')] }
  const before = { version: '2.0.0', blocks: [block('a', 'earlier'), block('b')] }
  const after = { version: '2.0.0', blocks: [
    block('a', 'Большой текст 🦎'.repeat(100)),
    { ...block('b', 'Sibling'), inline: JSON.parse('{"__proto__":{"type":"opaque","dataVersion":9,"data":{"kept":true}}}') },
    block('c', 'Inserted'),
  ] }
  // Expected documents and journals are independent of the command inputs
  // and of the snapshots exported by the system under test.
  const forward = [
    { kind: 'block.update', id: 'a', before: before.blocks[0], after: after.blocks[0] },
    { kind: 'block.update', id: 'b', before: before.blocks[1], after: after.blocks[1] },
    { kind: 'block.insert', index: 2, block: after.blocks[2] },
  ]
  const backward = [
    { kind: 'block.remove', index: 2, block: after.blocks[2] },
    { kind: 'block.update', id: 'b', before: after.blocks[1], after: before.blocks[1] },
    { kind: 'block.update', id: 'a', before: after.blocks[0], after: before.blocks[0] },
  ]
  const retained = { id: 2, origin: 'user', name: 'compound', changes: forward,
    selectionBefore: bookmark(1), selectionAfter: bookmark(7) }

  assert.deepEqual(h.store.export(), initial)
  h.edit('earlier')
  assert.deepEqual(h.store.export(), before)
  h.engine.execute({ origin: 'user', name: 'compound', selectionAfter: () => bookmark(7) }, tx => {
    tx.update('a', block('a', 'Большой текст 🦎'.repeat(100)))
    tx.update('b', { ...block('b', 'Sibling'), inline: JSON.parse('{"__proto__":{"type":"opaque","dataVersion":9,"data":{"kept":true}}}') })
    tx.insert(2, block('c', 'Inserted'))
  })
  assert.deepEqual(h.store.export(), after)
  assert.equal(h.history.undoDepth, 1)
  assert.equal(h.history.redoDepth, 0)
  assert.deepEqual(h.history.peekUndo(), retained)

  assert.equal(h.engine.undo(), true)
  assert.deepEqual(h.store.export(), before)
  assert.deepEqual(h.restored.at(-1), bookmark(1))
  assert.equal(h.history.canUndo, false)
  assert.equal(h.history.redoDepth, 1)
  assert.deepEqual(h.history.peekRedo(), retained)
  assert.equal(h.engine.undo(), false)

  assert.equal(h.engine.redo(), true)
  assert.deepEqual(h.store.export(), after)
  assert.deepEqual(h.restored.at(-1), bookmark(7))
  assert.equal(h.history.undoDepth, 1)
  assert.equal(h.history.redoDepth, 0)
  assert.deepEqual(h.history.peekUndo(), retained)
  assert.equal(h.engine.redo(), false)
  assert.deepEqual(h.events, [
    { sequence: 1, origin: 'external', action: 'commit', name: 'block.update',
      changes: [{ kind: 'block.update', id: 'a', before: initial.blocks[0], after: before.blocks[0] }],
      history: { canUndo: true, canRedo: false } },
    { sequence: 2, origin: 'user', action: 'commit', name: 'compound',
      changes: forward, history: { canUndo: true, canRedo: false } },
    { sequence: 3, origin: 'history', action: 'undo', name: 'compound',
      changes: backward, history: { canUndo: false, canRedo: true } },
    { sequence: 4, origin: 'history', action: 'redo', name: 'compound',
      changes: forward, history: { canUndo: true, canRedo: false } },
  ])
})

test('failed projection cannot replace or evict the last accepted undo action', () => {
  const h = fixture()
  h.edit('accepted')
  const previous = h.history.peekUndo()
  const revision = h.store.revision
  h.flags.failApply = true
  assert.throws(() => h.edit('rejected'.repeat(10000)), /projection failed/)
  assert.equal(h.store.revision, revision)
  assert.equal(h.store.get('a').data.text, 'accepted')
  assert.deepEqual(h.history.peekUndo(), previous)
  assert.equal(h.events.length, 1)
  assert.equal(h.recovered.length, 1)
  h.flags.failApply = false
  assert.equal(h.engine.undo(), true)
  assert.equal(h.store.get('a').data.text, 'a')
})

test('failed byte capture after projection recovers without changing the model or either history cursor', t => {
  const h = fixture(4096)
  h.edit('first')
  h.edit('second')
  h.engine.undo()
  const before = h.store.export()
  const undo = h.history.peekUndo(), redo = h.history.peekRedo()
  const revision = h.store.revision
  const encode = t.mock.method(TextEncoder.prototype, 'encode', () => { throw new Error('byte capture failed') })
  try {
    assert.throws(() => h.edit('rejected'.repeat(10000)), /byte capture failed/)
  } finally { encode.mock.restore() }
  assert.deepEqual(h.store.export(), before)
  assert.equal(h.store.revision, revision)
  assert.deepEqual(h.history.peekUndo(), undo)
  assert.deepEqual(h.history.peekRedo(), redo)
  assert.equal(h.recovered.length, 1)
  assert.equal(h.engine.redo(), true)
  assert.equal(h.store.get('a').data.text, 'second')
})

test('a canonical no-op does not measure, evict or discard the accepted redo branch', t => {
  const h = fixture(4096)
  h.edit('first')
  h.edit('second')
  h.engine.undo()
  const undo = h.history.peekUndo(), redo = h.history.peekRedo()
  const revision = h.store.revision
  const encode = t.mock.method(TextEncoder.prototype, 'encode', () => { throw new Error('no-op byte traversal') })
  try { h.edit('first') } finally { encode.mock.restore() }
  assert.equal(h.store.revision, revision)
  assert.deepEqual(h.history.peekUndo(), undo)
  assert.deepEqual(h.history.peekRedo(), redo)
  assert.equal(h.events.length, 3)
  assert.equal(h.engine.redo(), true)
  assert.equal(h.store.get('a').data.text, 'second')
})

test('an aborted compound edit preserves the previous whole action and accounting', () => {
  const h = fixture()
  h.edit('accepted')
  const previous = h.history.peekUndo()
  assert.throws(() => h.engine.execute({ origin: 'user', name: 'aborted' }, tx => {
    tx.update('a', block('a', 'large'.repeat(10000)))
    tx.remove('b')
    throw new Error('abort compound')
  }), /abort compound/)
  assert.deepEqual(h.history.peekUndo(), previous)
  assert.equal(h.store.get('a').data.text, 'accepted')
  assert.ok(h.store.get('b'))
  assert.equal(h.engine.undo(), true)
  assert.equal(h.store.get('a').data.text, 'a')
})

test('maximum-depth records remain serializable through transaction, replacement and Undo/Redo envelopes', () => {
  const h = fixture(1_000_000)
  const nested = count => {
    let value = 'leaf'
    for (let i = 0; i < count; i++) value = { child: value }
    return value
  }
  const accepted = { ...block('a'), data: nested(255) }
  h.engine.execute({ origin: 'external', name: 'block.update' }, tx => tx.update('a', accepted))
  assert.equal(h.history.undoDepth, 1)
  assert.doesNotThrow(() => JSON.stringify(h.store.export()))
  const revision = h.store.revision
  assert.throws(() => h.engine.execute({ origin: 'external', name: 'block.update' }, tx =>
    tx.update('a', { ...accepted, data: nested(256) })), /maximum JSON nesting depth/)
  assert.equal(h.engine.phase, 'idle')
  assert.equal(h.store.revision, revision)
  assert.equal(h.history.undoDepth, 1)
  assert.equal(h.engine.undo(), true)
  assert.equal(h.store.get('a').data.text, 'a')
  assert.equal(h.engine.redo(), true)
  assert.deepEqual(h.store.get('a'), accepted)
  h.engine.execute({ origin: 'external', name: 'replace' }, tx =>
    tx.replace({ version: '2.0.0', blocks: [block('c')] }))
  assert.equal(h.engine.undo(), true)
  assert.deepEqual(h.store.get('a'), accepted)
  assert.equal(h.engine.redo(), true)
  assert.deepEqual(h.store.ids(), ['c'])
})
