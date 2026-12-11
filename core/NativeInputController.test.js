import test from 'node:test'
import assert from 'node:assert/strict'
import { getEventListeners } from 'node:events'

import { NativeInputController } from './NativeInputController.js'

function harness(options = {}) {
  const calls = []
  let now = 0, focusVersion = 0
  const field = {
    parentNode: null,
    contains(node) {
      for(let cursor=node;cursor;cursor=cursor.parentNode)if(cursor===this)return true
      return false
    },
  }
  const child = { parentNode: field }
  const reconciler = {
    resolveEditableTarget(target) {
      // Model the current BlockReconciler invariant: an inline widget cannot
      // borrow its parent field through the widget root itself.
      if (options.rejectWidgetTargets && target?.closest?.('[data-inline-plugin]')) return null
      for (let node = target; node; node = node.parentNode) {
        if (node === field) return {
          blockId: 'b1',
          fieldKey: 'text',
          element: field,
          mode: options.mode ?? 'rich-text',
        }
      }
      return null
    },
    getEditableField(id,key) {
      return id === 'b1' && key === 'text' ? {element:field,mode:options.mode ?? 'rich-text'} : null
    },
  }
  const runtime = {
    readOnly: false,
    undo() { calls.push({ history: 'undo' }); return true },
    redo() { calls.push({ history: 'redo' }); return true },
    syncBlockFromProjection(id, operation, metadata) {
      operation()
      calls.push({ id, metadata })
    },
  }
  const root = Object.assign(new EventTarget(), {
    ownerDocument: { defaultView: { AbortController, performance: { now: () => now } } },
    contains(node) { return field.contains(node) },
  })
  const controller = new NativeInputController({
    root,
    runtime,
    reconciler,
    crossSelection: options.crossSelection ?? null,
    projection: options.projection ?? null,
    inlineWidgetInput: options.inlineWidgetInput ?? null,
    selection: options.selection ?? null,
    coalesceMs: options.coalesceMs ?? 300,
    readNativeFocusVersion: () => focusVersion,
  })
  return {
    calls,
    root,
    field,
    child,
    runtime,
    reconciler,
    controller,
    advance(ms) { now += ms },
    moveFocus() { focusVersion++ },
  }
}

test('a changed document retires stale composition before native history and late completion', async () => {
  for (const property of ['generation', 'revision', 'modeEpoch']) {
    const { controller, runtime, field, calls } = harness()
    Object.assign(runtime, { generation: 1, revision: 2, modeEpoch: 3 })
    controller.handleCompositionStart({ target: field, isTrusted: true })
    runtime[property]++
    controller.handleTransaction?.()
    let prevented = false
    controller.handleBeforeInput({
      target: field, inputType: 'historyUndo',
      preventDefault() { prevented = true },
    })
    assert.equal(prevented, true, property)
    assert.equal(controller.isComposing, false, property)
    controller.handleCompositionEnd({ target: field, data: 'late' })
    await Promise.resolve()
    assert.deepEqual(calls, [{ history: 'undo' }], property)
    controller.destroy()
  }
})

test('unchanged document reconciliation preserves an active composition', async () => {
  const { controller, runtime, field, calls } = harness()
  Object.assign(runtime, { generation: 1, revision: 2, modeEpoch: 3 })
  controller.handleCompositionStart({ target: field, isTrusted: true })
  controller.handleTransaction?.()
  assert.equal(controller.isComposing, true)
  let prevented = false
  controller.handleBeforeInput({ target: field, inputType: 'historyUndo', preventDefault() { prevented = true } })
  assert.equal(prevented, false)
  controller.handleCompositionEnd({ target: field, data: 'confirmed' })
  await Promise.resolve()
  assert.equal(calls.length, 1)
  assert.equal(calls[0].metadata.name, 'native-input')
  controller.destroy()
})

test('a matching trusted field input hands off its captured descriptor only for canonical no-op completion', () => {
  const state = harness({ selection: { capture: () => null } })
  Object.assign(state.runtime, { generation: 1, revision: 2, modeEpoch: 3 })
  const descriptor = Object.freeze({ key: 'text', element: state.field, mode: 'rich-text' })
  const completed = [], captures = []
  state.reconciler.getEditableField = (id, key) => { captures.push([id, key]); return descriptor }
  state.reconciler.completeFieldProjection = (id, field) => completed.push([id, field])
  const before = { target: state.field, inputType: 'insertText', isTrusted: true, defaultPrevented: false }
  state.controller.handleBeforeInput(before)
  state.controller.handleInput({ target: state.field, inputType: 'insertText', isTrusted: true })
  const metadata = state.calls.at(-1).metadata
  assert.deepEqual(captures, [['b1', 'text']])
  state.reconciler.getEditableField = () => { throw new Error('The finalizer must not recapture a later descriptor') }
  metadata.finalizeNativeProjection({}, true)
  assert.deepEqual(completed, [], 'Changed source fields retain their later schema/hydration owner')
  metadata.finalizeNativeProjection({}, false)
  assert.equal(completed.length, 1)
  assert.equal(completed[0][0], 'b1')
  assert.equal(completed[0][1], descriptor)
})

test('synthetic, cancelled or stale ordinary input cannot acquire semantic no-op completion', () => {
  const variants = [
    { name: 'synthetic pair', beforeTrusted: false, inputTrusted: false },
    { name: 'synthetic beforeinput', beforeTrusted: false },
    { name: 'synthetic input', inputTrusted: false },
    { name: 'cancelled', invalidate(before) { before.defaultPrevented = true } },
    { name: 'stale mode', invalidate(_before, runtime) { runtime.modeEpoch++ } },
    { name: 'stale revision', invalidate(_before, runtime) { runtime.revision++ } },
  ]
  for (const variant of variants) {
    const state = harness({ selection: { capture: () => null } })
    Object.assign(state.runtime, { generation: 1, revision: 2, modeEpoch: 3 })
    const before = { target: state.field, inputType: 'insertText', isTrusted: variant.beforeTrusted ?? true, defaultPrevented: false }
    const input = { target: state.field, inputType: 'insertText', isTrusted: variant.inputTrusted ?? true }
    state.reconciler.getEditableField = () => { throw new Error('Invalid input cannot capture a completion descriptor') }
    state.controller.handleBeforeInput(before)
    variant.invalidate?.(before, state.runtime)
    state.controller.handleInput(input)
    assert.equal(state.calls.at(-1).metadata.finalizeNativeProjection, undefined, variant.name)
  }
})

test('nonretained source input does not acquire the ordinary no-op finalizer', () => {
  for (const inputType of ['insertFromPaste', 'insertFromDrop', 'deleteByCut']) {
    const state = harness({ selection: { capture: () => null } })
    const before = { target: state.field, inputType, isTrusted: true, defaultPrevented: false }
    state.reconciler.getEditableField = () => { throw new Error('Nonretained source must keep canonical completion ownership') }
    state.controller.handleBeforeInput(before)
    state.controller.handleInput({ target: state.field, inputType, isTrusted: true })
    const metadata = state.calls.at(-1).metadata
    assert.equal(metadata.preserveSourceProjection, false, inputType)
    assert.equal(metadata.finalizeNativeProjection, undefined, inputType)
  }
})

test('beforeinput replaces an active cross-block selection atomically', () => {
  const replacements = []
  const crossSelection = {
    active: true,
    replace(replacement) {
      replacements.push(replacement)
      return true
    },
  }
  const { calls, child, controller } = harness({ crossSelection })
  let prevented = 0
  let stopped = 0

  controller.handleBeforeInput({
    target: child,
    inputType: 'insertText',
    data: 'X',
    isComposing: false,
    preventDefault() { prevented++ },
    stopImmediatePropagation() { stopped++ },
  })

  assert.deepEqual(replacements, [{ kind: 'text', text: 'X' }])
  assert.equal(prevented, 1)
  assert.equal(stopped, 1)
  assert.equal(calls.length, 0)
})

test('beforeinput historyUndo/historyRedo route only for registered document fields', () => {
  const { calls, child, controller } = harness()
  for (const [inputType, expected] of [['historyUndo', 'undo'], ['historyRedo', 'redo']]) {
    let prevented = false
    controller.handleBeforeInput({
      target: child,
      inputType,
      isComposing: false,
      preventDefault() { prevented = true },
    })
    assert.equal(prevented, true)
    assert.equal(calls.at(-1).history, expected)
  }

  const count = calls.length
  let outsidePrevented = false
  controller.handleBeforeInput({
    target: { parentNode: null },
    inputType: 'historyUndo',
    isComposing: false,
    preventDefault() { outsidePrevented = true },
  })
  assert.equal(outsidePrevented, false)
  assert.equal(calls.length, count)
})

test('ordinary beforeinput does not consume a collapsed single-field edit', () => {
  const crossSelection = {
    active: false,
    replace() { throw new Error('inactive cross selection must not replace input') },
  }
  const { child, controller } = harness({ crossSelection })
  let prevented = false

  controller.handleBeforeInput({
    target: child,
    inputType: 'insertText',
    data: 'X',
    isComposing: false,
    preventDefault() { prevented = true },
  })

  assert.equal(prevented, false)
})

test('keyless beforeinput deletion consumes the entire active document range', () => {
  for (const inputType of ['deleteContentBackward', 'deleteContentForward', 'deleteWordBackward', 'deleteWordForward']) {
    const replacements = []
    const { child, controller, calls } = harness({ crossSelection: {
      active: true,
      replace(value) { replacements.push(value); return true },
    } })
    let prevented = false
    controller.handleBeforeInput({ target: child, inputType,
      preventDefault() { prevented = true }, stopImmediatePropagation() {},
    })
    assert.equal(prevented, true, inputType)
    assert.deepEqual(replacements, [{ kind: 'text', text: '' }])
    assert.deepEqual(calls, [])
    controller.destroy()
  }
})

test('auxiliary beforeinput retains native ownership while a cross-block range is active', () => {
  const replacements = []
  const { calls, controller } = harness({ crossSelection: {
    active: true,
    replace(value) { replacements.push(value) },
  } })
  let prevented = false
  let stopped = false
  controller.handleBeforeInput({
    target: { parentNode: null }, inputType: 'insertText', data: '24',
    preventDefault() { prevented = true },
    stopImmediatePropagation() { stopped = true },
  })
  assert.deepEqual(replacements, [])
  assert.deepEqual(calls, [])
  assert.equal(prevented, false)
  assert.equal(stopped, false)
})

test('plain text input keeps the browser-owned source projection in place', () => {
  const { calls, child, controller } = harness({ mode: 'plain-text' })
  controller.handleBeforeInput({
    target: child,
    inputType: 'insertText',
    isComposing: false,
  })
  controller.handleInput({
    target: child,
    inputType: 'insertText',
    isComposing: false,
  })

  assert.equal(calls.length, 1)
  assert.deepEqual(calls[0], {
    id: 'b1',
    metadata: {
      origin: 'native-input',
      name: 'native-input',
      historyGroup: 'native:b1:text:1',
      coalesce: true,
      preserveSourceProjection: true,
    },
  })
})

test('typing coalesces only inside the configured history window', () => {
  const { calls, child, controller, advance } = harness({ coalesceMs: 300 })

  controller.handleInput({ target: child, inputType: 'insertText', isComposing: false })
  advance(299)
  controller.handleInput({ target: child, inputType: 'insertText', isComposing: false })
  advance(301)
  controller.handleInput({ target: child, inputType: 'insertText', isComposing: false })

  assert.equal(calls[0].metadata.historyGroup, 'native:b1:text:1')
  assert.equal(calls[1].metadata.historyGroup, 'native:b1:text:1')
  assert.equal(calls[2].metadata.historyGroup, 'native:b1:text:2')
})

test('paste and drop never trust the mutated source projection', () => {
  for (const inputType of ['insertFromPaste', 'insertFromDrop']) {
    const { calls, child, controller } = harness()
    controller.handleInput({ target: child, inputType, isComposing: false })
    assert.equal(calls.length, 1)
    assert.equal(calls[0].metadata.preserveSourceProjection, false)
  }
})

test('input without beforeinput still synchronizes the owning field', () => {
  const { calls, child, controller } = harness()
  controller.handleInput({
    target: child,
    inputType: 'deleteContentBackward',
    isComposing: false,
  })
  assert.equal(calls.length, 1)
  assert.equal(calls[0].metadata.preserveSourceProjection, true)
})

test('IME composition commits once after compositionend', async () => {
  const { calls, child, controller } = harness()
  controller.handleCompositionStart({ target: child })
  controller.handleInput({ target: child, inputType: 'insertCompositionText', isComposing: true })
  controller.handleInput({ target: child, inputType: 'insertCompositionText', isComposing: true })
  assert.equal(calls.length, 0)

  controller.handleCompositionEnd({ target: child })
  controller.handleInput({ target: child, inputType: 'insertText', isComposing: false })
  await Promise.resolve()

  assert.equal(calls.length, 1)
  assert.equal(calls[0].metadata.historyGroup, 'native:b1:text:composition:1')
  assert.equal(calls[0].metadata.preserveSourceProjection, true)
})

test('events outside registered editable fields are ignored', () => {
  const { calls, controller } = harness()
  controller.handleInput({
    target: { parentNode: null },
    inputType: 'insertText',
    isComposing: false,
  })
  assert.equal(calls.length, 0)
})

test('composition completion is revoked by a read-only epoch', async () => {
  const { calls, child, controller, runtime } = harness()
  controller.handleCompositionStart({ target: child })
  controller.handleCompositionEnd({ target: child, data: '日本' })
  runtime.readOnly = true
  controller.setReadOnly(true)
  runtime.readOnly = false
  controller.setReadOnly(false)
  await Promise.resolve()
  controller.handleCompositionEnd({ target: child, data: 'stale' })
  await Promise.resolve()
  assert.deepEqual(calls, [])
})

test('composition completion cannot commit after the document revision changes', async () => {
  const { calls, child, controller, runtime } = harness()
  runtime.revision = 0
  controller.handleCompositionStart({ target: child })
  controller.handleCompositionEnd({ target: child, data: '日本' })
  runtime.revision = 1
  await Promise.resolve()
  assert.deepEqual(calls, [])
})

// A real selection replacement handle belongs to the range staged by
// SelectionController.beginComposition. The controller must settle that
// exact handle rather than serializing the provisional native field.
function compositionReplacementHarness() {
  const effects = []
  const crossSelection = {
    active: true,
    beginComposition() {
      effects.push(['prepare'])
      if (!this.active) return null
      this.active = false
      return {
        blockId: 'b1', fieldKey: 'text',
        commit(text) { effects.push(['commit', text]); return true },
        cancel() { effects.push(['cancel']); return true },
      }
    },
  }
  const h = harness({ crossSelection })
  Object.assign(h.runtime, { health: 'ready', generation: 1, revision: 2, modeEpoch: 3 })
  h.root.ownerDocument.activeElement = h.field
  return { ...h, effects }
}

for (const prepareWithKey of [false, true]) {
  for (const data of ['', '日本']) {
    test(`cross-range IME ${data ? 'commits' : 'cancels'} its original replacement once (${prepareWithKey ? 'prepared key' : 'direct start'})`, async t => {
      const h = compositionReplacementHarness()
      t.after(() => h.controller.destroy())
      if (prepareWithKey) {
        h.controller.handleCompositionKey({ target: h.field, keyCode: 229 })
        assert.deepEqual(h.effects, [['prepare']])
        assert.equal(h.controller.isComposing, false)
      }
      h.controller.handleCompositionStart({ target: h.field, isTrusted: true })
      assert.equal(h.controller.isComposing, true)
      assert.deepEqual(h.effects, [['prepare']], 'composition start must not stage the range twice')
      h.controller.handleInput({ target: h.field, inputType: 'insertCompositionText', isComposing: true })
      assert.deepEqual(h.calls, [])
      h.controller.handleCompositionEnd({ target: h.field, data })
      h.controller.handleInput({ target: h.field, inputType: 'insertText' })
      assert.equal(h.controller.isComposing, false)
      assert.deepEqual(h.effects, [['prepare']], 'replacement must wait for the completion turn')
      await Promise.resolve()
      const expected = [['prepare'], data ? ['commit', data] : ['cancel']]
      assert.deepEqual(h.effects, expected)
      assert.deepEqual(h.calls, [], 'a cross-range replacement cannot also serialize its preedit field')
      h.controller.handleCompositionEnd({ target: h.field, data: 'duplicate' })
      await Promise.resolve()
      assert.deepEqual(h.effects, expected)
      assert.deepEqual(h.calls, [])
    })
  }
}

for (const property of ['generation', 'revision', 'modeEpoch']) {
  test(`queued cross-range IME cannot settle its retired replacement after ${property} changes`, async t => {
    const h = compositionReplacementHarness()
    t.after(() => h.controller.destroy())
    h.controller.handleCompositionKey({ target: h.field, keyCode: 229 })
    h.controller.handleCompositionStart({ target: h.field, isTrusted: true })
    assert.equal(h.controller.isComposing, true)
    assert.deepEqual(h.effects, [['prepare']])
    h.controller.handleCompositionEnd({ target: h.field, data: 'old range' })
    h.runtime[property]++
    await Promise.resolve()
    assert.deepEqual(h.effects, [['prepare']])
    assert.deepEqual(h.calls, [])
    assert.equal(h.controller.isComposing, false)
  })
}

test('auxiliary IME keys do not prepare a retained document selection', () => {
  const { controller } = harness({ crossSelection: {
    active: true,
    beginComposition() { throw new Error('auxiliary input cannot consume the document range') },
  } })
  controller.handleCompositionKey({ target: { parentNode: null }, keyCode: 229 })
})

test('read-only runtime ignores native input', () => {
  const { calls, child, runtime, controller } = harness()
  runtime.readOnly = true
  controller.handleInput({ target: child, inputType: 'insertText', isComposing: false })
  assert.equal(calls.length, 0)
})

test('matching native inline input settles once and never enters ordinary field serialization',()=>{
  const handled=[]
  const inlineWidgetInput={
    captureNativeDeletion(owner,event){
      return {blockId:owner.blockId,fieldKey:owner.fieldKey,
        eventHost:owner.element,inputType:event.inputType,
        trusted:false,originalEvent:event,
        generation:1,revision:2}
    },
    completeNativeDeletion(snapshot,event){handled.push(['settled',snapshot.inputType,event.inputType])},
    discardStaleNativeDeletion(){handled.push(['stale'])},
  }
  const {controller,runtime,field,child,calls}=harness({inlineWidgetInput})
  runtime.generation=1
  runtime.revision=2
  const event={target:child,inputType:'deleteWordBackward',isComposing:false,defaultPrevented:false}
  controller.handleBeforeInput(event)
  controller.handleInput({target:field,inputType:'deleteWordBackward',isTrusted:false})
  assert.deepEqual(handled,[['settled','deleteWordBackward','deleteWordBackward']])
  assert.deepEqual(calls,[])
})

test('read-only retirement keeps a matching inline input inert instead of using generic persistence',()=>{
  const results=[]
  const inlineWidgetInput={
    captureNativeDeletion(owner,event){
      return {blockId:owner.blockId,fieldKey:owner.fieldKey,
        eventHost:owner.element,inputType:event.inputType,
        trusted:false,originalEvent:event,generation:1,revision:2}
    },
    completeNativeDeletion(){results.push('settled')},
    discardStaleNativeDeletion(){results.push('stale')},
  }
  const {controller,runtime,field,child,calls}=harness({inlineWidgetInput})
  runtime.generation=1
  runtime.revision=2
  controller.handleBeforeInput({target:child,inputType:'deleteWordBackward',defaultPrevented:false})
  runtime.readOnly=true
  controller.setReadOnly(true,()=>{})
  runtime.readOnly=false
  controller.handleInput({target:field,inputType:'deleteWordBackward',isTrusted:false})
  assert.deepEqual(results,['stale'])
  assert.deepEqual(calls,[])
})

for (const mismatch of ['field', 'input type']) {
  test(`native input with a different ${mismatch} retires the inline envelope and uses ordinary persistence`, t => {
    const events = []
    const inlineWidgetInput = {
      captureNativeDeletion(owner, event) {
        events.push(['capture', owner.blockId, owner.fieldKey, event.inputType])
        return {
          blockId: owner.blockId, fieldKey: owner.fieldKey, eventHost: owner.element,
          inputType: event.inputType, trusted: false, originalEvent: event,
          generation: 1, revision: 2,
        }
      },
      completeNativeDeletion() { events.push(['settled']); return { status: 'committed' } },
      discardStaleNativeDeletion() { events.push(['stale']) },
      markNativeInputEvent(_event, result) { events.push(['route', result.status]) },
    }
    const h = harness({ inlineWidgetInput })
    t.after(() => h.controller.destroy())
    Object.assign(h.runtime, { generation: 1, revision: 2, modeEpoch: 3 })
    const otherField = { parentNode: null, contains: node => node === otherField }
    const resolve = h.reconciler.resolveEditableTarget.bind(h.reconciler)
    h.reconciler.resolveEditableTarget = target => target === otherField
      ? { blockId: 'b2', fieldKey: 'text', element: otherField, mode: 'rich-text' }
      : resolve(target)
    h.root.contains = target => h.field.contains(target) || otherField.contains(target)

    h.controller.handleBeforeInput({
      target: h.child, inputType: 'deleteWordBackward', defaultPrevented: false,
    })
    const captured = [['capture', 'b1', 'text', 'deleteWordBackward']]
    assert.deepEqual(events, captured)
    assert.deepEqual(h.calls, [])

    h.controller.handleInput({
      target: mismatch === 'field' ? otherField : h.child,
      inputType: mismatch === 'field' ? 'deleteWordBackward' : 'insertText',
      isTrusted: false,
    })
    assert.deepEqual(events, captured, 'nonmatching input borrowed the old inline authority')
    assert.deepEqual(h.calls.map(call => call.id), [mismatch === 'field' ? 'b2' : 'b1'])
    assert.equal(h.calls[0].metadata.origin, 'native-input')

    // Even an event matching the original envelope cannot reuse it now.
    h.controller.handleInput({ target: h.field, inputType: 'deleteWordBackward', isTrusted: false })
    assert.deepEqual(events, captured)
    assert.deepEqual(h.calls.map(call => call.id), [mismatch === 'field' ? 'b2' : 'b1', 'b1'])

    // A genuinely new, matching beforeinput/input pair remains admissible.
    h.controller.handleBeforeInput({
      target: h.child, inputType: 'deleteWordBackward', defaultPrevented: false,
    })
    h.controller.handleInput({ target: h.field, inputType: 'deleteWordBackward', isTrusted: false })
    assert.deepEqual(events, [...captured, ...captured, ['settled'], ['route', 'committed']])
    assert.equal(h.calls.length, 2, 'a matched inline edit must not also serialize the owning field')
  })
}

test('late preventDefault cancels inline settlement without reserializing its projection',()=>{
  const handled=[]
  const inlineWidgetInput={
    captureNativeDeletion(owner,event){return {
      blockId:owner.blockId,fieldKey:owner.fieldKey,eventHost:owner.element,
      inputType:event.inputType,trusted:false,originalEvent:event}},
    completeNativeDeletion(){handled.push('settled')},
    discardStaleNativeDeletion(){handled.push('stale')},
  }
  const {controller,field,child,calls}=harness({inlineWidgetInput})
  const event={target:child,inputType:'deleteContentBackward',defaultPrevented:false}
  controller.handleBeforeInput(event)
  event.defaultPrevented=true
  controller.handleInput({target:field,inputType:'deleteContentBackward',isTrusted:false})
  assert.deepEqual(handled,['stale'])
  assert.deepEqual(calls,[])
})

test('composition takeover invalidates the inline envelope while consuming its late input',()=>{
  const events=[]
  const inlineWidgetInput={
    captureNativeDeletion(owner,event){
      return {blockId:owner.blockId,fieldKey:owner.fieldKey,
        eventHost:owner.element,inputType:event.inputType,
        trusted:false,originalEvent:event,generation:1,revision:2}
    },
    completeNativeDeletion(){events.push('settled')},
    discardStaleNativeDeletion(){events.push('stale')},
  }
  const {controller,runtime,field,child,calls}=harness({inlineWidgetInput})
  runtime.generation=1
  runtime.revision=2
  controller.handleBeforeInput({target:child,inputType:'deleteWordBackward',defaultPrevented:false})
  controller.handleCompositionStart({target:child,isComposing:true,data:''})
  controller.handleInput({target:field,inputType:'deleteWordBackward',isTrusted:false})
  assert.deepEqual(events,['stale'])
  assert.equal(calls.length,0)
})

test('a nonmatching inline event retires its envelope rather than borrowing its authority',()=>{
  const events=[]
  const inlineWidgetInput={
    captureNativeDeletion(owner,event){
      return {blockId:owner.blockId,fieldKey:owner.fieldKey,
        eventHost:owner.element,inputType:event.inputType,
        trusted:true,originalEvent:event,generation:1,revision:2}
    },
    completeNativeDeletion() {
      events.push('settled')
      return { status: 'committed' }
    },
  }
  const {controller,runtime,child,calls}=harness({inlineWidgetInput})
  runtime.generation=1
  runtime.revision=2
  const prepare = () => controller.handleBeforeInput({
    target: child, inputType: 'deleteWordBackward', isTrusted: true, defaultPrevented: false,
  })
  const input = isTrusted => controller.handleInput({ target: child, inputType: 'deleteWordBackward', isTrusted })

  prepare()
  input(false)
  assert.deepEqual(events, [])
  assert.equal(calls.length, 1)

  input(true)
  assert.deepEqual(events, [])
  assert.equal(calls.length, 2)

  prepare()
  input(true)
  assert.deepEqual(events, ['settled'])
  assert.equal(calls.length, 2)
  controller.destroy()
})

test('native widget deletion resolves through the parent after the widget root is denied field ownership',()=>{
  const handled=[]
  const widget={
    parentNode:null,isConnected:true,isContentEditable:true,
    closest(selector){return selector.includes('[data-inline-plugin]')?this:null},
  }
  const projection={resolveWidgetElement:node=>node===widget?widget:null}
  const inlineWidgetInput={
    captureNativeDeletion(owner,event){
      handled.push(['capture',owner.blockId,owner.fieldKey])
      return {blockId:owner.blockId,fieldKey:owner.fieldKey,eventHost:owner.element,
        inputType:event.inputType,trusted:true,originalEvent:event,
        generation:1,revision:2}
    },
    completeNativeDeletion(){handled.push(['settle']);return{status:'committed',inside:true}},
    markNativeInputEvent(_event,result){handled.push(['route',result.status,result.inside])},
  }
  const {controller,field,runtime,calls}=harness({
    projection,inlineWidgetInput,rejectWidgetTargets:true,
  })
  widget.parentNode=field
  runtime.generation=1
  runtime.revision=2
  const event={target:widget,inputType:'deleteWordBackward',defaultPrevented:false,isTrusted:true}
  controller.handleBeforeInput(event)
  controller.handleInput({target:widget,inputType:'deleteWordBackward',isTrusted:true})
  assert.deepEqual(handled,[
    ['capture','b1','text'],['settle'],['route','committed',true],
  ],'Rejecting widget DOM ownership must not disable the authorized native-deletion bridge')
  assert.deepEqual(calls,[],'A widget deletion was also committed as generic native input')
})

test('a widget-targeted native word deletion is resolved to its registered owning field',()=>{
  const handled=[]
  const widget={
    parentNode:null,isConnected:true,isContentEditable:true,
    closest(selector){return selector.includes('[data-inline-plugin]')?this:null},
  }
  const projection={resolveWidgetElement:node=>node===widget?widget:null}
  const inlineWidgetInput={
    captureNativeDeletion(owner,event){
      handled.push(['capture',owner.blockId,owner.fieldKey])
      return {
        blockId:owner.blockId,fieldKey:owner.fieldKey,eventHost:owner.element,
        inputType:event.inputType,trusted:false,originalEvent:event,
        generation:1,revision:2,
      }
    },
    completeNativeDeletion(){handled.push(['settle']);return{status:'committed',inside:true}},
    markNativeInputEvent(_event,result){handled.push(['route',result.status,result.inside])},
  }
  const {controller,field,runtime,calls}=harness({projection,inlineWidgetInput})
  widget.parentNode=field
  runtime.generation=1
  runtime.revision=2
  controller.handleBeforeInput({
    target:widget,inputType:'deleteWordBackward',
    defaultPrevented:false,isTrusted:false,
  })
  controller.handleInput({
    target:widget,inputType:'deleteWordBackward',isTrusted:false,
  })
  assert.deepEqual(handled,[
    ['capture','b1','text'],['settle'],['route','committed',true],
  ])
  assert.deepEqual(calls,[])
})

test('an auxiliary button inside a registered widget cannot start a native label deletion',()=>{
  const events=[]
  const widget={parentNode:null,isConnected:true,isContentEditable:true}
  const button={
    parentNode:widget,
    closest(selector){return selector.includes('button')?this:null},
  }
  const projection={resolveWidgetElement:node=>node===button?widget:null}
  const inlineWidgetInput={captureNativeDeletion(){events.push('captured');return {}}}
  const {controller,field,calls}=harness({projection,inlineWidgetInput})
  widget.parentNode=field
  const event={
    target:button,inputType:'deleteWordBackward',
    defaultPrevented:false,preventDefault(){this.defaultPrevented=true},
  }
  controller.handleBeforeInput(event)
  assert.deepEqual(events,[])
  assert.equal(event.defaultPrevented,false)
  assert.deepEqual(calls,[])
})

test('a failed stale-inline recovery still retires the matching input without ordinary persistence',()=>{
  const routes=[]
  const inlineWidgetInput={
    captureNativeDeletion(owner,event){return {
      blockId:owner.blockId,fieldKey:owner.fieldKey,eventHost:owner.element,
      inputType:event.inputType,trusted:false,originalEvent:event,
      generation:1,revision:2,
    }},
    discardStaleNativeDeletion(){throw new Error('projection recovery failed')},
    completeNativeDeletion(){routes.push('unexpected settlement')},
    markNativeInputEvent(_event,result){routes.push(result.status)},
  }
  const {controller,field,child,runtime,calls}=harness({inlineWidgetInput})
  runtime.generation=1;runtime.revision=2
  controller.handleBeforeInput({target:child,inputType:'deleteWordBackward',defaultPrevented:false})
  runtime.revision++
  assert.doesNotThrow(()=>controller.handleInput({
    target:field,inputType:'deleteWordBackward',isTrusted:false,
  }))
  assert.deepEqual(routes,['failed'])
  assert.deepEqual(calls,[])
})

test('a later claimed beforeinput retires an earlier native-inline pending envelope',()=>{
  const actions=[]
  const inlineWidgetInput={
    captureNativeDeletion(owner,event){return {
      blockId:owner.blockId,fieldKey:owner.fieldKey,
      eventHost:owner.element,inputType:event.inputType,trusted:false,
      originalEvent:event,generation:1,revision:2,
    }},
    completeNativeDeletion(){actions.push('incorrect stale settlement')},
    discardStaleNativeDeletion(){actions.push('incorrect stale discard')},
  }
  const {controller,runtime,child,field}=harness({inlineWidgetInput})
  runtime.generation=1;runtime.revision=2
  controller.handleBeforeInput({target:child,inputType:'deleteWordBackward',
    defaultPrevented:false})
  // An earlier root-capture inline command can claim the next beforeinput
  // and stop its bubble propagation before NativeInputController sees it.
  controller.retirePendingInput()
  controller.handleInput({target:field,inputType:'deleteWordBackward',
    isTrusted:false})
  assert.deepEqual(actions,[])
})

test('retired NativeInputController cannot process captured browser input or history events', () => {
  const { calls, child, controller } = harness()
  controller.destroy()
  let prevented = 0
  const event = {
    target: child,
    inputType: 'historyUndo',
    isComposing: false,
    preventDefault() { prevented++ },
  }
  controller.handleBeforeInput(event)
  controller.handleInput({ target: child, inputType: 'insertText' })
  assert.equal(prevented, 0, 'destroyed controller claimed native browser history')
  assert.deepEqual(calls, [], 'destroyed controller updated canonical state')
})

test('retired NativeInputController cannot schedule IME completion after teardown', async () => {
  const { calls, child, controller } = harness()
  controller.destroy()
  controller.handleCompositionStart({ target: child })
  controller.handleCompositionEnd({ target: child, data: 'late' })
  controller.handleCompositionKey({ target: child, keyCode: 229 })
  await Promise.resolve()
  assert.equal(controller.isComposing, false)
  assert.deepEqual(calls, [])
})

test('retired NativeInputController ignores retained beforeinput cross-selection callbacks', () => {
  const replacements = []
  const { controller, child } = harness({ crossSelection: {
    active: true,
    replace(value) { replacements.push(value) },
  } })
  controller.destroy()
  controller.handleBeforeInput({
    target: child, inputType: 'insertText', data: 'X',
    preventDefault() { throw new Error('retired listener prevented native input') },
  })
  assert.deepEqual(replacements, [],
    'detached editor replaced a cross-block selection after controller destruction')
})


// Model the bubbling event's authoring target while retaining the platform's
// EventTarget dispatch, cancellation and AbortSignal subscription lifetime.
// This tests the controller's event port, not trusted browser input.
function dispatchNativeEvent(h, type, properties = {}) {
  const event = Object.assign(new Event(type, { cancelable: true }), properties)
  Object.defineProperty(event, 'target', { value: h.field })
  assert.equal(h.root.dispatchEvent(event), !event.defaultPrevented)
  return event
}

test('native input events reach their own controller and teardown releases every subscription', async t => {
  const first = harness(), second = harness()
  const types = ['beforeinput', 'input', 'compositionstart', 'compositionend', 'keydown', 'mousedown']
  const externalEvents = []
  const external = event => externalEvents.push(event.type)
  for (const type of types) first.root.addEventListener(type, external)
  t.after(() => { first.controller.destroy(); second.controller.destroy() })
  for (const type of types) {
    assert.equal(getEventListeners(first.root, type).length, 2, type)
    assert.equal(getEventListeners(second.root, type).length, 1, type)
  }
  assert.equal(dispatchNativeEvent(first, 'beforeinput', { inputType: 'historyUndo' }).defaultPrevented, true)
  dispatchNativeEvent(first, 'compositionstart')
  assert.equal(first.controller.isComposing, true)
  dispatchNativeEvent(first, 'input', { inputType: 'insertCompositionText', isComposing: true })
  assert.deepEqual(first.calls, [{ history: 'undo' }])
  dispatchNativeEvent(first, 'compositionend', { data: '日本' })
  dispatchNativeEvent(first, 'input', { inputType: 'insertText' })
  await Promise.resolve()
  assert.equal(first.controller.isComposing, false)
  assert.equal(first.calls.length, 2)
  assert.equal(first.calls[1].metadata.name, 'native-input')
  assert.deepEqual(second.calls, [])

  first.controller.destroy()
  first.controller.destroy()
  for (const type of types) {
    assert.deepEqual(getEventListeners(first.root, type), [external], type)
    assert.equal(getEventListeners(second.root, type).length, 1, type)
  }
  const observed = externalEvents.length
  assert.equal(dispatchNativeEvent(first, 'beforeinput', { inputType: 'historyRedo' }).defaultPrevented, false)
  dispatchNativeEvent(first, 'input', { inputType: 'insertText' })
  assert.deepEqual(externalEvents.slice(observed), ['beforeinput', 'input'])
  assert.equal(first.calls.length, 2)
  assert.equal(dispatchNativeEvent(second, 'beforeinput', { inputType: 'historyRedo' }).defaultPrevented, true)
  dispatchNativeEvent(second, 'input', { inputType: 'insertText' })
  assert.deepEqual(second.calls[0], { history: 'redo' })
  assert.equal(second.calls[1].metadata.name, 'native-input')
  assert.equal(second.calls.length, 2)
  second.controller.destroy()
  for (const type of types) assert.deepEqual(getEventListeners(second.root, type), [], type)
})

for (const [label, changeFocus, restoreAccepted, shouldRestoreSelection] of [
  ['unchanged focus', () => {}, true, true],
  ['another focused element', h => { h.root.ownerDocument.activeElement = {} }, true, false],
  ['a newer focus claim on the same field', h => h.moveFocus(), true, false],
  ['a retired field projection', () => {}, false, false],
]) {
  test(`cancelled plain-text IME restores only the still-owned presentation (${label})`, async t => {
    const before = {
      anchor: { blockId: 'b1', fieldKey: 'text', offset: 4 },
      focus: { blockId: 'b1', fieldKey: 'text', offset: 1 },
    }
    let bookmark = structuredClone(before)
    const restorations = [], attempts = []
    const h = harness({ mode: 'plain-text', selection: {
      capture: () => structuredClone(bookmark),
      restore(value) { restorations.push(value); bookmark = structuredClone(value); return true },
    } })
    t.after(() => h.controller.destroy())
    Object.assign(h.runtime, { health: 'ready', generation: 1, revision: 2, modeEpoch: 3 })
    h.field.value = 'Draft before composition'
    h.root.ownerDocument.activeElement = h.field
    h.reconciler.restoreCancelledComposition = (id, key, element, value) => {
      attempts.push({ id, key, element, value })
      if (restoreAccepted) element.value = value
      return restoreAccepted
    }
    // The unit port explicitly models a trusted composition start; no
    // synthetic browser event is presented as proof of native IME behavior.
    h.controller.handleCompositionStart({ target: h.field, isTrusted: true })
    h.field.value = 'Provisional text'
    bookmark = { anchor: { ...before.anchor, offset: 2 }, focus: { ...before.focus, offset: 2 } }
    const provisionalSelection = structuredClone(bookmark)
    h.controller.handleInput({ target: h.field, inputType: 'insertCompositionText', isComposing: true })
    assert.deepEqual(h.calls, [])
    h.controller.handleCompositionEnd({ target: h.field, data: '' })
    h.controller.handleInput({ target: h.field, inputType: 'insertText' })
    changeFocus(h)
    await Promise.resolve()
    assert.equal(h.controller.isComposing, false)
    assert.deepEqual(attempts, [{ id: 'b1', key: 'text', element: h.field, value: 'Draft before composition' }])
    assert.equal(h.field.value, restoreAccepted ? 'Draft before composition' : 'Provisional text')
    assert.deepEqual(restorations, shouldRestoreSelection ? [before] : [])
    assert.deepEqual(bookmark, shouldRestoreSelection ? before : provisionalSelection)
    assert.deepEqual(h.calls, [], 'cancellation must never publish an edit or create history')
  })
}

for (const property of ['generation', 'modeEpoch']) {
  test(`queued composition completion cannot cross a changed ${property}`, async t => {
    const h = harness()
    t.after(() => h.controller.destroy())
    Object.assign(h.runtime, { generation: 1, revision: 2, modeEpoch: 3 })
    h.controller.handleCompositionStart({ target: h.field, isTrusted: true })
    h.controller.handleCompositionEnd({ target: h.field, data: 'old' })
    h.runtime[property]++
    await Promise.resolve()
    assert.deepEqual(h.calls, [], 'a retired composition must not publish into the new owner')
    h.controller.handleCompositionStart({ target: h.field, isTrusted: true })
    h.controller.handleCompositionEnd({ target: h.field, data: 'new' })
    await Promise.resolve()
    assert.equal(h.calls.length, 1, 'a new composition must still be admitted')
    assert.equal(h.calls[0].metadata.origin, 'native-input')
  })
}
