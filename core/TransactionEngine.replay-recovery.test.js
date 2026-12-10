import test from 'node:test'
import assert from 'node:assert/strict'
import { DocumentStore } from './DocumentStore.js'
import { HistoryStore } from './HistoryStore.js'
import { TransactionEngine } from './TransactionEngine.js'

const block = (id, text) => ({ id, type: 'paragraph', dataVersion: 2, data: { text } })
const document = blocks => ({ version: '2.0.0', blocks })
const range = (anchor, focus = anchor) => ({
  anchor: { blockId: 'a', fieldKey: 'text', offset: anchor },
  focus: { blockId: 'a', fieldKey: 'text', offset: focus },
})

for (const mode of ['compound', 'replace']) for (const action of ['undo', 'redo']) {
  test('failed ' + action + ' of ' + mode + ' restores the live selection and preserves both history branches', async () => {
    const a = block('a', 'Alpha'), b = block('b', 'Bravo'), c = block('c', 'Charlie')
    const seeded = block('a', 'Alpha seeded'), edited = block('a', 'Alpha edited')
    const x = block('x', 'Inserted'), tail = block('x', 'Tail edit')
    const initial = document([a, b, c]), before = document([seeded, b, c])
    const after = document([c, edited, x]), final = document([c, edited, tail])
    const forward = mode === 'replace' ? [{ kind: 'document.replace', before, after }] : [
      { kind: 'block.update', id: 'a', before: seeded, after: edited },
      { kind: 'block.remove', index: 1, block: b },
      { kind: 'block.insert', index: 1, block: x },
      { kind: 'block.move', id: 'c', from: 2, to: 0 },
    ]
    const inverse = mode === 'replace' ? [{ kind: 'document.replace', before: after, after: before }] : [
      { kind: 'block.move', id: 'c', from: 0, to: 2 },
      { kind: 'block.remove', index: 1, block: x },
      { kind: 'block.insert', index: 1, block: b },
      { kind: 'block.update', id: 'a', before: edited, after: seeded },
    ]
    const seedBefore = range(0), seedAfter = range(1)
    const historicalBefore = range(4, 3), historicalAfter = range(5, 6)
    const tailBefore = range(7), tailAfter = range(8)
    const seedRecord = { id: 1, origin: 'user', name: 'seed', selectionBefore: seedBefore, selectionAfter: seedAfter,
      changes: [{ kind: 'block.update', id: 'a', before: a, after: seeded }] }
    const mainRecord = { id: 2, origin: 'user', name: 'main', selectionBefore: historicalBefore, selectionAfter: historicalAfter, changes: forward }
    const tailRecord = { id: 3, origin: 'user', name: 'tail', selectionBefore: tailBefore, selectionAfter: tailAfter,
      changes: [{ kind: 'block.update', id: 'x', before: x, after: tail }] }

    const store = new DocumentStore(structuredClone(initial))
    const history = new HistoryStore()
    let visible = structuredClone(initial), active = range(0), fail = false
    const stages = [], restorations = [], events = []
    const original = new Error('Partially applied replay')
    const engine = new TransactionEngine({
      store, history,
      selection: {
        capture: () => structuredClone(active),
        restore(value, context) {
          restorations.push({ value: structuredClone(value), context,
            document: store.export(), visible: structuredClone(visible),
            revision: store.revision, generation: store.generation,
            undo: history.undoDepth, redo: history.redoDepth })
          active = structuredClone(value)
          return true
        },
      },
      projector: {
        prepare({ draft }) {
          const prior = structuredClone(visible), target = draft.export()
          stages.push('prepare')
          return {
            apply() {
              stages.push('apply')
              visible = target
              if (fail) { active = range(0); throw original }
            },
            recover() { stages.push('recover'); visible = prior; active = range(2) },
            discard() { stages.push('discard') },
            finalize() { stages.push('finalize') },
          }
        },
      },
      onCommit: event => events.push(event),
    })
    const execute = (record, operation) => engine.execute({
      origin: 'user', name: record.name,
      selectionBefore: structuredClone(record.selectionBefore),
      selectionAfter: () => structuredClone(record.selectionAfter),
    }, operation)
    execute(seedRecord, tx => tx.update('a', block('a', 'Alpha seeded')))
    execute(mainRecord, tx => {
      if (mode === 'replace') tx.replace(document([block('c', 'Charlie'), block('a', 'Alpha edited'), block('x', 'Inserted')]))
      else {
        tx.update('a', block('a', 'Alpha edited'))
        tx.remove('b')
        tx.insert(1, block('x', 'Inserted'))
        tx.move('c', 0)
      }
    })
    execute(tailRecord, tx => tx.update('x', block('x', 'Tail edit')))
    assert.deepEqual(store.export(), final)
    assert.equal(engine.undo(), true)
    await Promise.resolve()
    if (action === 'redo') {
      assert.equal(engine.undo(), true)
      await Promise.resolve()
    }

    const current = action === 'undo' ? after : before, next = action === 'undo' ? before : after
    const revision = action === 'undo' ? 4 : 5
    const generation = mode === 'replace' ? (action === 'undo' ? 2 : 3) : 1
    const undoDepth = action === 'undo' ? 2 : 1, redoDepth = 3 - undoDepth
    const undoRecord = action === 'undo' ? mainRecord : seedRecord
    const redoRecord = action === 'undo' ? tailRecord : mainRecord
    const liveBefore = range(2, 1)
    active = structuredClone(liveBefore)
    stages.length = restorations.length = events.length = 0

    const expectCurrent = () => {
      assert.deepEqual(store.export(), current)
      assert.deepEqual(visible, current)
      assert.equal(store.revision, revision)
      assert.equal(store.generation, generation)
      assert.equal(history.undoDepth, undoDepth)
      assert.equal(history.redoDepth, redoDepth)
      assert.deepEqual(history.peekUndo(), undoRecord)
      assert.deepEqual(history.peekRedo(), redoRecord)
      assert.equal(engine.phase, 'idle')
      assert.equal(engine.health, 'ready')
    }
    expectCurrent()
    fail = true
    assert.throws(() => engine[action](), error => error === original)
    expectCurrent()
    assert.deepEqual(stages, ['prepare', 'apply', 'recover', 'discard'])
    const recovered = { value: liveBefore, context: undefined, document: current, visible: current,
      revision, generation, undo: undoDepth, redo: redoDepth }
    assert.deepEqual(restorations, [recovered])
    assert.deepEqual(active, liveBefore)
    assert.deepEqual(events, [])
    await Promise.resolve()
    // A failed replay must not queue a historical selection restore.
    assert.deepEqual(restorations, [recovered])
    assert.deepEqual(active, liveBefore)
    expectCurrent()

    // Retry must consume the same complete action, with its original journal,
    // revision, generation and bookmark, rather than a partial failed draft.
    fail = false
    stages.length = restorations.length = 0
    assert.equal(engine[action](), true)
    const nextUndo = action === 'undo' ? 1 : 2
    const nextGeneration = generation + (mode === 'replace' ? 1 : 0)
    const historical = action === 'undo' ? historicalBefore : historicalAfter
    assert.deepEqual(store.export(), next)
    assert.deepEqual(visible, next)
    assert.equal(store.revision, revision + 1)
    assert.equal(store.generation, nextGeneration)
    assert.equal(history.undoDepth, nextUndo)
    assert.equal(history.redoDepth, 3 - nextUndo)
    assert.deepEqual(history.peekUndo(), action === 'undo' ? seedRecord : mainRecord)
    assert.deepEqual(history.peekRedo(), action === 'undo' ? mainRecord : tailRecord)
    assert.deepEqual(stages, ['prepare', 'apply', 'finalize'])
    const restored = { value: historical, context: { reason: 'history' }, document: next, visible: next,
      revision: revision + 1, generation: nextGeneration, undo: nextUndo, redo: 3 - nextUndo }
    assert.deepEqual(restorations, [restored])
    assert.deepEqual(events, [{
      sequence: revision + 1, origin: 'history', action, name: 'main',
      changes: action === 'undo' ? inverse : forward, history: { canUndo: true, canRedo: true },
    }])
    await Promise.resolve()
    assert.deepEqual(restorations, [restored, restored])
    assert.deepEqual(active, historical)
    engine.destroy()
  })
}
