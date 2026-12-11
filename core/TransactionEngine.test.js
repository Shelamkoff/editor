import test from 'node:test'
import assert from 'node:assert/strict'

import { DocumentStore } from './DocumentStore.js'
import { HistoryStore } from './HistoryStore.js'
import { TransactionEngine } from './TransactionEngine.js'

test('prepared post-action selection is replayed instead of the menu or removed host selection', () => {
  const before = { anchor: { blockId: 'a', fieldKey: 'text', offset: 1 }, focus: { blockId: 'a', fieldKey: 'text', offset: 1 } }
  const after = { anchor: { blockId: 'b', fieldKey: 'text', offset: 0 }, focus: { blockId: 'b', fieldKey: 'text', offset: 0 } }
  const restored = []
  const store = new DocumentStore({ version: '2.0.0', blocks: [block('a')] })
  const engine = new TransactionEngine({ store, history: new HistoryStore(), selection: { capture: () => before, restore: value => restored.push(value) } })
  engine.execute({ origin: 'user', name: 'block.insert', selectionAfter: () => after }, tx => tx.insert(1, block('b')))
  engine.undo()
  assert.deepEqual(restored.at(-1), before)
  engine.redo()
  assert.deepEqual(restored.at(-1), after)
})

function block(id, text = id) {
  return { id, type: 'paragraph', data: { text } }
}

for (const failure of [null, undefined, false, 0, '', NaN]) {
  test('caught nested throw poisons the draft for ' + String(failure), () => {
    const { store, history, engine, projections } = harness()
    let caught = false
    let received
    try {
      engine.execute({ origin: 'user', name: 'outer' }, tx => {
        tx.update('a', block('a', 'outer'))
        try { engine.execute({ origin: 'user', name: 'nested' }, () => { throw failure }) } catch {}
        try { engine.execute({ origin: 'user', name: 'later' }, () => {}) } catch {}
      })
    } catch (error) { caught = true; received = error }
    assert.equal(caught, true)
    assert.ok(Object.is(received, failure))
    assert.equal(store.get('a').data.text, 'a')
    assert.equal(history.canUndo, false)
    assert.equal(store.revision, 0)
    assert.deepEqual(projections, [])
    assert.equal(engine.phase, 'idle')
    engine.execute({ origin: 'user', name: 'fresh' }, tx => tx.update('a', block('a', 'fresh')))
    assert.equal(store.get('a').data.text, 'fresh')
  })
}

test('native history uses the caret captured before the browser mutation and the committed caret for Redo', () => {
  const point = offset => ({ anchor: { blockId: 'a', fieldKey: 'text', offset }, focus: { blockId: 'a', fieldKey: 'text', offset } })
  const restored = []
  const store = new DocumentStore({ version: '2.0.0', blocks: [block('a', 'Alpha')] })
  const engine = new TransactionEngine({ store, history: new HistoryStore(), selection: { capture: () => point(3), restore: value => restored.push(value) } })
  const before = point(2)
  engine.execute({ origin: 'native-input', name: 'native-input', selectionBefore: before }, tx => tx.update('a', block('a', 'AlXpha')))
  before.anchor.offset = 99
  engine.undo()
  assert.deepEqual(restored.at(-1), point(2))
  engine.redo()
  assert.deepEqual(restored.at(-1), point(3))
})

function harness(options = {}) {
  const store = new DocumentStore({ version: '2.0.0', blocks: [block('a')] })
  const history = options.history ?? new HistoryStore()
  const projections = []
  const projector = options.projector ?? {
    prepare(change) {
      projections.push(['prepare', change.draft.ids()])
      return {
        apply() { projections.push(['apply']) },
        recover() { projections.push(['recover']) },
        finalize() { projections.push(['finalize']) },
        discard() { projections.push(['discard']) },
      }
    },
  }
  const engine = new TransactionEngine({
    store,
    history,
    projector,
    selection: options.selection,
    onCommit: options.onCommit,
    diagnostics: options.diagnostics,
  })
  return { store, history, engine, projections }
}

test('TransactionEngine commits draft only after projection succeeds', () => {
  const { store, history, engine, projections } = harness()
  const result = engine.execute({ origin: 'user', name: 'insert' }, tx => {
    tx.insert(1, block('b'))
    assert.equal(store.get('b'), undefined)
    return 'ok'
  })

  assert.equal(result, 'ok')
  assert.deepEqual(store.list().map(item => item.id), ['a', 'b'])
  assert.equal(history.canUndo, true)
  assert.deepEqual(projections, [
    ['prepare', ['a', 'b']],
    ['apply'],
    ['finalize'],
  ])
  assert.equal(engine.phase, 'idle')
})

test('operation failure discards draft and history', () => {
  const { store, history, engine } = harness()
  assert.throws(() => engine.execute({ origin: 'user', name: 'bad' }, tx => {
    tx.insert(1, block('b'))
    throw new Error('boom')
  }), /boom/)

  assert.deepEqual(store.list().map(item => item.id), ['a'])
  assert.equal(history.canUndo, false)
  assert.equal(engine.phase, 'idle')
})

test('nested transaction failure poisons outer transaction even when caught', () => {
  const { store, history, engine } = harness()
  assert.throws(() => engine.execute({ origin: 'user', name: 'outer' }, tx => {
    tx.update('a', block('a', 'outer'))
    try {
      engine.execute({ origin: 'plugin', name: 'nested' }, nested => {
        nested.insert(1, block('b'))
        throw new Error('nested failed')
      })
    } catch {}
    tx.insert(2, block('c'))
  }), /nested failed/)

  assert.equal(store.get('a').data.text, 'a')
  assert.equal(store.get('b'), undefined)
  assert.equal(history.canUndo, false)
})

test('mutation from projection phase is rejected and failed projection recovers', () => {
  let engine
  const events = []
  const projector = {
    prepare() {
      return {
        apply() {
          events.push('apply')
          engine.execute({ origin: 'plugin', name: 'illegal' }, tx => {
            tx.insert(1, block('x'))
          })
        },
        recover() { events.push('recover') },
        finalize() { events.push('finalize') },
        discard() { events.push('discard') },
      }
    },
  }
  const setup = harness({ projector })
  engine = setup.engine

  assert.throws(
    () => engine.execute({ origin: 'user', name: 'update' }, tx => {
      tx.update('a', block('a', 'next'))
    }),
    /Cannot mutate document during applying-projection phase/,
  )
  assert.equal(setup.store.get('a').data.text, 'a')
  assert.equal(setup.history.canUndo, false)
  assert.deepEqual(events, ['apply', 'recover', 'discard'])
})

test('undo and redo move history cursor only after successful replay', () => {
  const { store, history, engine } = harness()
  engine.execute({ origin: 'user', name: 'update' }, tx => {
    tx.update('a', block('a', 'next'))
  })

  assert.equal(engine.undo(), true)
  assert.equal(store.get('a').data.text, 'a')
  assert.equal(history.canRedo, true)

  assert.equal(engine.redo(), true)
  assert.equal(store.get('a').data.text, 'next')
  assert.equal(history.canUndo, true)
})

test('failed undo leaves canonical state and history cursor unchanged', () => {
  let fail = false
  const projector = {
    prepare() {
      return {
        apply() { if (fail) throw new Error('projection failed') },
        recover() {},
        finalize() {},
        discard() {},
      }
    },
  }
  const { store, history, engine } = harness({ projector })
  engine.execute({ origin: 'user', name: 'update' }, tx => {
    tx.update('a', block('a', 'next'))
  })

  fail = true
  assert.throws(() => engine.undo(), /projection failed/)
  assert.equal(store.get('a').data.text, 'next')
  assert.equal(history.canUndo, true)
  assert.equal(history.canRedo, false)
})

test('selection and observer failures are contained after canonical commit', () => {
  const events = []
  const diagnostics = {
    now() { return 1 },
    threshold() { return Infinity },
    errorName(error) { return error?.name ?? 'UnknownError' },
    emit(code, details) { events.push({ code, ...details }) },
  }
  let captures = 0
  const { store, history, engine } = harness({
    diagnostics,
    selection: {
      capture() {
        captures++
        if (captures === 2) throw new Error('selection capture failed')
        return { anchor: { blockId: 'a', offset: 0 }, focus: { blockId: 'a', offset: 0 } }
      },
      restore() { throw new RangeError('selection restore failed') },
    },
    onCommit() { throw new TypeError('observer failed') },
  })

  engine.execute({ origin: 'user', name: 'update' }, tx => {
    tx.update('a', block('a', 'next'))
  })
  assert.equal(store.get('a').data.text, 'next')
  assert.equal(history.canUndo, true)
  const reported = errorName => events.some(event =>
    event.operation === 'transaction.observer' && event.errorName === errorName)
  assert.equal(reported('Error'), true)
  assert.equal(reported('TypeError'), true)

  assert.equal(engine.undo(), true)
  assert.equal(store.get('a').data.text, 'a')
  assert.equal(reported('RangeError'), true)
})


test('structured diagnostics report command failure and slow operations once', async () => {
  const events = []
  let clock = 10
  const diagnostics = {
    now() { return clock++ },
    threshold(name) { return name === 'commandMs' ? 0 : Infinity },
    errorName(error) { return error?.name ?? 'UnknownError' },
    emit(code, details) { events.push({ code, ...details }) },
  }
  const { engine } = harness({ diagnostics })

  assert.throws(() => engine.execute({ origin: 'user', name: 'broken-command' }, () => {
    throw new TypeError('boom')
  }), /boom/)

  assert.equal(events.filter(event => event.code === 'command.failed').length, 1)
  assert.equal(events.find(event => event.code === 'command.failed')?.operation, 'broken-command')
  assert.equal(events.find(event => event.code === 'command.failed')?.errorName, 'TypeError')
  assert.equal(events.filter(event => event.code === 'command.slow').length, 1)
})

test('command timing accepts a zero-valued clock origin for edits and history replay', () => {
  const events = []
  let clock = 0
  const diagnostics = {
    now() { const value = clock; clock += 5; return value },
    threshold() { return 5 },
    errorName(error) { return error?.name ?? 'UnknownError' },
    emit(code, details) { events.push({ code, ...details }) },
  }
  const { store, engine } = harness({ diagnostics })
  const scenarios = [
    ['edit', () => engine.execute({ origin: 'user', name: 'edit' }, tx => {
      tx.update('a', block('a', 'Changed'))
      return 'completed'
    }), 'completed', 'Changed'],
    ['history.undo', () => engine.undo(), true, 'a'],
    ['history.redo', () => engine.redo(), true, 'Changed'],
  ]
  for (const [operation, run, expectedResult, expectedText] of scenarios) {
    clock = 0
    events.length = 0
    assert.equal(run(), expectedResult)
    assert.equal(store.get('a').data.text, expectedText)
    assert.deepEqual(events, [{ code: 'command.slow', operation, durationMs: 5 }],
      'a valid zero start was treated as an absent diagnostic clock')
  }
})

test('command timing ignores unusable clock measurements without changing accepted edits', () => {
  for (const readings of [[NaN, 5], [Infinity, 5], [-Infinity, 5], [0, NaN], [0, Infinity]]) {
    const events = []
    let reads = 0
    const diagnostics = {
      now() { return readings[reads++] },
      threshold() { return 0 },
      errorName(error) { return error?.name ?? 'UnknownError' },
      emit(code, details) { events.push({ code, ...details }) },
    }
    const { store, history, engine } = harness({ diagnostics })
    assert.equal(engine.execute({ origin: 'user', name: 'edit' }, tx => {
      tx.update('a', block('a', 'Changed'))
      return 'completed'
    }), 'completed')
    assert.equal(store.get('a').data.text, 'Changed')
    assert.equal(store.revision, 1)
    assert.equal(history.undoDepth, 1)
    assert.equal(engine.health, 'ready')
    assert.deepEqual(events, [], `invalid clock readings ${readings} reported a slow operation`)
  }
})

test('contained observer failures use structured diagnostics without affecting the commit', () => {
  const events = []
  const diagnostics = {
    enabled: true,
    now() { return 1 },
    threshold() { return Infinity },
    errorName(error) { return error?.name ?? 'UnknownError' },
    emit(code, details) { events.push({ code, ...details }) },
  }
  const { store, engine } = harness({
    diagnostics,
    selection: {
      capture() { throw new Error('selection probe') },
    },
  })

  engine.execute({ origin: 'user', name: 'update' }, tx => {
    tx.update('a', block('a', 'next'))
  })

  assert.equal(store.get('a').data.text, 'next')
  assert.equal(events.some(event => (
    event.code === 'command.failed'
    && event.operation === 'transaction.observer'
    && event.errorName === 'Error'
  )), true)
})

test('single-block updates skip store and draft list and export', () => {
  const blocks = Array.from({ length: 1000 }, (_, index) => block(String(index)))
  const store = new DocumentStore({ version: '2.0.0', blocks })
  const history = new HistoryStore()
  const engine = new TransactionEngine({ store, history })

  const forbidRead = operation => () => { throw new Error('unexpected full read: ' + operation) }
  store.list = forbidRead('store.list')
  store.export = forbidRead('store.export')
  const createDraft = store.createDraft.bind(store)
  store.createDraft = () => {
    const draft = createDraft()
    draft.list = forbidRead('draft.list')
    draft.export = forbidRead('draft.export')
    return draft
  }

  engine.execute({ origin: 'user', name: 'single update' }, tx => {
    const current = tx.get('500')
    tx.update('500', {
      ...current,
      data: { text: 'changed' },
    })
  })

  assert.equal(store.get('500').data.text, 'changed')
  assert.equal(store.get('499').data.text, '499')
  assert.equal(history.canUndo, true)
})

test('history preparation failure after projection apply recovers before commit', () => {
  const events = []
  class FailingHistory extends HistoryStore {
    prepareRecord() { throw new Error('history prepare failed') }
  }
  const projector = {
    prepare() {
      return {
        apply() { events.push('apply') },
        recover() { events.push('recover') },
        finalize() { events.push('finalize') },
        discard() {},
      }
    },
  }
  const { store, engine } = harness({ history: new FailingHistory(), projector })
  const beforeRevision = store.revision

  assert.throws(() => engine.execute({ origin: 'user', name: 'update' }, tx => {
    tx.update('a', block('a', 'next'))
  }), /history prepare failed/)

  assert.equal(store.get('a').data.text, 'a')
  assert.equal(store.revision, beforeRevision)
  assert.equal(engine.health, 'ready')
  assert.deepEqual(events, ['apply', 'recover'])
})

test('recovery failure poisons the engine while committed model remains readable', () => {
  const projector = {
    prepare() {
      return {
        apply() { throw new Error('apply failed') },
        recover() { throw new Error('recover failed') },
        finalize() {},
        discard() {},
      }
    },
  }
  const { store, engine } = harness({ projector })
  assert.throws(() => engine.execute({ origin: 'user', name: 'update' }, tx => {
    tx.update('a', block('a', 'next'))
  }), /Projection failed and recovery also failed/)
  assert.equal(engine.health, 'failed')
  assert.equal(engine.phase, 'failed')
  assert.equal(store.get('a').data.text, 'a')
  assert.throws(
    () => engine.execute({ origin: 'user', name: 'later' }, () => {}),
    /TransactionEngine is failed/,
  )
})

test('committed event is direct immutable data with monotonic revision sequence', () => {
  const seen = []
  const { store, engine } = harness({ onCommit: event => seen.push(event) })
  engine.execute({ origin: 'user', name: 'first' }, tx => tx.update('a', block('a', 'one')))
  engine.execute({ origin: 'external', name: 'second' }, tx => tx.update('a', block('a', 'two')))

  assert.deepEqual(seen.map(event => event.sequence), [1, 2])
  assert.equal(store.revision, 2)
  assert.equal(seen[0].name, 'first')
  assert.equal(seen[0].action, 'commit')
  assert.equal(seen[0].changes[0].kind, 'block.update')
  assert.deepEqual(seen[0].history, { canUndo: true, canRedo: false })
  assert.equal(Object.isFrozen(seen[0]), true)
  assert.equal(Object.isFrozen(seen[0].changes), true)
})


test('undo publishes applied inverse changes in application order and redo publishes forward changes', () => {
  const seen = []
  const { engine } = harness({ onCommit: event => seen.push(event) })
  engine.execute({ origin: 'user', name: 'compound' }, tx => {
    tx.insert(1, block('b'))
    tx.update('a', block('a', 'next'))
  })

  seen.length = 0
  assert.equal(engine.undo(), true)
  assert.deepEqual(seen[0].changes.map(change => change.kind), ['block.update', 'block.remove'])
  assert.equal(seen[0].changes[0].before.data.text, 'next')
  assert.equal(seen[0].changes[0].after.data.text, 'a')
  assert.equal(seen[0].changes[1].block.id, 'b')

  seen.length = 0
  assert.equal(engine.redo(), true)
  assert.deepEqual(seen[0].changes.map(change => change.kind), ['block.insert', 'block.update'])
  assert.equal(seen[0].changes[1].before.data.text, 'a')
  assert.equal(seen[0].changes[1].after.data.text, 'next')
})


test('failed prepared commit restores the pre-command logical selection', () => {
  class FailingHistory extends HistoryStore {
    prepareRecord() { throw new Error('history prepare failed') }
  }
  let captures = 0
  const restored = []
  const before = { anchor: { blockId: 'a', offset: 1 }, focus: { blockId: 'a', offset: 1 } }
  const after = { anchor: { blockId: 'a', offset: 4 }, focus: { blockId: 'a', offset: 4 } }
  const { engine } = harness({
    history: new FailingHistory(),
    selection: {
      capture() { return captures++ === 0 ? before : after },
      restore(bookmark) { restored.push(bookmark) },
    },
  })

  assert.throws(() => engine.execute({ origin: 'user', name: 'update' }, tx => {
    tx.update('a', block('a', 'next'))
  }), /history prepare failed/)

  assert.deepEqual(restored, [before])
})

test('deferred history selection restore is guarded by committed revision', async () => {
  const restored = []
  const bookmark = { anchor: { blockId: 'a', offset: 1 }, focus: { blockId: 'a', offset: 1 } }
  const { engine } = harness({
    selection: {
      capture() { return bookmark },
      restore(value) { restored.push(value) },
    },
  })
  engine.execute({ origin: 'user', name: 'first' }, tx => tx.update('a', block('a', 'one')))
  restored.length = 0

  assert.equal(engine.undo(), true)
  assert.equal(restored.length, 1, 'undo did not restore selection synchronously')

  engine.execute({ origin: 'user', name: 'later' }, tx => tx.update('a', block('a', 'later')))
  await Promise.resolve()
  assert.equal(restored.length, 1, 'stale deferred selection overwrote a later revision')
})

test('async or accessor-backed transaction results abort the draft before publication', async () => {
  const { store, history, engine, projections } = harness()
  const delayed = Promise.resolve({ after: true })
  assert.throws(() => engine.execute({ origin: 'user', name: 'async-return' }, tx => {
    tx.update('a', block('a', 'should not commit'))
    return delayed
  }), /must complete synchronously/)
  await delayed
  assert.equal(store.get('a').data.text, 'a')
  assert.equal(history.canUndo, false)
  assert.equal(engine.phase, 'idle')
  assert.deepEqual(projections, [])

  const hostile = Object.defineProperty({}, 'then', {
    get() { throw new Error('then accessor failed') },
  })
  assert.throws(() => engine.execute({ origin: 'user', name: 'hostile-return' }, tx => {
    tx.update('a', block('a', 'also should not commit'))
    return hostile
  }), /then accessor failed/)
  assert.equal(store.get('a').data.text, 'a')
  assert.equal(engine.health, 'ready')

  engine.execute({ origin: 'user', name: 'fresh' }, tx => tx.update('a', block('a', 'healthy')))
  assert.equal(store.get('a').data.text, 'healthy')
})

test('a caught nested asynchronous result poisons its outer transaction', async () => {
  const { store, history, engine } = harness()
  const asynchronous = Promise.resolve('later')
  assert.throws(() => engine.execute({ origin: 'user', name: 'outer' }, tx => {
    tx.update('a', block('a', 'partial'))
    try {
      engine.execute({ origin: 'plugin', name: 'nested' }, () => asynchronous)
    } catch {}
    tx.update('a', block('a', 'later'))
  }), /must complete synchronously/)
  await asynchronous
  assert.equal(store.get('a').data.text, 'a')
  assert.equal(history.canUndo, false)
  assert.equal(store.revision, 0)
  assert.equal(engine.phase, 'idle')
})

test('deferred Undo restore cannot steal an author caret movement at the same revision', async () => {
  const point = offset => ({
    anchor: { blockId: 'a', fieldKey: 'text', offset },
    focus: { blockId: 'a', fieldKey: 'text', offset },
  })
  let active = point(4)
  const restored = []
  const { engine, store } = harness({
    selection: {
      capture: () => active,
      restore(value) { active = value; restored.push(value.focus.offset) },
    },
  })
  engine.execute({ origin: 'user', name: 'change' }, tx => tx.update('a', block('a', 'modified')))
  assert.equal(engine.undo(), true)
  assert.equal(active.focus.offset, 4)
  const revision = store.revision
  active = point(2)
  await Promise.resolve()
  assert.equal(store.revision, revision, 'caret-only movement did not change the document')
  assert.equal(active.focus.offset, 2, 'a queued history callback must not reclaim user focus')
  assert.deepEqual(restored, [4])
})

test('Undo observer focus change survives deferred selection restoration', async () => {
  const point = offset => ({
    anchor: { blockId: 'a', fieldKey: 'text', offset },
    focus: { blockId: 'a', fieldKey: 'text', offset },
  })
  let active = point(5)
  const restored = []
  const { engine } = harness({
    selection: {
      capture: () => active,
      restore(value) { active = value; restored.push(value.focus.offset) },
    },
    onCommit(event) {
      if (event.action === 'undo') active = point(1)
    },
  })
  engine.execute({ origin: 'user', name: 'change' }, tx => tx.update('a', block('a', 'modified')))
  assert.equal(engine.undo(), true)
  assert.equal(active.focus.offset, 1)
  await Promise.resolve()
  assert.equal(active.focus.offset, 1)
  assert.deepEqual(restored, [5])
})


test('asynchronous transaction commit observers are assimilated exactly once and failures are contained', async () => {
  const reported = []
  let assimilations = 0
  const { store, history, engine } = harness({
    diagnostics: {
      now() { return 1 },
      threshold() { return Infinity },
      errorName(error) { return error?.name ?? 'UnknownError' },
      emit(code, details) { reported.push({ code, ...details }) },
    },
    onCommit() {
      return {
        then(_resolve, reject) {
          assimilations++
          reject(new TypeError('late commit observer rejected'))
        },
      }
    },
  })
  engine.execute({ origin: 'external', name: 'block.update' },
    tx => tx.update('a', block('a', 'Committed')))
  assert.equal(store.get('a').data.text, 'Committed')
  assert.equal(history.canUndo, true)
  await Promise.resolve()
  await Promise.resolve()
  assert.equal(assimilations, 1,
    'thenable observer rejection was ignored or the observer then method was read repeatedly')
  assert.deepEqual(reported.filter(event => event.operation === 'transaction.observer'), [
    { code: 'command.failed', operation: 'transaction.observer', errorName: 'TypeError' },
  ])
  assert.equal(engine.health, 'ready')
})

test('throwing observer then-accessor is contained after a committed transaction', async () => {
  const reported = []
  const { store, engine } = harness({
    diagnostics: {
      now() { return 1 },
      threshold() { return Infinity },
      errorName(error) { return error?.name ?? 'UnknownError' },
      emit(code, details) { reported.push({ code, ...details }) },
    },
    onCommit() {
      return {
        get then() { throw new Error('then getter failed') },
      }
    },
  })
  engine.execute({ origin: 'user', name: 'block.update' },
    tx => tx.update('a', block('a', 'Kept')))
  await Promise.resolve()
  await Promise.resolve()
  assert.equal(store.get('a').data.text, 'Kept')
  assert.equal(engine.health, 'ready')
  assert.deepEqual(reported.filter(event => event.operation === 'transaction.observer'), [
    { code: 'command.failed', operation: 'transaction.observer', errorName: 'Error' },
  ])
})


test('native rejected commit observer Promise is contained after success', async () => {
  const diagnostics = []
  const { store, history, engine } = harness({
    diagnostics: {
      now() { return 1 },
      threshold() { return Infinity },
      errorName(error) { return error?.name ?? 'UnknownError' },
      emit(code, details) { diagnostics.push({ code, ...details }) },
    },
    async onCommit() {
      throw new RangeError('rejected after canonical commit')
    },
  })
  engine.execute({ origin: 'user', name: 'block.update' },
    tx => tx.update('a', block('a', 'Saved')))
  assert.equal(store.get('a').data.text, 'Saved')
  assert.equal(history.canUndo, true)
  for (let step = 0; step < 4; step++) await Promise.resolve()
  assert.deepEqual(diagnostics.filter(event => event.operation === 'transaction.observer'), [
    { code: 'command.failed', operation: 'transaction.observer', errorName: 'RangeError' },
  ])
  assert.equal(engine.health, 'ready')
})


test('selection capture before a command cannot author a second transaction', () => {
  let engine, armed = true, nestedWrites = 0, denied = null
  const { store, history, engine: created } = harness({
    selection: {
      capture() {
        if (armed) {
          armed = false
          try {
            engine.execute({ origin: 'external', name: 'unexpected-capture-write' }, tx => {
              nestedWrites++
              tx.update('a', block('a', 'Unexpected'))
            })
          } catch (error) { denied = error }
        }
        return null
      },
    },
  })
  engine = created
  engine.execute({ origin: 'user', name: 'ordinary-update' }, tx => tx.update('a', block('a', 'Accepted')))
  assert.equal(nestedWrites, 0, 'capture authored an independent committed edit before the command')
  assert.match(String(denied?.message), /capturing-selection/)
  assert.equal(store.get('a').data.text, 'Accepted')
  assert.equal(store.revision, 1)
  assert.equal(history.undoDepth, 1)
  engine.undo()
  assert.equal(store.get('a').data.text, 'a', 'Undo did not restore the actual pre-command document')
  assert.equal(engine.phase, 'idle')
})

for (const action of ['undo', 'redo']) {
  test('selection capture before ' + action + ' cannot change the history cursor or model', () => {
    let engine, armed = false, nestedWrites = 0, denied = null
    const { store, history, engine: created } = harness({
      selection: {
        capture() {
          if (armed) {
            armed = false
            try {
              engine.execute({ origin: 'external', name: 'unexpected-history-capture-write' }, tx => {
                nestedWrites++
                tx.update('a', block('a', 'Unexpected'))
              })
            } catch (error) { denied = error }
          }
          return null
        },
      },
    })
    engine = created
    engine.execute({ origin: 'user', name: 'ordinary-update' },
      tx => tx.update('a', block('a', 'Accepted')))
    if (action === 'redo') engine.undo()
    armed = true
    const beforeRevision = store.revision
    assert.equal(engine[action](), true)
    assert.equal(nestedWrites, 0, action + ' capture performed a second canonical authoring command')
    assert.match(String(denied?.message), /capturing-selection/)
    assert.equal(store.revision, beforeRevision + 1)
    assert.equal(store.get('a').data.text, action === 'undo' ? 'a' : 'Accepted')
    assert.equal(history.undoDepth, action === 'undo' ? 0 : 1)
    assert.equal(history.redoDepth, action === 'undo' ? 1 : 0)
    assert.equal(engine.phase, 'idle')
  })
}


test('destroy during pre-command selection capture cannot commit a new transaction', () => {
  let engine, armed = false
  const { store, history, projections, engine: created } = harness({
    selection: {
      capture() {
        if (armed) engine.destroy()
        return null
      },
    },
  })
  engine = created
  armed = true
  assert.throws(() => engine.execute({ origin: 'user', name: 'update' },
    tx => tx.update('a', block('a', 'Disallowed'))), /destroyed/)
  assert.equal(store.get('a').data.text, 'a')
  assert.equal(store.revision, 0)
  assert.equal(history.canUndo, false)
  assert.deepEqual(projections, [])
})

test('destroy during history selection capture cannot replay committed history', () => {
  let engine, armed = false
  const { store, history, engine: created } = harness({
    selection: {
      capture() {
        if (armed) engine.destroy()
        return null
      },
    },
  })
  engine = created
  engine.execute({ origin: 'user', name: 'update' },
    tx => tx.update('a', block('a', 'Committed')))
  armed = true
  assert.throws(() => engine.undo(), /destroyed/)
  assert.equal(store.get('a').data.text, 'Committed')
  assert.equal(store.revision, 1)
  assert.equal(history.undoDepth, 1)
  assert.equal(history.redoDepth, 0)
})

test('projector teardown during apply cannot commit an already destroyed engine', () => {
  let engine, recoveries = 0
  const { store, history, engine: created } = harness({
    projector: {
      prepare() {
        return {
          apply() { engine.destroy() },
          recover() { recoveries++ },
          finalize() {},
          discard() {},
        }
      },
    },
  })
  engine = created
  assert.throws(() => engine.execute({ origin: 'user', name: 'update' },
    tx => tx.update('a', block('a', 'Disallowed'))), /destroyed/)
  assert.equal(recoveries, 1, 'aborted projection did not attempt prepared recovery')
  assert.equal(store.get('a').data.text, 'a')
  assert.equal(store.revision, 0)
  assert.equal(history.canUndo, false)
})

test('selectionAfter teardown before commit leaves canonical model and history unchanged', () => {
  const { store, history, engine } = harness()
  assert.throws(() => engine.execute({
    origin: 'user',
    name: 'update',
    selectionAfter() {
      engine.destroy()
      return null
    },
  }, tx => tx.update('a', block('a', 'Disallowed'))), /destroyed/)
  assert.equal(store.get('a').data.text, 'a')
  assert.equal(store.revision, 0)
  assert.equal(history.canUndo, false)
})


test('transaction metadata accessors cannot author a second transaction before dispatch', () => {
  const { engine, store, history } = harness()
  let reads = 0, nestedWrites = 0, denial = null
  const metadata = {
    origin: 'user',
    get name() {
      reads++
      try {
        engine.execute({ origin: 'external', name: 'hidden-meta-edit' }, tx => {
          nestedWrites++
          tx.update('a', block('a', 'Injected'))
        })
      } catch (error) { denial = error }
      return 'visible-edit'
    },
  }
  engine.execute(metadata, tx => tx.update('a', block('a', 'Accepted')))
  assert.equal(reads, 1, 'the command metadata name getter was read more than once')
  assert.equal(nestedWrites, 0, 'metadata getter committed an unrelated command')
  assert.match(String(denial?.message), /preparing-metadata/)
  assert.equal(store.get('a').data.text, 'Accepted')
  assert.equal(store.revision, 1)
  assert.equal(history.undoDepth, 1)
  engine.undo()
  assert.equal(store.get('a').data.text, 'a')
})

test('transaction command name is an owned one-read snapshot for history and events', () => {
  const emitted = []
  const { engine, store } = harness({ onCommit: event => emitted.push(event) })
  let reads = 0
  const metadata = {
    origin: 'user',
    get name() { return ++reads === 1 ? 'first-name' : 'changed-name' },
  }
  engine.execute(metadata, tx => tx.update('a', block('a', 'Next')))
  assert.equal(store.get('a').data.text, 'Next')
  assert.equal(engine.undo(), true)
  assert.equal(store.get('a').data.text, 'a')
  assert.deepEqual(emitted.map(({ action, name }) => ({ action, name })), [
    { action: 'commit', name: 'first-name' },
    { action: 'undo', name: 'first-name' },
  ])
  assert.equal(reads, 1, 'one command observed multiple names from external accessor')
})


test('destroy inside a command prevents projector preparation and commit', () => {
  let engine, prepares = 0
  const { store, history, engine: created } = harness({
    projector: {
      prepare() {
        prepares++
        return { apply() {}, recover() {}, finalize() {}, discard() {} }
      },
    },
  })
  engine = created
  assert.throws(() => engine.execute({ origin: 'user', name: 'terminal-command' }, tx => {
    tx.update('a', block('a', 'Uncommitted'))
    engine.destroy()
  }), /destroyed/)
  assert.equal(prepares, 0, 'destroyed command invoked detached projector preparation')
  assert.equal(store.get('a').data.text, 'a')
  assert.equal(store.revision, 0)
  assert.equal(history.canUndo, false)
  assert.equal(engine.phase, 'idle')
})

test('destroy inside a no-op command cannot report successful completion', () => {
  let engine
  const { store, history, engine: created } = harness()
  engine = created
  assert.throws(() => engine.execute({ origin: 'user', name: 'terminal-no-op' }, () => {
    engine.destroy()
    return 'misleading-success'
  }), /destroyed/)
  assert.equal(store.get('a').data.text, 'a')
  assert.equal(store.revision, 0)
  assert.equal(history.canUndo, false)
  assert.equal(engine.phase, 'idle')
})


test('command diagnostic clock cannot author a nested transaction before dispatch', () => {
  let engine, armed = true, nestedWrites = 0, denial = null
  const diagnostics = {
    now() {
      if (armed) {
        armed = false
        try {
          engine.execute({ origin: 'external', name: 'hidden-metric-write' }, tx => {
            nestedWrites++
            tx.update('a', block('a', 'Unexpected'))
          })
        } catch (error) { denial = error }
      }
      return 1
    },
    threshold() { return Infinity },
    errorName(error) { return error?.name ?? 'UnknownError' },
    emit() {},
  }
  const { engine: created, store, history } = harness({ diagnostics })
  engine = created
  engine.execute({ origin: 'user', name: 'intended' },
    tx => tx.update('a', block('a', 'Accepted')))
  assert.equal(nestedWrites, 0, 'diagnostic timestamp callback started a second canonical command')
  assert.match(String(denial?.message), /diagnostic-observation/)
  assert.equal(store.get('a').data.text, 'Accepted')
  assert.equal(store.revision, 1)
  assert.equal(history.undoDepth, 1)
})

test('slow-operation diagnostics cannot reenter authoring after the command commits', () => {
  let engine, injected = 0, denial = null, clock = 1
  const diagnostics = {
    now() { return clock++ },
    threshold() { return 0 },
    errorName(error) { return error?.name ?? 'UnknownError' },
    emit(code) {
      if (code !== 'command.slow') return
      try {
        engine.execute({ origin: 'external', name: 'metric-injection' }, tx => {
          injected++
          tx.update('a', block('a', 'Unexpected'))
        })
      } catch (error) { denial = error }
    },
  }
  const { engine: created, store, history } = harness({ diagnostics })
  engine = created
  engine.execute({ origin: 'user', name: 'intended' },
    tx => tx.update('a', block('a', 'Accepted')))
  assert.equal(injected, 0, 'slow diagnostic event synchronously authored a nested command')
  assert.match(String(denial?.message), /diagnostic-observation/)
  assert.equal(store.get('a').data.text, 'Accepted')
  assert.equal(store.revision, 1)
  assert.equal(history.undoDepth, 1)
})

test('throwing slow diagnostic cannot override an already committed transaction result', () => {
  let clock = 1
  const slowOperations = []
  const { engine, store, history } = harness({
    diagnostics: {
      now() { return clock++ },
      threshold() { return 0 },
      errorName(error) { return error?.name ?? 'UnknownError' },
      emit(code, details) {
        if (code !== 'command.slow') return
        slowOperations.push(details.operation)
        throw new Error('metrics observer is offline')
      },
    },
  })
  const result = engine.execute({ origin: 'user', name: 'update' }, tx => {
    tx.update('a', block('a', 'Accepted'))
    return 'committed'
  })
  assert.deepEqual(slowOperations, ['update'])
  assert.equal(result, 'committed', 'diagnostic emission replaced a successful canonical command result')
  assert.equal(store.get('a').data.text, 'Accepted')
  assert.equal(store.revision, 1)
  assert.equal(history.undoDepth, 1)
  assert.equal(engine.health, 'ready')
})



test('async projector apply must not commit a document before projection completion', () => {
  const phases = []
  const projector = {
    prepare() {
      return {
        apply() { phases.push('apply'); return Promise.resolve() },
        recover() { phases.push('recover') },
        discard() { phases.push('discard') },
        finalize() { phases.push('finalize') },
      }
    },
  }
  const { store, history, engine } = harness({ projector })
  assert.throws(() => engine.execute({ origin: 'user', name: 'update' }, tx => {
    tx.update('a', block('a', 'async'))
  }), /must complete synchronously/)
  assert.equal(store.get('a').data.text, 'a', 'async projection published uncommitted content')
  assert.equal(store.revision, 0)
  assert.equal(history.canUndo, false)
  assert.equal(engine.phase, 'idle')
  assert.deepEqual(phases, ['apply', 'recover', 'discard'])
})

test('asynchronous projector recovery poisons the engine rather than declaring a safe rollback', () => {
  const failures = []
  const projector = {
    prepare() {
      return {
        apply() { throw new Error('projection apply failed') },
        recover() { return Promise.resolve() },
        discard() { failures.push('discard') },
        finalize() { throw new Error('must not finalize a failed projection') },
      }
    },
  }
  const { store, history, engine } = harness({ projector })
  assert.throws(() => engine.execute({ origin: 'user', name: 'update' }, tx => {
    tx.update('a', block('a', 'next'))
  }), /recovery also failed/)
  assert.equal(engine.health, 'failed')
  assert.equal(store.get('a').data.text, 'a')
  assert.equal(history.canUndo, false)
  assert.deepEqual(failures, ['discard'])
})

test('async projector discard during failure cannot silently declare rollback complete', () => {
  const projector = {
    prepare() {
      return {
        apply() { throw new Error('apply failed') },
        recover() {},
        discard() { return Promise.resolve() },
        finalize() {},
      }
    },
  }
  const { store, history, engine } = harness({ projector })
  assert.throws(() => engine.execute({ origin: 'user', name: 'update' }, tx => {
    tx.update('a', block('a', 'next'))
  }), /recovery also failed/)
  assert.equal(engine.health, 'failed')
  assert.equal(store.get('a').data.text, 'a')
  assert.equal(history.canUndo, false)
})

test('async post-commit projector finalization reports a diagnostic without undoing a committed edit', async () => {
  const events = []
  const projector = {
    prepare() {
      return {
        apply() {},
        recover() {},
        discard() {},
        finalize() { return Promise.resolve() },
      }
    },
  }
  const diagnostics = {
    now: () => 1,
    threshold: () => Infinity,
    errorName: error => error?.name ?? 'Error',
    emit(code, detail) { events.push({ code, ...detail }) },
  }
  const { store, history, engine } = harness({ projector, diagnostics })
  assert.doesNotThrow(() => engine.execute({ origin: 'user', name: 'update' }, tx => {
    tx.update('a', block('a', 'committed'))
  }))
  await Promise.resolve()
  assert.equal(store.get('a').data.text, 'committed')
  assert.equal(history.canUndo, true)
  assert.equal(engine.health, 'ready')
  assert.equal(engine.phase, 'idle')
  assert.equal(events.filter(event => event.operation === 'transaction.finalize').length, 1,
    'non-synchronous finalization was accepted without a cleanup diagnostic')
})



test('a thenable prepared projector cannot masquerade as four valid synchronous lifecycle methods', () => {
  let applied = 0
  const { store, history, engine } = harness({
    projector: {
      prepare() {
        return {
          then(resolve) { resolve() },
          apply() { applied++ },
          recover() {},
          discard() {},
          finalize() {},
        }
      },
    },
  })
  assert.throws(() => engine.execute({ origin: 'user', name: 'update' }, tx => {
    tx.update('a', block('a', 'new'))
  }), /must complete synchronously/)
  assert.equal(applied, 0)
  assert.equal(store.get('a').data.text, 'a')
  assert.equal(store.revision, 0)
  assert.equal(history.canUndo, false)
})

test('Undo cannot advance history before an asynchronous replay projection settles', () => {
  let asynchronousReplay = false
  const events = []
  const projector = {
    prepare() {
      return {
        apply() {
          events.push('apply')
          return asynchronousReplay ? Promise.resolve() : undefined
        },
        recover() { events.push('recover') },
        discard() { events.push('discard') },
        finalize() { events.push('finalize') },
      }
    },
  }
  const { store, history, engine } = harness({ projector })
  engine.execute({ origin: 'user', name: 'update' }, tx => {
    tx.update('a', block('a', 'committed'))
  })
  assert.equal(history.canUndo, true)
  asynchronousReplay = true
  assert.throws(() => engine.undo(), /must complete synchronously/)
  assert.equal(store.get('a').data.text, 'committed')
  assert.equal(history.canUndo, true)
  assert.equal(history.canRedo, false)
  assert.equal(engine.phase, 'idle')
  assert.deepEqual(events.slice(-3), ['apply', 'recover', 'discard'])
})

test('completed source field is a transient one-read projection handoff, never history or replay metadata', () => {
  const prepared = [], emitted = []
  const { engine, store, history } = harness({
    onCommit: event => emitted.push(event),
    projector: { prepare(input) {
      prepared.push(input)
      return { apply() {}, recover() {}, finalize() {}, discard() {} }
    } },
  })
  let reads = 0, denial = null, nestedWrites = 0
  engine.execute({ origin: 'native-input', name: 'native-input', sourceBlockId: 'a',
    get completedSourceFieldKey() {
      reads++
      try {
        engine.execute({ origin: 'external', name: 'injected-completion' }, tx => {
          nestedWrites++; tx.update('a', block('a', 'Injected'))
        })
      } catch (error) { denial = error }
      return reads === 1 ? 'text' : 'unowned-successor'
    },
  }, tx => tx.update('a', block('a', 'Accepted')))
  assert.equal(reads, 1)
  assert.equal(nestedWrites, 0)
  assert.match(String(denial?.message), /preparing-metadata/)
  assert.equal(prepared[0].completedSourceFieldKey, 'text')
  assert.equal(prepared[0].sourceBlockId, 'a')
  assert.equal(store.get('a').data.text, 'Accepted')
  assert.equal(Object.hasOwn(store.get('a'), 'completedSourceFieldKey'), false)
  assert.equal(Object.hasOwn(history.peekUndo(), 'completedSourceFieldKey'), false)
  assert.equal(emitted.some(event => Object.hasOwn(event, 'completedSourceFieldKey')), false)
  assert.equal(engine.undo(), true)
  assert.equal(engine.redo(), true)
  assert.equal(prepared[1].completedSourceFieldKey, undefined)
  assert.equal(prepared[2].completedSourceFieldKey, undefined)
  assert.equal(Object.hasOwn(history.peekUndo(), 'completedSourceFieldKey'), false)
})

test('completed source field requires a nonempty exact key and a source block before executing a producer', () => {
  for (const metadata of [
    { sourceBlockId: 'a', completedSourceFieldKey: '' },
    { sourceBlockId: 'a', completedSourceFieldKey: null },
    { sourceBlockId: 'a', completedSourceFieldKey: 1 },
    { sourceBlockId: 'a', completedSourceFieldKey: [] },
    { completedSourceFieldKey: 'text' },
  ]) {
    const { engine, store, history, projections } = harness()
    let writes = 0
    assert.throws(() => engine.execute({ origin: 'native-input', name: 'native-input', ...metadata }, tx => {
      writes++; tx.update('a', block('a', 'Unexpected'))
    }), /completedSourceFieldKey/)
    assert.equal(writes, 0)
    assert.equal(store.revision, 0)
    assert.equal(history.canUndo, false)
    assert.deepEqual(projections, [])
  }
})

test('failed final store-plan preparation leaves the accepted model, history and command authority intact', t => {
  const { store, history, engine, projections } = harness()
  const edit = text => engine.execute({ origin: 'user', name: 'block.update' }, tx => tx.update('a', block('a', text)))
  edit('first')
  edit('second')
  assert.equal(engine.undo(), true)
  const before = store.export()
  const revision = store.revision
  const undo = history.peekUndo()
  const redo = history.peekRedo()
  const projectionCount = projections.length
  const failure = new Error('store plan rejected')
  const method = t.mock.method(store, 'prepareCommit', () => { throw failure })
  try {
    assert.throws(() => edit('rejected'), error => error === failure)
    assert.equal(engine.phase, 'idle')
    assert.equal(engine.health, 'ready')
    assert.equal(store.revision, revision)
    assert.deepEqual(store.export(), before)
    assert.deepEqual(history.peekUndo(), undo)
    assert.deepEqual(history.peekRedo(), redo)
    assert.equal(projections.length, projectionCount)
  } finally { method.mock.restore() }
  assert.equal(engine.redo(), true)
  assert.equal(store.get('a').data.text, 'second')
  edit('next')
  assert.equal(store.get('a').data.text, 'next')
})

test('failed final journal capture never strands the engine in the building phase', t => {
  const { store, history, engine, projections } = harness()
  const failure = new Error('journal capture rejected')
  const method = t.mock.method(store, 'captureJournal', () => { throw failure })
  try {
    assert.throws(() => engine.execute({ origin: 'user', name: 'block.update' }, tx =>
      tx.update('a', block('a', 'rejected'))), error => error === failure)
    assert.equal(engine.phase, 'idle')
    assert.equal(engine.health, 'ready')
    assert.equal(store.get('a').data.text, 'a')
    assert.equal(history.canUndo, false)
    assert.deepEqual(projections, [])
  } finally { method.mock.restore() }
  engine.execute({ origin: 'user', name: 'block.update' }, tx => tx.update('a', block('a', 'accepted')))
  assert.equal(store.get('a').data.text, 'accepted')
  assert.equal(engine.undo(), true)
})


test('projection and commit events expose immutable forward and undo journals', () => {
  const before = { id: 'a', type: 'paragraph', data: { text: 'a' } }
  const after = { id: 'a', type: 'paragraph', data: { text: 'accepted' } }
  const forward = [{ kind: 'block.update', id: 'a', before, after }]
  const backward = [{ kind: 'block.update', id: 'a', before: after, after: before }]
  const store = new DocumentStore({ version: '2.0.0', blocks: [block('a')] })
  const history = new HistoryStore()
  const projected = [], published = []
  const engine = new TransactionEngine({
    store, history,
    projector: { prepare({ changes }) {
      assert.throws(() => { changes[0].after.data.text = 'injected' }, TypeError)
      assert.throws(() => changes.push({}), TypeError)
      projected.push(changes)
      return { apply() {}, recover() {}, finalize() {}, discard() {} }
    } },
    onCommit(event) { published.push(event) },
  })
  engine.execute({ origin: 'user', name: 'edit' }, tx => tx.update('a', block('a', 'accepted')))
  assert.deepEqual(store.get('a'), after)
  const retained = history.peekUndo()
  assert.deepEqual(retained.changes, forward)
  retained.changes[0].after.data.text = 'caller'
  assert.equal(engine.undo(), true)
  assert.deepEqual(store.get('a'), before)
  assert.deepEqual(projected, [forward, backward])
  assert.deepEqual(published.map(({ action, changes }) => [action, changes]), [
    ['commit', forward],
    ['undo', backward],
  ])
  for (const event of published) {
    assert.throws(() => { event.action = 'redo' }, TypeError)
    assert.throws(() => event.changes.push({}), TypeError)
    assert.throws(() => { event.changes[0].after.data.text = 'caller' }, TypeError)
  }
})

// The projection port records an independently modeled visible document and
// its lifecycle. The actual draft, canonical model, history and publication
// run together. Observe callbacks outside their error-containment boundary.
function journalFixture(before) {
  const store = new DocumentStore(before), history = new HistoryStore()
  let visible = structuredClone(before), fail = false
  const stages = [], projections = [], observations = []
  const failure = new Error('Partially applied projection failed')
  const observe = name => stages.push({ name, document: store.export(), visible: structuredClone(visible),
    revision: store.revision, generation: store.generation, undo: history.canUndo, redo: history.canRedo })
  const engine = new TransactionEngine({ store, history, projector: {
    prepare(request) {
      const previous = structuredClone(visible), next = request.draft.export()
      const { store: _store, draft: _draft, ...metadata } = request
      projections.push(metadata)
      observe('prepare')
      return {
        apply() { visible = next; observe('apply'); if (fail) throw failure },
        recover() { visible = previous; observe('recover') },
        discard() { observe('discard') },
        finalize() { observe('finalize') },
      }
    },
  }, onCommit(event) { observations.push(event); observe('publish') } })
  return { store, history, engine, stages, projections, observations, observe, failure,
    fail(value) { fail = value }, visible: () => structuredClone(visible) }
}

const journalBlock = (id, text) => ({ id, type: 'paragraph', dataVersion: 2, data: { text }, tunes: { textAlign: 'right' } })
const journalDocument = blocks => ({ version: '2.0.0', blocks })

for (const replace of [false, true]) {
  test(`${replace ? 'document replacement' : 'compound structural action'} publishes exact forward and inverse journals at the accepted revision`, () => {
    const a = journalBlock('a', 'Alpha'), b = journalBlock('b', 'Bravo'), c = journalBlock('c', 'Charlie')
    const x = journalBlock('x', 'Inserted'), edited = journalBlock('a', 'Edited')
    const before = journalDocument([a, b, c])
    const after = replace ? journalDocument([x, edited]) : journalDocument([c, edited, x])
    const forward = replace ? [{ kind: 'document.replace', before, after }] : [
      { kind: 'block.update', id: 'a', before: a, after: edited },
      { kind: 'block.insert', index: 2, block: x },
      { kind: 'block.move', id: 'c', from: 3, to: 0 },
      { kind: 'block.remove', index: 2, block: b },
    ]
    const inverse = replace ? [{ kind: 'document.replace', before: after, after: before }] : [
      { kind: 'block.insert', index: 2, block: b },
      { kind: 'block.move', id: 'c', from: 0, to: 3 },
      { kind: 'block.remove', index: 2, block: x },
      { kind: 'block.update', id: 'a', before: edited, after: a },
    ]
    const h = journalFixture(before), name = replace ? 'document.render' : 'compound-edit'
    const result = h.engine.execute({ origin: 'plugin', name, selectionCommit: () => h.observe('selection.commit') }, tx => {
      if (replace) tx.replace(after)
      else { tx.update('a', edited); tx.insert(2, x); tx.move('c', 0); tx.remove('b') }
      return 'Author result'
    })
    assert.equal(result, 'Author result')
    assert.deepEqual(h.store.export(), after)
    assert.deepEqual(h.visible(), after)
    const generation = replace ? 2 : 1
    assert.deepEqual(h.stages.map(stage => stage.name), ['prepare', 'apply', 'selection.commit', 'finalize', 'publish'])
    assert.deepEqual(h.stages.slice(0, 2).map(stage => [stage.document, stage.revision, stage.generation, stage.undo, stage.redo]), [
      [before, 0, 1, false, false], [before, 0, 1, false, false],
    ])
    assert.deepEqual(h.stages.slice(2).map(stage => [stage.document, stage.visible, stage.revision, stage.generation, stage.undo, stage.redo]),
      Array.from({ length: 3 }, () => [after, after, 1, generation, true, false]))
    assert.deepEqual(h.history.peekUndo(), { id: 1, origin: 'plugin', name, changes: forward, selectionBefore: null, selectionAfter: null })
    assert.equal(h.engine.undo(), true)
    assert.deepEqual(h.store.export(), before)
    assert.deepEqual(h.visible(), before)
    assert.equal(h.engine.redo(), true)
    assert.deepEqual(h.store.export(), after)
    assert.deepEqual(h.visible(), after)
    assert.deepEqual(h.observations, [
      { sequence: 1, origin: 'plugin', action: 'commit', name, changes: forward, history: { canUndo: true, canRedo: false } },
      { sequence: 2, origin: 'history', action: 'undo', name, changes: inverse, history: { canUndo: false, canRedo: true } },
      { sequence: 3, origin: 'history', action: 'redo', name, changes: forward, history: { canUndo: true, canRedo: false } },
    ])
    assert.deepEqual(h.projections.slice(1), [
      { changes: inverse, origin: 'history', name, action: 'undo', direction: 'backward', generation: replace ? 3 : 1, revision: 2 },
      { changes: forward, origin: 'history', name, action: 'redo', direction: 'forward', generation: replace ? 4 : 1, revision: 3 },
    ])
    assert.equal(h.store.generation, replace ? 4 : 1)
    assert.equal(h.engine.phase, 'idle')
    assert.deepEqual(h.stages.filter(stage => stage.name === 'publish').map(stage => [stage.document, stage.visible, stage.revision]),
      [[after, after, 1], [before, before, 2], [after, after, 3]])
  })
}

for (const action of ['commit', 'undo', 'redo']) {
  test(`partially applied ${action} projection recovers the visible and canonical documents before a successful retry`, () => {
    const before = journalDocument([journalBlock('a', 'Alpha')])
    const after = journalDocument([journalBlock('a', 'Edited')])
    const h = journalFixture(before)
    const commit = () => h.engine.execute({ origin: 'user', name: 'edit' }, tx => tx.update('a', after.blocks[0]))
    if (action !== 'commit') commit()
    if (action === 'redo') h.engine.undo()
    const current = action === 'undo' ? after : before, next = action === 'undo' ? before : after
    const revision = h.store.revision, generation = h.store.generation
    const cursor = { undo: h.history.peekUndo(), redo: h.history.peekRedo() }
    const published = h.observations.length
    h.stages.length = 0
    const attempt = action === 'commit' ? commit : () => h.engine[action]()
    h.fail(true)
    assert.throws(attempt, error => error === h.failure)
    assert.deepEqual(h.stages.map(stage => stage.name), ['prepare', 'apply', 'recover', 'discard'])
    assert.deepEqual(h.stages.map(stage => stage.visible), [current, next, current, current])
    assert.deepEqual(h.visible(), current)
    assert.deepEqual(h.store.export(), current)
    assert.deepEqual({ undo: h.history.peekUndo(), redo: h.history.peekRedo() }, cursor)
    assert.equal(h.store.revision, revision)
    assert.equal(h.store.generation, generation)
    assert.equal(h.observations.length, published)
    assert.equal(h.engine.phase, 'idle')
    assert.equal(h.engine.health, 'ready')
    h.fail(false)
    attempt()
    assert.deepEqual(h.store.export(), next)
    assert.deepEqual(h.visible(), next)
    assert.equal(h.store.revision, revision + 1)
    assert.equal(h.observations.length, published + 1)
  })
}

// Invalid projection contracts are rejected before applying anything; the
// provisional owner still has to release any acquired resources.
for (const missing of ['apply', 'recover', 'finalize', 'discard']) {
  test(`incomplete projection without ${missing} cannot consume a redo branch`, () => {
    const calls = [], events = []
    let invalid = false
    const { store, history, engine } = harness({
      onCommit: event => events.push(event),
      projector: { prepare() {
        const plan = {
          apply() { calls.push('apply') },
          recover() { calls.push('recover') },
          finalize() { calls.push('finalize') },
          discard() { calls.push('discard') },
        }
        if (invalid) delete plan[missing]
        return plan
      } },
    })
    const edit = text => engine.execute({ origin: 'user', name: 'edit' }, tx => tx.update('a', block('a', text)))
    edit('First')
    edit('Second')
    assert.equal(engine.undo(), true)
    const before = store.export(), revision = store.revision
    const cursor = { undo: history.peekUndo(), redo: history.peekRedo() }
    const published = events.length
    calls.length = 0
    invalid = true
    assert.throws(() => edit('Rejected'), /Projector prepare\(\) must return apply\(\), recover\(\), finalize\(\), and discard\(\)/)
    assert.deepEqual(calls, missing === 'discard' ? [] : ['discard'])
    assert.deepEqual(store.export(), before)
    assert.equal(store.revision, revision)
    assert.deepEqual({ undo: history.peekUndo(), redo: history.peekRedo() }, cursor)
    assert.equal(events.length, published)
    assert.equal(engine.phase, 'idle')
    assert.equal(engine.health, 'ready')
    invalid = false
    assert.equal(engine.redo(), true)
    assert.equal(store.get('a').data.text, 'Second')
  })
}

test('failed recovery and disposal retain both original causes and retire the engine without restoring selection', () => {
  const original = new Error('Apply failed'), recover = new Error('Recovery failed'), discard = new Error('Disposal failed')
  const calls = [], restorations = [], events = []
  let reject = false
  const { store, history, engine } = harness({
    onCommit: event => events.push(event),
    selection: {
      capture: () => ({ anchor: { blockId: 'a', fieldKey: 'text', offset: 0 }, focus: { blockId: 'a', fieldKey: 'text', offset: 0 } }),
      restore: value => restorations.push(value),
    },
    projector: { prepare() { return {
      apply() { calls.push('apply'); if (reject) throw original },
      recover() { calls.push('recover'); throw recover },
      discard() { calls.push('discard'); throw discard },
      finalize() { calls.push('finalize') },
    } } },
  })
  const edit = text => engine.execute({ origin: 'user', name: 'edit' }, tx => tx.update('a', block('a', text)))
  edit('Accepted')
  const before = store.export(), previous = history.peekUndo()
  calls.length = 0
  reject = true
  assert.throws(() => edit('Rejected'), error => {
    assert.ok(error instanceof AggregateError)
    assert.deepEqual(error.errors, [original, recover, discard])
    return true
  })
  assert.deepEqual(calls, ['apply', 'recover', 'discard'])
  assert.deepEqual(restorations, [])
  assert.deepEqual(store.export(), before)
  assert.equal(store.revision, 1)
  assert.deepEqual(history.peekUndo(), previous)
  assert.equal(events.length, 1)
  assert.equal(engine.health, 'failed')
  assert.equal(engine.phase, 'failed')
  assert.throws(() => engine.undo(), /failed/)
  assert.throws(() => engine.clearHistory(), /failed/)
  assert.deepEqual(history.peekUndo(), previous)
})

for (const outcome of ['throw', 'reject']) {
  test(`selection continuation ${outcome} after commit cannot suppress finalization or publication`, async () => {
    const failure = new Error('Selection continuation failed')
    const diagnostics = [], errors = [], calls = []
    const { store, history, engine } = harness({
      diagnostics: {
        now() { return 1 }, threshold() { return Infinity },
        errorName(error) { errors.push(error); return error.name },
        emit(code, detail) { diagnostics.push({ code, ...detail }) },
      },
      projector: { prepare() { return {
        apply() { calls.push('apply') }, recover() { calls.push('recover') },
        discard() { calls.push('discard') }, finalize() { calls.push('finalize') },
      } } },
      onCommit(event) { calls.push(['publish', event.sequence, event.history]) },
    })
    const result = engine.execute({ origin: 'user', name: 'edit', selectionCommit() {
      calls.push(['selection', store.get('a').data.text, store.revision, history.canUndo])
      if (outcome === 'throw') throw failure
      return Promise.reject(failure)
    } }, tx => { tx.update('a', block('a', 'Accepted')); return 'author result' })
    assert.equal(result, 'author result')
    assert.deepEqual(calls, ['apply', ['selection', 'Accepted', 1, true], 'finalize', ['publish', 1, { canUndo: true, canRedo: false }]])
    await new Promise(resolve => setImmediate(resolve))
    assert.ok(errors.includes(failure), 'the original continuation error was lost')
    assert.equal(diagnostics.length, outcome === 'throw' ? 1 : 2)
    assert.ok(diagnostics.every(event => event.code === 'command.failed' && event.operation === 'transaction.selection.commit'))
    assert.equal(engine.health, 'ready')
    assert.equal(engine.phase, 'idle')
    assert.equal(engine.undo(), true)
    assert.equal(store.get('a').data.text, 'a')
    assert.equal(engine.redo(), true)
    assert.equal(store.get('a').data.text, 'Accepted')
  })
}
