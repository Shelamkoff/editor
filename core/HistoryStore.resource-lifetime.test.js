import test from 'node:test'
import assert from 'node:assert/strict'
import { HistoryStore } from './HistoryStore.js'

const url = label => 'blob:https://example.test/' + label + '/end'
const values = Object.fromEntries(['initial', 'shared', 'second', 'pending', 'branch', 'absent'].map(key => [key, url(key)]))
const block = value => ({ id: 'a', type: 'opaque', data: { value } })
const record = (id, before, after) => ({
  id, origin: 'user', name: 'edit',
  changes: [{ kind: 'block.update', id: 'a', before: block(before), after: block(after) }],
})

function assertState(history, undo, redo, retained) {
  assert.equal(history.undoDepth, undo.length)
  assert.equal(history.redoDepth, redo.length)
  assert.equal(history.canUndo, undo.length > 0)
  assert.equal(history.canRedo, redo.length > 0)
  assert.deepEqual(history.peekUndo(), undo.at(-1))
  assert.deepEqual(history.peekRedo(), redo.at(-1))
  // Literal independent ownership inventory: do not call the production
  // reference collector to calculate the expected set of reachable URLs.
  for (const [label, value] of Object.entries(values)) {
    assert.equal(history.retainsObjectURL(value), retained.includes(label), 'resource ' + label)
  }
}

for (const mode of ['record', 'undo', 'redo']) {
  test('uncommitted and stale ' + mode + ' plans cannot change committed resource ownership', () => {
    const history = new HistoryStore({ maxStack: 2 })
    const first = record(1, values.initial, values.shared)
    const second = record(2, values.shared, values.second)
    const pending = record(3, values.shared, values.pending)
    const branch = record(4, values.shared, values.branch)
    history.push(first)
    history.push(second)
    if (mode === 'redo') assert.equal(history.commitUndo(), true)
    const undo = mode === 'redo' ? [first] : [first, second]
    const redo = mode === 'redo' ? [second] : []
    const plan = mode === 'record' ? history.prepareRecord(pending) : history.prepareReplay(mode)
    assert.ok(plan)
    assertState(history, undo, redo, ['initial', 'shared', 'second'])

    // Retire the plan by accepting a new edit, then prove both its current
    // and future resource ownership remain intact after repeated stale calls.
    history.push(branch)
    const current = mode === 'redo' ? [first, branch] : [second, branch]
    const retained = mode === 'redo' ? ['initial', 'shared', 'branch'] : ['shared', 'second', 'branch']
    assertState(history, current, [], retained)
    for (let attempt = 0; attempt < 2; attempt++) {
      assert.throws(() => plan.commit(), /stale/i)
      assertState(history, current, [], retained)
    }
    assert.equal(history.commitUndo(), true)
    assertState(history, current.slice(0, -1), [branch], retained)
    assert.equal(history.commitUndo(), true)
    assertState(history, [], [branch, current[0]], retained)
    assert.equal(history.commitRedo(), true)
    assertState(history, [current[0]], [branch], retained)
    assert.equal(history.commitRedo(), true)
    assertState(history, current, [], retained)
    history.clear()
    assertState(history, [], [], [])
    assert.throws(() => plan.commit(), /stale/i)
    assertState(history, [], [], [])
  })
}

test('repeating accepted record and replay commits never creates a hidden resource owner', () => {
  const history = new HistoryStore({ maxStack: 1 })
  const first = record(1, values.initial, values.shared)
  const second = record(2, values.shared, values.second)
  const recordPlan = history.prepareRecord(first)
  assertState(history, [], [], [])
  recordPlan.commit()
  assertState(history, [first], [], ['initial', 'shared'])
  recordPlan.commit()
  const undoPlan = history.prepareReplay('undo')
  undoPlan.commit()
  assertState(history, [], [first], ['initial', 'shared'])
  undoPlan.commit()
  const redoPlan = history.prepareReplay('redo')
  redoPlan.commit()
  assertState(history, [first], [], ['initial', 'shared'])
  redoPlan.commit()

  history.push(second)
  // Repeating even a successfully committed but obsolete plan must not
  // resurrect an evicted resource or keep it alive after the last owner.
  for (const plan of [recordPlan, undoPlan, redoPlan]) {
    plan.commit()
    assertState(history, [second], [], ['shared', 'second'])
  }
  history.push(record(3, 'ordinary before', 'ordinary after'))
  assertState(history, [record(3, 'ordinary before', 'ordinary after')], [], [])
})
