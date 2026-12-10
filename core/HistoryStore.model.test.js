import test from 'node:test'
import assert from 'node:assert/strict'
import { DocumentStore } from './DocumentStore.js'
import { HistoryStore } from './HistoryStore.js'
import { TransactionEngine } from './TransactionEngine.js'

const copy = value => structuredClone(value)
const block = (id, text = id) => ({ id, type: 'paragraph', dataVersion: 2, data: { text } })

function random(seed) {
  let state = seed >>> 0
  return max => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0
    // LCG low bits are correlated (the lowest bit alternates on every draw).
    // Map the full state into the range so action choices and groups vary.
    return Math.floor(state / 0x100000000 * max)
  }
}

// Derive the expected event from the independent document snapshots and the
// generated command, not from a production change record or replay helper.
function expectedChange(kind, id, before, after) {
  const from = before.blocks.findIndex(block => block.id === id)
  const to = after.blocks.findIndex(block => block.id === id)
  switch (kind) {
    case 'block.insert': return { kind, index: to, block: after.blocks[to] }
    case 'block.remove': return { kind, index: from, block: before.blocks[from] }
    case 'block.update': return { kind, id, before: before.blocks[from], after: after.blocks[to] }
    case 'block.move': return { kind, id, from, to }
    case 'document.replace': return { kind, before, after }
    default: throw new Error(`Unknown oracle operation ${kind}`)
  }
}

// The oracle retains whole before/after documents; it does not replay or
// inspect production change records, drafts, AVL nodes or history internals.
for (const seed of [1, 7, 19, 41, 97, 257, 1021, 65537]) {
  test(`document/history matches a snapshot oracle across 2500 mixed actions, seed ${seed}`, () => {
    const next = random(seed)
    const limit = 1 + next(12)
    let expected = { version: '2.0.0', blocks: [block('a'), block('b'), block('__proto__')] }
    let undo = [], redo = [], gesture = 0, revision = 0, generation = 1
    const initial = copy(expected)
    const store = new DocumentStore(initial)
    assert.deepEqual(initial, expected, 'initialization must not mutate caller data')
    assert.deepEqual(store.export(), expected, 'initial document must match the independent oracle')
    const history = new HistoryStore({ maxStack: limit })
    let failProjection = false
    const published = []
    const engine = new TransactionEngine({ store, history, onCommit(event) {
      published.push({ event, document: store.export(), revision: store.revision,
        history: { canUndo: history.canUndo, canRedo: history.canRedo } })
    }, projector: {
      prepare() {
        return {
          apply() { if (failProjection) throw new Error('controlled projection failure') },
          recover() {}, finalize() {}, discard() {},
        }
      },
    } })
    const retained = []
    let completedRedo = 0

    for (let step = 0; step < 2500; step++) {
      const operation = next(12)
      const label = `seed=${seed}, step=${step}, op=${operation}`
      published.length = 0
      let expectedEvent = null
      if (step % 113 === 0) {
        const snapshot = store.createDraft()
        retained.push({ snapshot, value: copy(expected) })
      }

      if (operation === 0 || operation === 1) {
        const direction = operation === 0 ? 'undo' : 'redo'
        const source = direction === 'undo' ? undo : redo
        const entry = source.at(-1)
        failProjection = Boolean(entry) && next(11) === 0
        if (failProjection) {
          assert.throws(() => engine[direction](), /controlled projection failure/, label)
        } else {
          assert.equal(engine[direction](), Boolean(entry), label)
          if (entry) {
            if (direction === 'redo') completedRedo++
            source.pop()
            ;(direction === 'undo' ? redo : undo).push(entry)
            const prior = expected
            expected = copy(direction === 'undo' ? entry.before : entry.after)
            const inverseKind = entry.kind === 'block.insert' ? 'block.remove'
              : entry.kind === 'block.remove' ? 'block.insert' : entry.kind
            expectedEvent = { action: direction, origin: 'history', name: entry.typing ? 'native-input' : 'structural',
              changes: [expectedChange(direction === 'undo' ? inverseKind : entry.kind, entry.affectedId, prior, expected)] }
            gesture++
            revision++
            if (entry.replacement) generation++
          }
        }
        failProjection = false
      } else if (operation === 2) {
        // A read/preparation alone must not change the committed gesture.
        history.prepareReplay(next(2) ? 'undo' : 'redo')
      } else if (operation === 3) {
        engine.clearHistory()
        undo = []; redo = []; gesture++
      } else {
        const before = copy(expected)
        const after = copy(before)
        const index = after.blocks.length ? next(after.blocks.length) : 0
        const target = after.blocks[index]
        const group = `input:${next(2)}`
        const typing = operation >= 8 && Boolean(target)
        let execute, kind, affectedId = target?.id, replacement = false
        if (typing) {
          const text = `${target.data.text.slice(-40)}|${seed}:${step}`
          after.blocks[index] = { ...target, data: { text } }
          kind = 'block.update'
          execute = tx => tx.update(target.id, after.blocks[index])
        } else if (operation === 4 || !target) {
          const at = next(after.blocks.length + 1)
          const item = block(`new:${seed}:${step}`)
          after.blocks.splice(at, 0, item)
          kind = 'block.insert'
          affectedId = item.id
          execute = tx => tx.insert(at, item)
        } else if (operation === 5) {
          after.blocks.splice(index, 1)
          kind = 'block.remove'
          execute = tx => tx.remove(target.id)
        } else if (operation === 6 && after.blocks.length > 1) {
          const to = (index + 1 + next(after.blocks.length - 1)) % after.blocks.length
          after.blocks.splice(index, 1)
          after.blocks.splice(to, 0, target)
          kind = 'block.move'
          execute = tx => tx.move(target.id, to)
        } else {
          after.blocks = [block(`replaced:${seed}:${step}`, 'replacement')]
          replacement = true
          kind = 'document.replace'
          execute = tx => tx.replace(after)
        }
        const name = typing ? 'native-input' : 'structural'
        const metadata = {
          origin: typing ? 'native-input' : 'external', name,
          coalesce: typing, historyGroup: group,
        }
        // Capture the oracle's intended value before any production command can
        // observe its input. The after object is intentionally also the source
        // of command arguments, so verify that successful and rejected commands
        // leave those arguments intact rather than letting them rewrite the oracle.
        const plannedAfter = copy(after)
        failProjection = next(13) === 0
        if (failProjection) {
          assert.throws(() => engine.execute(metadata, execute), /controlled projection failure/, label)
        } else {
          engine.execute(metadata, execute)
          const last = undo.at(-1)
          // Only a contiguous typing gesture can replace its last snapshot.
          // A successful cursor move starts a new gesture, irrespective of
          // the input controller's still-cached group string.
          if (typing && last?.typing && last.gesture === gesture
            && last.target === target.id && last.group === group) {
            last.after = copy(plannedAfter)
          } else {
            undo.push({ before, after: copy(plannedAfter), gesture, group,
              typing, target: target?.id, replacement, kind, affectedId })
            if (undo.length > limit) undo.shift()
          }
          redo = []
          expected = plannedAfter
          expectedEvent = { action: 'commit', origin: typing ? 'native-input' : 'external', name,
            changes: [expectedChange(kind, affectedId, before, plannedAfter)] }
          revision++
          if (replacement) generation++
        }
        failProjection = false
        assert.deepEqual(after, plannedAfter, `${label}: command mutated its caller data`)
      }
      assert.deepEqual(store.export(), expected, label)
      assert.equal(engine.canUndo, undo.length > 0, label)
      assert.equal(engine.canRedo, redo.length > 0, label)
      assert.equal(history.undoDepth, undo.length, label)
      assert.equal(history.redoDepth, redo.length, label)
      assert.equal(store.revision, revision, label)
      assert.equal(store.generation, generation, label)
      assert.equal(engine.phase, 'idle', label)
      assert.equal(engine.health, 'ready', label)
      const historyFlags = { canUndo: undo.length > 0, canRedo: redo.length > 0 }
      assert.deepEqual(published, expectedEvent ? [{
        event: { ...expectedEvent, sequence: revision, history: historyFlags },
        document: expected, revision, history: historyFlags,
      }] : [], `${label}: exact commit publication`)
    }
    assert.ok(completedRedo > 0, 'each deterministic sequence must actually replay Redo')
    for (const { snapshot, value } of retained) assert.deepEqual(snapshot.export(), value)
  })
}
