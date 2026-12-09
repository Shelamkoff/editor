import test from 'node:test'
import assert from 'node:assert/strict'
import { InlineCommandController } from './InlineCommandController.js'

const point = (blockId, offset) => ({ blockId, fieldKey: 'text', offset })
const bookmark = (blockId, offset) => ({ anchor: point(blockId, offset), focus: point(blockId, offset) })

// This fixture represents only the DocumentRuntime and native selection ports
// of the controller. It does not claim to implement a real DOM, store or
// history. Record the requested operation and supply the runtime's independent
// result, so returning an incorrect command cannot pass a focus-only test.
function fixture({ observer = () => {}, project = true, destination = 'a',
  destinationOffset = 8, paste = '#fff tail' } = {}) {
  let current = bookmark('a', 2), focusVersion = 0, changeDuringRead = false
  let nextReadFailure = null, reviseDuringRead = false
  const carets = [], afters = [], writes = [], commands = []
  const selection = {
    capture() {
      if (changeDuringRead) { changeDuringRead = false; focusVersion++ }
      if (reviseDuringRead) { reviseDuringRead = false; runtime.revision++ }
      if (nextReadFailure) {
        const error = nextReadFailure
        nextReadFailure = null
        throw error
      }
      return structuredClone(current)
    },
    setCaret(blockId, target) { carets.push({ blockId, ...target }); current = bookmark(blockId, target.offset) },
  }
  const runtime = {
    readOnly: false, health: 'ready', generation: 1, modeEpoch: 0, revision: 0,
    prepareExtensionValue: operation => operation(),
    insertInlineWidget(...args) { writes.push(['widget', ...args]); return 'new-widget' },
    replaceRichTextWithInlineSegments(...args) { writes.push(['segments', ...args]); return point(destination, destinationOffset) },
    interact(name, operation, after) {
      commands.push(name)
      const result = operation()
      if (project) {
        // DOM reconciliation can collapse the source caret before the
        // resulting history bookmark is prepared, with no user navigation.
        current = bookmark('a', 0)
        afters.push(after(result))
        this.revision++
      }
      observer({ setSelection: value => { current = value }, runtime: this,
        focusChanged() { focusVersion++ }, changeFocusDuringNextRead() { changeDuringRead = true },
        failNextSelectionRead(error) { nextReadFailure = error },
        changeRevisionDuringNextRead() { reviseDuringRead = true } })
      return result
    },
  }
  const definition = {
    schema: { createDefault: () => ({ value: '#fff' }) },
    paste: { patterns: [/^#[0-9a-f]{3}$/], fromMatch: value => ({ value }) },
  }
  const controller = new InlineCommandController({ runtime, selection, readNativeFocusVersion: () => focusVersion,
    registry: { inlineTypes: ['color'], getInlineDefinition: () => definition },
  })
  const perform = kind => {
    if (kind === 'insert') return controller.insert('color')
    if (kind === 'paste') return controller.pasteText(paste)
    current = bookmark('a', 4)
    destinationOffset = 2
    return controller.commitTypedPattern('#fff', { blockId: 'a', fieldKey: 'text', range: { start: 0, end: 4 } }, ' ')
  }
  return { perform, carets, afters, writes, commands }
}

const color = { kind: 'widget', type: 'color', data: { value: '#fff' } }
const plans = {
  insert: { command: 'inline.insert', write: ['widget', 'a', 'text', { start: 2, end: 2 }, 'color', { value: '#fff' }, { trailingText: '' }], offset: 3 },
  paste: { command: 'inline.paste', write: ['segments', 'a', 'text', { start: 2, end: 2 }, [color, { kind: 'text', text: ' tail' }]], offset: 8 },
  typed: { command: 'inline.typed-pattern', write: ['segments', 'a', 'text', { start: 0, end: 4 }, [color, { kind: 'text', text: ' ' }]], offset: 2 },
}
function assertCommittedPlan(h, action) {
  const plan = plans[action]
  assert.deepEqual(h.commands, [plan.command])
  assert.deepEqual(h.writes, [plan.write])
  assert.deepEqual(h.afters, [bookmark('a', plan.offset)], 'the history selection must match the accepted command result')
}

test('multiline paste may complete in its newly created field while the untouched projection caret stays in the source', () => {
  const h = fixture({ destination: 'new-block', destinationOffset: 4, paste: '#fff\nTail' })
  assert.equal(h.perform('paste'), true)
  assert.deepEqual(h.commands, ['inline.paste'])
  assert.deepEqual(h.writes, [['segments', 'a', 'text', { start: 2, end: 2 }, [color, { kind: 'text', text: '\nTail' }]]])
  assert.deepEqual(h.carets, [point('new-block', 4)])
  assert.deepEqual(h.afters, [bookmark('new-block', 4)])
})

for (const action of ['insert', 'paste', 'typed']) {
  test(`${action} preserves a newer same-field directed selection published after projection`, () => {
    const h = fixture({ observer({ setSelection }) {
      setSelection({ anchor: point('a', 7), focus: point('a', 1) })
    } })
    assert.equal(h.perform(action), true)
    assertCommittedPlan(h, action)
    assert.deepEqual(h.carets, [], 'completion overwrote an accepted observer selection')
  })
  test(`${action} may restore after its own projection changed the old native offset`, () => {
    const h = fixture()
    assert.equal(h.perform(action), true)
    assertCommittedPlan(h, action)
    assert.deepEqual(h.carets, [point('a', plans[action].offset)])
  })
  for (const [description, observer] of [
    ['the focus owner changed without changing the saved selection', ({ focusChanged }) => focusChanged()],
    ['reading the native selection itself changed focus', ({ changeFocusDuringNextRead }) => changeFocusDuringNextRead()],
  ]) {
    test(`${action} preserves a successful transaction but does not restore focus when ${description}`, () => {
      const h = fixture({ observer })
      assert.equal(h.perform(action), true)
      assertCommittedPlan(h, action)
      assert.deepEqual(h.carets, [], 'the completed command reclaimed a newer native focus owner')
    })
  }
}

test('a successful command without a projection callback may still complete its planned inline caret', () => {
  const h = fixture({ project: false })
  assert.equal(h.perform('paste'), true)
  assert.deepEqual(h.commands, [plans.paste.command])
  assert.deepEqual(h.writes, [plans.paste.write])
  assert.deepEqual(h.carets, [point('a', 8)])
  assert.deepEqual(h.afters, [], 'fixture incorrectly invoked a skipped projection stage')
})


for (const action of ['insert', 'paste', 'typed']) {
  test(`${action} remains committed when the post-commit selection reader fails`, () => {
    const failure = new Error('Selection host became unavailable')
    const h = fixture({ observer({ failNextSelectionRead }) { failNextSelectionRead(failure) } })
    assert.equal(h.perform(action), true)
    assertCommittedPlan(h, action)
    assert.deepEqual(h.carets, [], 'an unavailable native selection cannot be restored')
  })
  test(`${action} cannot restore its previous caret when reading the committed selection advances the revision`, () => {
    const h = fixture({ observer({ changeRevisionDuringNextRead }) { changeRevisionDuringNextRead() } })
    assert.equal(h.perform(action), true)
    assertCommittedPlan(h, action)
    assert.deepEqual(h.carets, [], 'a newer document revision owns the caret')
  })
}
