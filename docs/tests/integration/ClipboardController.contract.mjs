import test from 'node:test'
import assert from 'node:assert/strict'
import { setImmediate } from 'node:timers/promises'
import { getEventListeners } from 'node:events'
import { ClipboardController } from '../../../core/ClipboardController.js'
import { SelectionController } from '../../../core/SelectionController.js'
import { DocumentRuntime } from '../../../core/DocumentRuntime.js'
import { createCodePlugin } from '@shelamkoff/rector-plugin-code'
import { createRawPlugin } from '@shelamkoff/rector-plugin-raw'

const mime = 'application/x-rector-fragment'
const authored = {
  version: '2.0.0', blocks: [
    { id: 'first', type: 'code', dataVersion: 1, data: { code: 'const x = 42;\n', language: 'javascript' }, tunes: { textAlign: 'right' } },
    { id: 'second', type: 'raw', dataVersion: 1, data: { html: '<article>Alpha &amp; Bravo</article>' } },
    { id: 'last', type: 'code', dataVersion: 1, data: { code: 'print("Keep me")', language: 'python' } },
  ],
}
const transfer = { version: 2, parts: [
  { kind: 'block', block: { type: 'code', dataVersion: 1, data: { code: 'const x = 42;\n', language: 'javascript' }, tunes: { textAlign: 'right' } } },
  { kind: 'block', block: { type: 'raw', dataVersion: 1, data: { html: '<article>Alpha &amp; Bravo</article>' } } },
] }

// Keep the runtime, schemas, logical selection, transfer encoding and history
// real. Only the platform clipboard and whole-block presentation are ports.
// This fixture intentionally has no native Range or HTML clipboard projection.
function editor(t, { data = authored, readOnly = false, paste } = {}) {
  let controller, serial = 0
  const requests = [], commits = []
  const code = createCodePlugin({ injectStyles: false }), raw = createRawPlugin({ injectStyles: false })
  const definition = paste ? { ...code, capabilities: { ...code.capabilities, paste } } : code
  const definitions = new Map([['code', definition], ['raw', raw]])
  const registry = {
    defaultBlockType: 'code', blockTypes: ['code', 'raw'],
    hasBlock: type => definitions.has(type), getBlockDefinition: type => definitions.get(type), getInlineDefinition: () => undefined,
  }
  const document = Object.assign(new EventTarget(), { defaultView: { AbortController } })
  const root = Object.assign(new EventTarget(), { ownerDocument: document, contains: target => target === root,
    classList: { add() {}, remove() {} } })
  const view = { currentId: null, selectedIds: [], select(ids) { this.selectedIds = [...ids] }, clearSelection() { this.selectedIds = [] },
    reconcileInteraction() {}, setCurrent(id) { this.currentId = id }, focus(id, caret) { requests.push([id, caret]); return true } }
  const reconciler = { getElement: () => null, getEditableFields: () => [], resolveEditableTarget: () => null }
  const selection = { capture: () => null, restore: () => true }
  const runtime = new DocumentRuntime({ registry, data, readOnly, createId: prefix => prefix + '-new-' + ++serial,
    onCommit(event) { commits.push({ name: event.name, action: event.action }); controller?.handleTransaction(event) } })
  const crossSelection = new SelectionController({ root, runtime, reconciler, view })
  controller = new ClipboardController({ root, runtime, registry, reconciler, view, selection, crossSelection })
  t.after(() => { controller.destroy(); crossSelection.destroy(); runtime.destroy() })
  function dispatch(type, data) {
    const event = Object.assign(new Event(type, { cancelable: true }), { clipboardData: data })
    root.dispatchEvent(event)
    return event.defaultPrevented
  }
  // Save time is generated per call, not part of clipboard/history identity.
  const saved = () => { const { time, ...document } = runtime.save(); return document }
  return { controller, root, runtime, crossSelection, view, commits, requests, dispatch, saved }
}

function clipboard(initial = {}, files = []) {
  const values = new Map(Object.entries(initial)), reads = []
  return { values, reads, files,
    get types() { return [...values.keys(), ...(files.length ? ['Files'] : [])] },
    getData(type) { reads.push(type); return values.get(type) ?? '' },
    setData(type, value) { values.set(type, value) },
  }
}

test('read-only whole-block Copy exports the exact private fragment without creating a history action', t => {
  const h = editor(t, { readOnly: true }), out = clipboard()
  h.crossSelection.selectBlocks(['first', 'second'])
  assert.equal(h.dispatch('copy', out), true)
  assert.deepEqual(JSON.parse(out.values.get(mime)), transfer)
  assert.deepEqual(out.reads, [mime], 'canonical write must be acknowledged by the clipboard')
  assert.deepEqual(h.saved(), authored)
  assert.deepEqual(h.view.selectedIds, ['first', 'second'])
  assert.equal(h.runtime.canUndo, false)
  assert.deepEqual(h.commits, [])
})

for (const failure of ['throws', 'ignores', 'alters']) {
  test(`whole-block Cut with a clipboard that ${failure} its private write must preserve the document and selection`, t => {
    const h = editor(t), out = clipboard()
    h.crossSelection.selectBlocks(['first', 'second'])
    const setData = out.setData
    let attempted = 0
    out.setData = (type, value) => {
      if (type !== mime) return setData(type, value)
      attempted++
      if (failure === 'throws') throw new Error('Clipboard writer failed')
      if (failure === 'alters') setData(type, value + ' ')
    }
    assert.equal(h.dispatch('cut', out), true, 'the editor owns this deletion gesture')
    assert.equal(attempted, 1)
    assert.deepEqual(h.saved(), authored)
    assert.deepEqual(h.view.selectedIds, ['first', 'second'])
    assert.equal(h.runtime.canUndo, false)
    assert.deepEqual(h.commits, [])
    // Positive control: the same retained logical selection can be cut when
    // the platform actually accepts the canonical fragment.
    out.setData = setData
    assert.equal(h.dispatch('cut', out), true)
    assert.deepEqual(JSON.parse(out.values.get(mime)), transfer)
    assert.deepEqual(h.saved().blocks, [authored.blocks[2]])
    assert.equal(h.runtime.canUndo, true)
    assert.deepEqual(h.view.selectedIds, [])
  })
}

test('Cut and a private Paste into another selected block preserve exact data and replay each action independently', async t => {
  const h = editor(t), out = clipboard()
  h.crossSelection.selectBlocks(['first', 'second'])
  assert.equal(h.dispatch('cut', out), true)
  assert.deepEqual(JSON.parse(out.values.get(mime)), transfer)
  assert.deepEqual(h.saved().blocks, [authored.blocks[2]])
  assert.equal(h.runtime.canUndo, true)
  assert.deepEqual(h.view.selectedIds, [])
  await setImmediate()

  // Use a literal external wire witness, not the result of the encoder under
  // test. An identical defect in Copy and Paste cannot hide in a round-trip.
  const incoming = clipboard({ [mime]: JSON.stringify(transfer), 'text/plain': 'Must not use this fallback' })
  h.crossSelection.selectBlocks(['last'])
  assert.equal(h.dispatch('paste', incoming), true)
  const replaced = { version: '2.0.0', blocks: [
    { id: 'code-new-1', ...transfer.parts[0].block },
    { id: 'raw-new-2', ...transfer.parts[1].block },
  ] }
  assert.deepEqual(h.saved(), replaced)
  assert.deepEqual(incoming.reads, [mime])
  assert.deepEqual(h.view.selectedIds, [])
  assert.equal(h.view.currentId, 'raw-new-2')
  assert.deepEqual(h.commits.map(event => event.action), ['commit', 'commit'])
  assert.equal(h.runtime.undo(), true)
  assert.deepEqual(h.saved().blocks, [authored.blocks[2]])
  assert.equal(h.runtime.undo(), true)
  assert.deepEqual(h.saved(), authored)
  assert.equal(h.runtime.canUndo, false)
  assert.equal(h.runtime.redo(), true)
  assert.deepEqual(h.saved().blocks, [authored.blocks[2]])
  assert.equal(h.runtime.redo(), true)
  assert.deepEqual(h.saved(), replaced)
  assert.equal(h.runtime.canRedo, false)
})

for (const outcome of ['fulfilled', 'declined', 'rejected']) {
  test(`file Paste with a ${outcome} second resolver publishes only a fully accepted batch`, async t => {
    const files = [new File(['Alpha'], 'alpha.txt'), new File(['Bravo'], 'bravo.txt')]
    const calls = [], warnings = []
    const failure = new Error('Provider failed')
    t.mock.method(console, 'warn', (...args) => warnings.push(args))
    const h = editor(t, { paste: { accepts: input => input.kind === 'file',
      resolve(input, context) {
        return new Promise((resolve, reject) => calls.push({ input, context, resolve, reject }))
      } } })
    const out = clipboard({}, files)
    h.crossSelection.selectBlocks(['first', 'second'])
    assert.equal(h.dispatch('paste', out), true)
    assert.equal(calls.length, 1)
    assert.equal(calls[0].input.file, files[0])
    assert.ok(calls[0].context.signal instanceof AbortSignal && !calls[0].context.signal.aborted)
    calls[0].resolve({ kind: 'block', data: { code: 'Alpha', language: 'auto' } })
    await setImmediate()
    assert.equal(calls.length, 2)
    assert.equal(calls[1].input.file, files[1])
    assert.equal(calls[1].context.signal, calls[0].context.signal)
    assert.deepEqual(h.saved(), authored, 'a pending batch committed a partial result')
    assert.deepEqual(h.view.selectedIds, ['first', 'second'])
    assert.equal(h.runtime.canUndo, false)
    if (outcome === 'fulfilled') calls[1].resolve({ kind: 'block', data: { code: 'Bravo', language: 'auto' } })
    else if (outcome === 'declined') calls[1].resolve(null)
    else calls[1].reject(failure)
    await setImmediate()
    assert.equal(warnings.length, outcome === 'rejected' ? 1 : 0)
    if (outcome === 'rejected') assert.equal(warnings[0][1], failure)
    if (outcome !== 'fulfilled') {
      assert.deepEqual(h.saved(), authored)
      assert.deepEqual(h.commits, [])
      assert.equal(h.runtime.canUndo, false)
      assert.deepEqual(h.view.selectedIds, ['first', 'second'])
      return
    }
    const accepted = { version: '2.0.0', blocks: [
      { id: 'code-new-1', type: 'code', dataVersion: 1, data: { code: 'Alpha', language: 'auto' } },
      { id: 'code-new-2', type: 'code', dataVersion: 1, data: { code: 'Bravo', language: 'auto' } },
      authored.blocks[2],
    ] }
    assert.deepEqual(h.saved(), accepted)
    assert.deepEqual(h.commits.map(event => event.action), ['commit'])
    assert.deepEqual(h.view.selectedIds, [])
    assert.equal(h.runtime.undo(), true)
    assert.deepEqual(h.saved(), authored)
    assert.equal(h.runtime.canUndo, false)
    assert.equal(h.runtime.redo(), true)
    assert.deepEqual(h.saved(), accepted)
    assert.equal(h.runtime.canRedo, false)
  })
}

for (const retirement of ['new selected blocks', 'new committed revision']) {
  test(`pending file Paste cannot overwrite ${retirement}`, async t => {
    const calls = []
    const h = editor(t, { paste: { accepts: input => input.kind === 'file',
      resolve(input, context) {
        return new Promise(resolve => calls.push({ input, context, resolve }))
      } } })
    const file = new File(['Pending'], 'pending.txt')
    h.crossSelection.selectBlocks(['first', 'second'])
    assert.equal(h.dispatch('paste', clipboard({}, [file])), true)
    assert.equal(calls.length, 1)
    assert.equal(calls[0].input.file, file)
    assert.equal(calls[0].context.signal.aborted, false)
    let expected = authored
    if (retirement === 'new selected blocks') h.crossSelection.selectBlocks(['last'])
    else {
      h.runtime.update('last', () => ({ data: { code: 'New edit', language: 'python' } }))
      expected = { version: '2.0.0', blocks: [authored.blocks[0], authored.blocks[1],
        { id: 'last', type: 'code', dataVersion: 1, data: { code: 'New edit', language: 'python' } }] }
      assert.equal(calls[0].context.signal.aborted, true, 'committed revision must notify the actual provider')
    }
    calls[0].resolve({ kind: 'block', data: { code: 'Retired result', language: 'auto' } })
    await setImmediate()
    assert.deepEqual(h.saved(), expected)
    assert.equal(h.commits.length, retirement === 'new selected blocks' ? 0 : 1)
    assert.deepEqual(h.view.selectedIds, retirement === 'new selected blocks' ? ['last'] : ['first', 'second'])
  })
}

test('destroy retires pending clipboard work and releases actual subscriptions without affecting another editor', async t => {
  const requests = [], externalEvents = []
  const first = editor(t, { paste: { accepts: input => input.kind === 'file',
    resolve(input, context) { return new Promise(resolve => requests.push({ input, context, resolve })) } } })
  const second = editor(t)
  const types = ['copy', 'cut', 'paste']
  const external = event => externalEvents.push(event.type)
  const siblingSubscriptions = types.map(type => getEventListeners(second.root, type))
  for (const [index, type] of types.entries()) {
    first.root.addEventListener(type, external)
    assert.equal(getEventListeners(first.root, type).length, 2)
    assert.equal(siblingSubscriptions[index].length, 1)
  }
  first.crossSelection.selectBlocks(['first', 'second'])
  const file = new File(['Pending'], 'pending.txt')
  assert.equal(first.dispatch('paste', clipboard({}, [file])), true)
  assert.equal(requests.length, 1)
  assert.equal(requests[0].input.file, file)
  const signal = requests[0].context.signal
  assert.equal(signal.aborted, false)
  first.controller.destroy()
  first.controller.destroy()
  assert.equal(signal.aborted, true)
  for (const [index, type] of types.entries()) {
    assert.deepEqual(getEventListeners(first.root, type), [external])
    assert.deepEqual(getEventListeners(second.root, type), siblingSubscriptions[index])
    const out = clipboard()
    assert.equal(first.dispatch(type, out), false)
    assert.deepEqual([...out.values], [])
  }
  requests[0].resolve({ kind: 'block', data: { code: 'Retired data', language: 'auto' } })
  await setImmediate()
  assert.deepEqual(externalEvents, ['paste', 'copy', 'cut', 'paste'])
  assert.deepEqual(first.saved(), authored)
  assert.deepEqual(first.commits, [])
  assert.equal(first.runtime.canUndo, false)
  second.crossSelection.selectBlocks(['first', 'second'])
  const out = clipboard()
  assert.equal(second.dispatch('copy', out), true)
  assert.deepEqual(JSON.parse(out.values.get(mime)), transfer)
  assert.deepEqual(second.saved(), authored)
  assert.deepEqual(second.commits, [])
})
