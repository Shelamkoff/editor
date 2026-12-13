import test from 'node:test'
import assert from 'node:assert/strict'
import { NativeInputController } from '../../../core/NativeInputController.js'
import { DocumentStore } from '../../../core/DocumentStore.js'
import { HistoryStore } from '../../../core/HistoryStore.js'
import { TransactionEngine } from '../../../core/TransactionEngine.js'
import { DocumentRuntime } from '../../../core/DocumentRuntime.js'
import { createParagraphPlugin } from '@shelamkoff/rector-plugin-paragraph'

for (const replay of ['undo', 'redo']) {
  test(`native input after programmatic ${replay} preserves the replayed state as a separate undo boundary`, () => {
    const store = new DocumentStore({ version: '2.0.0', blocks: [
      { id: 'a', type: 'paragraph', dataVersion: 2, data: { text: '' } },
    ] })
    const history = new HistoryStore()
    const engine = new TransactionEngine({ store, history })
    const field = { value: '' }
    const owner = { blockId: 'a', fieldKey: 'text', mode: 'plain-text', element: field }
    // Only the projection adapter and clock are controlled. Real input,
    // transaction, document and history modules own grouping and replay.
    const root = {
      addEventListener() {},
      ownerDocument: { defaultView: { AbortController, performance: { now: () => 10 } } },
    }
    const runtime = {
      readOnly: false,
      syncBlockFromProjection(id, _operation, metadata) {
        engine.execute(metadata, tx => tx.update(id, { ...tx.get(id), data: { text: field.value } }))
      },
    }
    const input = new NativeInputController({
      root, runtime, reconciler: { resolveEditableTarget: target => target === field ? owner : null },
    })
    const type = text => {
      field.value = text
      input.handleInput({ target: field, inputType: 'insertText' })
    }
    try {
      type('A')
      if (replay === 'undo') {
        engine.execute({ origin: 'external', name: 'external change' }, tx => {
          tx.update('a', { ...tx.get('a'), data: { text: 'temporary' } })
        })
        engine.undo()
      } else {
        engine.undo()
        engine.redo()
      }
      type('AB')
      engine.undo()
      assert.equal(store.get('a').data.text, 'A')
      engine.undo()
      assert.equal(store.get('a').data.text, '')
    } finally { input.destroy() }
  })
}

// Model the browser-owned projection and clock only. Keep the actual schema,
// DocumentRuntime, transaction engine and history cursor under test, including
// the controller's selection-continuity callback on unchanged native input.
function authoringHistory(t) {
  const fields = new Map(), commits = []
  let time = 0, focusVersion = 0, bookmark
  const point = offset => ({ blockId: 'a', fieldKey: 'text', offset })
  const caret = offset => ({ anchor: point(offset), focus: point(offset) })
  const root = new EventTarget()
  const document = { defaultView: { AbortController, performance: { now: () => time } } }
  root.ownerDocument = document
  const fieldFor = id => fields.get(id)
  const createField = (id, value) => ({ key: 'text', blockId: id, fieldKey: 'text', mode: 'rich-text',
    element: { value, isConnected: true } })
  fields.set('a', createField('a', 'Alpha'))
  const choose = offset => { bookmark = caret(offset); document.activeElement = fieldFor('a').element }
  choose(5)
  root.contains = node => [...fields.values()].some(field => field.element === node)
  const selection = {
    capture: () => structuredClone(bookmark),
    restore(next) { bookmark = structuredClone(next); return true },
    setCaret(id, { fieldKey, offset }) {
      bookmark = { anchor: { blockId: id, fieldKey, offset }, focus: { blockId: id, fieldKey, offset } }
    },
  }
  const definition = createParagraphPlugin({ injectStyles: false })
  const runtime = new DocumentRuntime({
    registry: { defaultBlockType: 'paragraph', hasBlock: type => type === 'paragraph',
      getBlockDefinition: type => type === 'paragraph' ? definition : undefined, getInlineDefinition: () => undefined },
    data: { version: '2.0.0', blocks: [{ id: 'a', type: 'paragraph', dataVersion: 2, data: { text: 'Alpha' } }] },
    selection,
    projector: {
      readBlock(id) { return { data: { text: fieldFor(id).element.value } } },
      prepare({ draft }) {
        const before = fieldFor('a').element.value, after = draft.get('a').data.text
        return { apply() { fieldFor('a').element.value = after }, recover() { fieldFor('a').element.value = before }, finalize() {}, discard() {} }
      },
    },
    onCommit(event) { commits.push({ action: event.action, name: event.name }) },
  })
  const reconciler = {
    resolveEditableTarget(target) { return [...fields.values()].find(field => field.element === target) ?? null },
    getEditableField(id, key) { return key === 'text' ? fieldFor(id) : null },
  }
  const controller = new NativeInputController({ root, runtime, reconciler, selection, coalesceMs: 300,
    readNativeFocusVersion: () => focusVersion })
  t.after(() => { controller.destroy(); runtime.destroy() })
  const input = (value, offset, inputType = 'insertText') => {
    const target = fieldFor('a').element
    controller.handleBeforeInput({ target, inputType, isTrusted: true, defaultPrevented: false })
    target.value = value
    choose(offset)
    controller.handleInput({ target, inputType, isTrusted: true })
  }
  const snapshot = () => ({ text: runtime.get('a').data.text, selection: selection.capture(),
    undo: runtime.canUndo, redo: runtime.canRedo })
  return { runtime, input, choose, snapshot, commits, caret, controller,
    advance: ms => { time += ms }, moveFocus: () => { focusVersion++ },
    remount() { fields.set('a', createField('a', runtime.get('a').data.text)); document.activeElement = fieldFor('a').element },
  }
}

function state(h, text, offset, undo, redo) {
  assert.deepEqual(h.snapshot(), { text, selection: h.caret(offset), undo, redo })
}

test('native typing joins adjacent edits at the inclusive time boundary, but a moved caret starts a distinct undo action', t => {
  const h = authoringHistory(t)
  h.input('Alpha!', 6)
  h.advance(300)
  h.input('Alpha!?', 7)
  state(h, 'Alpha!?', 7, true, false)
  h.choose(1)
  h.advance(1)
  h.input('AXlpha!?', 2)
  state(h, 'AXlpha!?', 2, true, false)
  assert.equal(h.runtime.undo(), true)
  state(h, 'Alpha!?', 1, true, true)
  assert.equal(h.runtime.undo(), true)
  state(h, 'Alpha', 5, false, true)
  assert.equal(h.runtime.undo(), false)
  assert.equal(h.runtime.redo(), true)
  state(h, 'Alpha!?', 7, true, true)
  assert.equal(h.runtime.redo(), true)
  state(h, 'AXlpha!?', 2, true, false)
  assert.equal(h.runtime.redo(), false)
})

for (const [boundary, separate] of [
  ['elapsed coalescing interval', h => h.advance(301)],
  ['a newer native focus', h => h.moveFocus()],
  ['a remounted field with the same key', h => h.remount()],
]) {
  test(`native typing after ${boundary} retains two independently replayable author actions`, t => {
    const h = authoringHistory(t)
    h.input('Alpha!', 6)
    separate(h)
    h.input('Alpha!?', 7)
    state(h, 'Alpha!?', 7, true, false)
    assert.equal(h.runtime.undo(), true)
    state(h, 'Alpha!', 6, true, true)
    assert.equal(h.runtime.undo(), true)
    state(h, 'Alpha', 5, false, true)
    assert.equal(h.runtime.redo(), true)
    state(h, 'Alpha!', 6, true, true)
    assert.equal(h.runtime.redo(), true)
    state(h, 'Alpha!?', 7, true, false)
  })
}

test('unchanged trusted input advances selection continuity without creating a document transaction', t => {
  const h = authoringHistory(t)
  h.input('Alpha!', 6)
  h.input('Alpha!', 2)
  assert.deepEqual(h.commits, [{ action: 'commit', name: 'native-input' }])
  state(h, 'Alpha!', 2, true, false)
  h.input('AlXpha!', 3)
  state(h, 'AlXpha!', 3, true, false)
  assert.equal(h.runtime.undo(), true)
  state(h, 'Alpha', 5, false, true)
  assert.equal(h.runtime.redo(), true)
  state(h, 'AlXpha!', 3, true, false)
})

for (const [type, changed, offset, after] of [
  ['insertFromPaste', 'Alpha!XY', 8, 'Alpha!XY?'],
  ['insertFromDrop', 'Alpha!XY', 8, 'Alpha!XY?'],
  ['deleteByCut', 'Alpha', 5, 'Alpha?'],
]) {
  test(`${type} keeps its own history action between adjacent native typing actions`, t => {
    const h = authoringHistory(t)
    h.input('Alpha!', 6)
    h.input(changed, offset, type)
    h.input(after, offset + 1)
    assert.equal(h.runtime.undo(), true)
    state(h, changed, offset, true, true)
    assert.equal(h.runtime.undo(), true)
    state(h, 'Alpha!', 6, true, true)
    assert.equal(h.runtime.undo(), true)
    state(h, 'Alpha', 5, false, true)
    assert.equal(h.runtime.redo(), true)
    state(h, 'Alpha!', 6, true, true)
    assert.equal(h.runtime.redo(), true)
    state(h, changed, offset, true, true)
    assert.equal(h.runtime.redo(), true)
    state(h, after, offset + 1, true, false)
  })
}
