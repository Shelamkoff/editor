import test from 'node:test'
import assert from 'node:assert/strict'
import { getEventListeners } from 'node:events'
import { SelectionController } from './SelectionController.js'
import { DocumentStore } from './DocumentStore.js'
import { HistoryStore } from './HistoryStore.js'
import { TransactionEngine } from './TransactionEngine.js'

// A whole-block IME session survives as a callback value even after its
// projection is retired. Control transitions must revoke that callback.
function harness() {
  const doc={defaultView:{AbortController},addEventListener(){}}
  const root={
    ownerDocument:doc,
    classList:{remove(){},add(){}},
    addEventListener(){},
    contains(){return true},
  }
  const selections=[]
  const view={
    selectedIds:[],
    select(ids){this.selectedIds=[...ids];selections.push([...ids])},
    clearSelection(){this.selectedIds=[]},
    focus(){return true},
  }
  let mutations=0
  const runtime={
    readOnly:false,generation:1,revision:1,modeEpoch:0,health:'ready',
    ids(){return ['a']},
    has(id){return id==='a'},
    interact(){mutations++;return false},
  }
  const reconciler={
    resolveEditableTarget(){return null},
    getEditableFields(){return [{key:'text',mode:'rich-text',element:{}}]},
  }
  const controller=new SelectionController({root,runtime,reconciler,view})
  return {
    runtime,view,controller,reconciler,selections,
    mutations:()=>mutations,
    begin(){
      controller.selectBlocks(['a'])
      const handle=controller.beginComposition()
      assert.ok(handle,'selected blocks did not start a composition')
      return handle
    },
  }
}

test('same-mode whole-block composition cancellation restores the selected block once',()=>{
  const h=harness(),pending=h.begin()
  const before=h.selections.length
  assert.equal(pending.cancel(),true)
  assert.equal(h.selections.length,before+1)
  assert.deepEqual(h.view.selectedIds,['a'])
  assert.equal(pending.cancel(),false,'settled composition restored the selection twice')
  h.controller.destroy()
})

test('read-only round trip retires an old whole-block IME cancellation without selecting old blocks',()=>{
  const h=harness(),pending=h.begin()
  h.runtime.readOnly=true
  h.runtime.modeEpoch++
  h.runtime.readOnly=false
  h.runtime.modeEpoch++
  h.view.clearSelection()
  const before=h.selections.length
  assert.equal(pending.cancel(),false,'old IME cancellation reclaimed a later author selection')
  assert.equal(h.selections.length,before,'old IME session selected blocks after mode transition')
  assert.deepEqual(h.view.selectedIds,[])
  assert.equal(h.runtime.revision,1,'control-mode changes authored a revision')
  h.controller.destroy()
})

test('read-only round trip and destroy both prevent a retained IME commit',()=>{
  for(const retirement of ['mode','destroy']){
    const h=harness(),pending=h.begin()
    if(retirement==='mode'){
      h.runtime.readOnly=true
      h.runtime.modeEpoch++
      h.runtime.readOnly=false
      h.runtime.modeEpoch++
    }else{
      h.controller.destroy()
    }
    const before=h.selections.length
    assert.equal(pending.commit('X'),false,retirement+': old IME accepted a mutation')
    assert.equal(h.mutations(),0,retirement+': retired IME started a transaction')
    assert.equal(h.selections.length,before,retirement+': retired IME selected old blocks')
    if(retirement==='mode')h.controller.destroy()
  }
})

test('queued cross-block focus never overwrites a later caret inside the same replacement block',async()=>{
  for(const moved of [false,true]){
    const node={nodeType:3},selection={
      anchorNode:node,focusNode:node,anchorOffset:1,focusOffset:1,
    }
    const focused={}
    const doc={activeElement:focused,defaultView:{AbortController,getSelection:()=>selection},addEventListener(){}}
    const root={ownerDocument:doc,addEventListener(){},contains(){return true},
      classList:{remove(){},add(){}}}
    const mounted={}
    const calls=[]
    const view={
      currentId:'a',selectedIds:[],
      element(){return mounted},
      select(ids){this.selectedIds=[...ids]},
      clearSelection(){this.selectedIds=[]},
      setCurrent(id){this.currentId=id},
      reconcileInteraction(){},
      focus(id,target){calls.push({id,target});return true},
    }
    const runtime={
      readOnly:false,health:'ready',generation:1,revision:1,modeEpoch:0,
      has:id=>id==='a',ids:()=>['a'],
      replaceWholeDocument:()=>({blockId:'a',fieldKey:'text',offset:3}),
      interact(_name,operation){this.revision++;return operation()},
    }
    const controller=new SelectionController({
      root,runtime,view,reconciler:{resolveEditableTarget:()=>null},
    })
    controller.selectBlocks(['a'])
    assert.equal(controller.replace({kind:'text',text:'XYZ'}),true)
    if(moved){selection.anchorOffset=2;selection.focusOffset=2}
    await Promise.resolve()
    assert.deepEqual(calls,moved?[]:[{id:'a',target:{fieldKey:'text',offset:3}}],
      'retired cross-block focus overwrote a newer native caret')
    controller.destroy()
  }
})

test('destroyed SelectionController cannot reselect blocks through retained public authority', () => {
  const h = harness()
  h.controller.destroy()
  assert.deepEqual(h.view.selectedIds, [])
  assert.equal(h.controller.selectBlocks(['a']), false)
  assert.deepEqual(h.view.selectedIds, [],
    'retired selection controller republished selected block IDs')
})

test('destroyed SelectionController rejects stale range restoration before probing DOM ownership', () => {
  const h = harness()
  let ownershipReads = 0
  h.reconciler.getEditableField = () => {
    ownershipReads++
    throw new Error('destroyed reconciler must not be consulted')
  }
  const bookmark = {
    anchor: { blockId: 'a', fieldKey: 'text', offset: 0 },
    focus: { blockId: 'a', fieldKey: 'text', offset: 0 },
  }
  h.controller.destroy()
  assert.equal(h.controller.restore(bookmark), false)
  assert.equal(ownershipReads, 0)
})

test('destroyed SelectionController cannot extend or activate a detached author selection', () => {
  const h = harness()
  let touched = 0
  h.reconciler.resolveEditableTarget = () => {
    touched++
    throw new Error('stale ownership read')
  }
  h.controller.destroy()
  assert.equal(h.controller.extend('forward'), false)
  assert.equal(h.controller.activate({
    collapsed: false, startContainer: {}, endContainer: {},
    startOffset: 0, endOffset: 0,
  }), false)
  assert.equal(touched, 0)
})

test('a captured selection mousedown callback is inert after editor destruction', () => {
  const handlers = new Map()
  let hitTests = 0
  const doc = {
    defaultView: { AbortController },
    addEventListener() {},
    caretPositionFromPoint() {
      hitTests++
      return null
    },
  }
  const root = {
    ownerDocument: doc,
    addEventListener(type, listener) { handlers.set(type, listener) },
    classList: { add() {}, remove() {} },
    contains() { return true },
  }
  const controller = new SelectionController({
    root,
    runtime: { readOnly: false, generation: 1, ids: () => ['a'] },
    reconciler: { resolveEditableTarget: () => null },
    view: { clearSelection() {} },
  })
  const retained = handlers.get('mousedown')
  assert.equal(typeof retained, 'function')
  controller.destroy()
  retained({ button: 0, target: {}, clientX: 1, clientY: 2 })
  assert.equal(hitTests, 0, 'retired selection owner still performed DOM hit testing')
  assert.equal(controller.dragging, false)
})


for (const action of ['removeWholeBlocks', 'replace']) {
  test(`whole-block ${action} skips detached DOM after synchronous commit observer destruction`, () => {
    const h = harness()
    h.controller.selectBlocks(['a'])
    let reconciled = 0
    let focused = 0
    h.view.reconcileInteraction = () => { reconciled++; throw new Error('retired view reconciled') }
    h.view.setCurrent = () => { focused++; throw new Error('retired view focused') }
    h.runtime.interact = () => {
      h.controller.destroy()
      return action === 'replace' ? { blockId: 'a', fieldKey: 'text', offset: 1 } : 'a'
    }
    const commit = () => action === 'replace'
      ? h.controller.replace({ kind: 'text', text: 'X' })
      : h.controller.removeWholeBlocks()
    assert.equal(commit(), true, 'completed canonical action was incorrectly reported as failed')
    assert.equal(reconciled, 0)
    assert.equal(focused, 0)
    assert.deepEqual(h.view.selectedIds, [], 'destruction did not clear the previous logical selection')
  })
}


function mountedRestoreFixture({ onFocus, onSelection, blocks = ['a','b'], supportsHighlight = false } = {}) {
  const calls = { native: 0, selection: 0, focus: 0, selected: 0 }
  const fields = new Map()
  const native = {
    anchorNode: null, focusNode: null, anchorOffset: 0, focusOffset: 0,
    rangeCount: 0,
    setBaseAndExtent(anchorNode, anchorOffset, focusNode, focusOffset) {
      calls.native++
      this.anchorNode = anchorNode
      this.anchorOffset = anchorOffset
      this.focusNode = focusNode
      this.focusOffset = focusOffset
      this.rangeCount = 1
      onSelection?.(context)
    },
    removeAllRanges() { this.rangeCount = 0 },
    addRange(range) {
      calls.native++
      this.anchorNode = range.startContainer
      this.anchorOffset = range.startOffset
      this.focusNode = range.endContainer
      this.focusOffset = range.endOffset
      this.rangeCount = 1
      onSelection?.(context)
    },
  }
  const highlights = new Map()
  const document = Object.assign(new EventTarget(), {
    activeElement: null,
    defaultView: { AbortController, getSelection: () => native,
      ...(supportsHighlight ? { CSS: { highlights }, Highlight: class {
        constructor(range) { this.range = range }
      } } : {}),
    },
    createRange() {
      const range = {
        startContainer: null, endContainer: null,
        startOffset: 0, endOffset: 0,
        setStart(node, offset) { this.startContainer = node; this.startOffset = offset },
        setEnd(node, offset) { this.endContainer = node; this.endOffset = offset },
        cloneRange() { return { ...this, cloneRange: this.cloneRange } },
        toString() { return 'selected' },
      }
      return range
    },
  })
  function field(id) {
    const element = {
      nodeType: 1, tagName: 'DIV', childNodes: [],
      hasAttribute() { return false },
      textContent: 'Alpha',
      contains(node) { return node === this || node === this.childNodes[0] },
      focus() {
        calls.focus++
        document.activeElement = this
        onFocus?.(context, id, this)
      },
    }
    const child = {
      nodeType: 3, textContent: 'Alpha', data: 'Alpha',
      parentNode: element,
    }
    element.childNodes = [child]
    return { key: 'text', mode: 'rich-text', element, child }
  }
  for (const id of blocks) fields.set(id, field(id))
  document.activeElement = fields.get('a').element
  const selections = []
  const view = {
    selectedIds: [],
    select(ids) {
      calls.selected++
      this.selectedIds = [...ids]
      selections.push([...ids])
    },
    clearSelection() { this.selectedIds = [] },
    setCurrent(id) { this.currentId = id; calls.current = (calls.current ?? 0) + 1 },
  }
  const runtime = {
    generation: 1, revision: 1, modeEpoch: 0, health: 'ready',
    readOnly: false,
    indexOf(id) { return blocks.indexOf(id) },
    ids() { return [...blocks] },
    has(id) { return blocks.includes(id) },
  }
  const reconciler = {
    getEditableField(id, key) {
      const current = fields.get(id)
      return current?.key === key ? current : null
    },
    getEditableFields(id) { return fields.has(id) ? [fields.get(id)] : [] },
    resolveEditableTarget(node) {
      for (const [blockId, candidate] of fields) {
        if (candidate.element.contains(node)) {
          return { blockId, fieldKey: candidate.key, mode: candidate.mode, element: candidate.element }
        }
      }
      return null
    },
  }
  const root = Object.assign(new EventTarget(), {
    ownerDocument: document,
    classList: { add() {}, remove() {} },
    contains() { return true },
  })
  const controller = new SelectionController({ root, runtime, reconciler, view })
  const context = {
    controller, root, document, runtime, reconciler, view, fields, native, selections, calls, highlights,
    replace(id) { fields.set(id, field(id)); return fields.get(id) },
  }
  const point = (id, offset) => ({ blockId: id, fieldKey: 'text', offset })
  return { ...context, point }
}

test('cross-block restore never uses text nodes after focus remount', () => {
  let retire = false
  const h = mountedRestoreFixture({
    onFocus(ctx, id) {
      if (id === 'a' && retire) ctx.replace('a')
    },
  })
  h.document.activeElement = h.fields.get('b').element
  retire = true
  const original = h.fields.get('a').child
  assert.equal(h.controller.restore({
    anchor: h.point('a', 2), focus: h.point('b', 3),
  }), false, 'old cross-block range was accepted after a focus remounted its anchor field')
  assert.equal(h.calls.native, 0, 'old text node was passed into native selection')
  assert.notEqual(h.fields.get('a').child, original)
  assert.equal(h.calls.selected, 0, 'stale selection published selected blocks')
  h.controller.destroy()
})

test('cross-block restore cannot publish range after native selection retires owner', () => {
  let h
  h = mountedRestoreFixture({
    onSelection() { h.controller.destroy() },
  })
  assert.equal(h.controller.restore({
    anchor: h.point('a', 1), focus: h.point('b', 2),
  }), false)
  assert.equal(h.calls.native, 1)
  assert.equal(h.calls.selected, 0, 'destroyed selection published selected blocks')
  assert.equal(h.controller.active, false)
})

test('cross-block focus error rejects restoration without throwing to the editor host', () => {
  const h = mountedRestoreFixture({
    onFocus() { throw new Error('plugin focus failed on a detached host') },
  })
  h.document.activeElement = h.fields.get('b').element
  assert.equal(h.controller.restore({
    anchor: h.point('a', 1), focus: h.point('b', 2),
  }), false)
  assert.equal(h.calls.native, 0)
  assert.equal(h.calls.selected, 0)
  h.controller.destroy()
})

test('ordinary cross-block range restores the owned native endpoints once', () => {
  const h = mountedRestoreFixture()
  assert.equal(h.controller.restore({
    anchor: h.point('a', 1), focus: h.point('b', 4),
  }), true)
  assert.equal(h.calls.native, 1)
  assert.equal(h.native.anchorNode, h.fields.get('a').child)
  assert.equal(h.native.focusNode, h.fields.get('b').child)
  assert.deepEqual([h.native.anchorOffset, h.native.focusOffset], [1, 4])
  assert.deepEqual(h.view.selectedIds, ['a', 'b'])
  h.controller.destroy()
})


test('cross-block backward restore preserves native anchor with collapse and extend', () => {
  const h = mountedRestoreFixture()
  h.native.setBaseAndExtent = undefined
  h.native.collapse = (node, offset) => {
    h.native.anchorNode = node
    h.native.focusNode = node
    h.native.anchorOffset = offset
    h.native.focusOffset = offset
    h.native.rangeCount = 1
  }
  h.native.extend = (node, offset) => {
    h.native.focusNode = node
    h.native.focusOffset = offset
  }
  assert.equal(h.controller.restore({
    anchor: h.point('b', 4), focus: h.point('a', 1),
  }), true)
  assert.equal(h.native.anchorNode, h.fields.get('b').child)
  assert.equal(h.native.focusNode, h.fields.get('a').child)
  assert.deepEqual([h.native.anchorOffset, h.native.focusOffset], [4, 1])
  h.controller.destroy()
})

test('unsupported backward cross-block Range fallback preserves prior native selection', () => {
  const h = mountedRestoreFixture()
  const originalNode = h.fields.get('a').child
  h.native.anchorNode = originalNode
  h.native.focusNode = originalNode
  h.native.anchorOffset = 1
  h.native.focusOffset = 3
  h.native.setBaseAndExtent = undefined
  h.native.collapse = undefined
  h.native.extend = undefined
  let clearCount = 0
  let rangeApplicationCount = 0
  h.native.removeAllRanges = () => { clearCount++ }
  h.native.addRange = () => { rangeApplicationCount++ }
  assert.equal(h.controller.restore({
    anchor: h.point('b', 4), focus: h.point('a', 1),
  }), false, 'Range-only browser cannot represent an inverted native anchor')
  assert.equal(clearCount, 0, 'failed direction restoration destroyed earlier selection')
  assert.equal(rangeApplicationCount, 0)
  assert.deepEqual([h.native.anchorOffset, h.native.focusOffset], [1, 3])
  h.controller.destroy()
})

test('forward cross-block Range fallback remains usable without direction-specific methods', () => {
  const h = mountedRestoreFixture()
  h.native.setBaseAndExtent = undefined
  h.native.collapse = undefined
  h.native.extend = undefined
  assert.equal(h.controller.restore({
    anchor: h.point('a', 1), focus: h.point('b', 4),
  }), true)
  assert.equal(h.native.anchorNode, h.fields.get('a').child)
  assert.equal(h.native.focusNode, h.fields.get('b').child)
  assert.deepEqual([h.native.anchorOffset, h.native.focusOffset], [1, 4])
  h.controller.destroy()
})


test('cross-block native setter that silently ignores restore cannot publish selection', () => {
  const h = mountedRestoreFixture()
  h.native.setBaseAndExtent = () => { h.calls.native++ }
  assert.equal(h.controller.restore({
    anchor: h.point('a', 1), focus: h.point('b', 3),
  }), false, 'a rejected DOM selection was incorrectly published')
  assert.equal(h.calls.native, 1)
  assert.equal(h.calls.selected, 0)
  assert.equal(h.controller.active, false)
  h.controller.destroy()
})

test('cross-block native selection callback changing offsets supersedes old restoration', () => {
  let h
  h = mountedRestoreFixture({
    onSelection() {
      h.native.anchorOffset = 4
      h.native.focusOffset = 4
    },
  })
  assert.equal(h.controller.restore({
    anchor: h.point('a', 1), focus: h.point('b', 2),
  }), false, 'an old selection command reported success after a newer native caret')
  assert.equal(h.calls.selected, 0)
  assert.deepEqual([h.native.anchorOffset, h.native.focusOffset], [4,4])
  h.controller.destroy()
})


test('conversion caret collapse failure does not publish a partially owned selection', () => {
  const h = mountedRestoreFixture()
  h.native.collapse = () => { throw new Error('native collapse no longer available') }
  assert.equal(h.controller.restore({
    anchor: h.point('a', 1), focus: h.point('b', 2), conversionCaret: true,
  }), false)
  assert.equal(h.calls.selected, 0,
    'failed conversion caret published cross-block logical selection before native collapse')
  assert.equal(h.controller.active, false)
  assert.equal(h.view.selectedIds.length, 0)
  assert.equal(h.calls.current ?? 0, 0)
  h.controller.destroy()
})

test('conversion caret focus remount cannot leave a stale selected range behind', () => {
  let replacing = false
  const h = mountedRestoreFixture({
    onFocus(ctx,id) {
      if (id === 'b' && replacing) ctx.replace('b')
    },
  })
  const original = h.fields.get('b').element
  let collapseCalls = 0
  replacing = true
  h.native.collapse = () => { collapseCalls++ }
  assert.equal(h.controller.restore({
    anchor: h.point('a', 1), focus: h.point('b', 2), conversionCaret: true,
  }), false)
  assert.notEqual(h.fields.get('b').element, original)
  assert.equal(collapseCalls, 0)
  assert.equal(h.calls.selected, 0)
  assert.equal(h.controller.active, false)
  assert.equal(h.calls.current ?? 0, 0)
  h.controller.destroy()
})

test('a live conversion caret is published only after native collapse succeeds', () => {
  const h = mountedRestoreFixture()
  let collapseCount = 0
  h.native.collapse = (node, offset) => {
    collapseCount++
    h.native.anchorNode = node
    h.native.focusNode = node
    h.native.anchorOffset = offset
    h.native.focusOffset = offset
    h.native.rangeCount = 1
  }
  assert.equal(h.controller.restore({
    anchor: h.point('a', 1), focus: h.point('b', 2), conversionCaret: true,
  }), true)
  assert.equal(collapseCount, 1)
  assert.deepEqual(h.view.selectedIds, ['a','b'])
  assert.equal(h.view.currentId, 'b')
  assert.equal(h.controller.bookmark.conversionCaret, true)
  h.controller.destroy()
})


test('conversion caret silent native collapse failure cannot publish selected blocks', () => {
  const h = mountedRestoreFixture()
  h.native.collapse = () => {}
  assert.equal(h.controller.restore({
    anchor: h.point('a', 1), focus: h.point('b', 2), conversionCaret: true,
  }), false)
  assert.equal(h.calls.selected, 0)
  assert.equal(h.calls.current ?? 0, 0)
  assert.equal(h.controller.active, false)
  h.controller.destroy()
})

test('conversion caret transferred native focus cannot claim stale current block', () => {
  let h
  const outsideFocus = { name: 'a newer author focus' }
  h = mountedRestoreFixture()
  h.native.collapse = (node, offset) => {
    h.native.anchorNode = node
    h.native.focusNode = node
    h.native.anchorOffset = offset
    h.native.focusOffset = offset
    h.document.activeElement = outsideFocus
  }
  assert.equal(h.controller.restore({
    anchor: h.point('a', 1), focus: h.point('b', 2), conversionCaret: true,
  }), false)
  assert.equal(h.calls.selected, 0)
  assert.equal(h.calls.current ?? 0, 0)
  assert.equal(h.document.activeElement, outsideFocus)
  h.controller.destroy()
})


test('whole-block IME staging refuses failed plugin focus without losing selected blocks', () => {
  const h = harness()
  h.controller.selectBlocks(['a'])
  let focusCalls = 0
  h.view.focus = () => { focusCalls++; return false }
  assert.equal(h.controller.beginComposition(), null)
  assert.equal(focusCalls, 1)
  assert.deepEqual(h.view.selectedIds, ['a'],
    'refused IME staging discarded the previously selected blocks')
  assert.equal(h.mutations(), 0)
  h.controller.destroy()
})

test('whole-block IME staging contains a throwing focus without clearing selection', () => {
  const h = harness()
  h.controller.selectBlocks(['a'])
  h.view.focus = () => { throw Error('stale native focus') }
  assert.equal(h.controller.beginComposition(), null)
  assert.deepEqual(h.view.selectedIds, ['a'])
  assert.equal(h.mutations(), 0)
  h.controller.destroy()
})

test('whole-block IME staging revokes a focus callback that round-trips edit mode', () => {
  const h = harness()
  h.controller.selectBlocks(['a'])
  h.view.focus = () => {
    h.runtime.readOnly = true
    h.runtime.modeEpoch++
    h.runtime.readOnly = false
    h.runtime.modeEpoch++
    return true
  }
  assert.equal(h.controller.beginComposition(), null)
  assert.deepEqual(h.view.selectedIds, ['a'])
  assert.equal(h.mutations(), 0)
  h.controller.destroy()
})

test('whole-block IME staging cannot return an active handle after controller destruction', () => {
  const h = harness()
  h.controller.selectBlocks(['a'])
  h.view.focus = () => { h.controller.destroy(); return true }
  assert.equal(h.controller.beginComposition(), null)
  assert.deepEqual(h.view.selectedIds, [])
  assert.equal(h.mutations(), 0)
})

test('whole-block IME staging cannot be retained after focus changes the canonical revision', () => {
  const h = harness()
  h.controller.selectBlocks(['a'])
  h.view.focus = () => { h.runtime.revision++; return true }
  assert.equal(h.controller.beginComposition(), null)
  assert.deepEqual(h.view.selectedIds, ['a'])
  assert.equal(h.mutations(), 0)
  h.controller.destroy()
})


test('cross-block IME staging refuses a throwing native caret setter without losing author selection', () => {
  const h = mountedRestoreFixture()
  const bookmark = { anchor: h.point('a', 1), focus: h.point('b', 3) }
  assert.equal(h.controller.restore(bookmark), true)
  assert.deepEqual(h.view.selectedIds, ['a','b'])
  const before = h.controller.bookmark
  h.native.setBaseAndExtent = () => { throw Error('native IME stage rejected') }
  assert.equal(h.controller.beginComposition(), null,
    'a failed native preedit stage leaked an active composition session')
  assert.deepEqual(h.controller.bookmark, before,
    'failed IME stage dropped an existing author cross-block bookmark')
  assert.deepEqual(h.view.selectedIds, ['a','b'])
  assert.equal(h.controller.active, true)
  h.controller.destroy()
})

test('cross-block IME staging refuses a silent native caret failure without discarding selection', () => {
  const h = mountedRestoreFixture()
  const bookmark = { anchor: h.point('a', 1), focus: h.point('b', 3) }
  assert.equal(h.controller.restore(bookmark), true)
  const nativeBefore = [h.native.anchorNode,h.native.anchorOffset,h.native.focusNode,h.native.focusOffset]
  h.native.setBaseAndExtent = () => {}
  assert.equal(h.controller.beginComposition(), null,
    'a silent no-op native Selection setter cannot start composition')
  assert.equal(h.native.anchorNode,nativeBefore[0])
  assert.equal(h.native.anchorOffset,nativeBefore[1])
  assert.equal(h.native.focusNode,nativeBefore[2])
  assert.equal(h.native.focusOffset,nativeBefore[3])
  assert.deepEqual(h.view.selectedIds, ['a','b'])
  assert.equal(h.controller.active, true)
  h.controller.destroy()
})

test('cross-block IME staging prevents a retained handle if focus remounts its field', () => {
  let armed=false
  const h = mountedRestoreFixture({
    onFocus(ctx,id) {
      if (armed && id === 'a') ctx.replace('a')
    },
  })
  assert.equal(h.controller.restore({
    anchor: h.point('a', 1), focus: h.point('b', 3),
  }), true)
  const beforeNative = h.calls.native
  armed = true
  assert.equal(h.controller.beginComposition(), null)
  assert.equal(h.calls.native, beforeNative,
    'old text node reached IME native Selection after focus remounted anchor field')
  h.controller.destroy()
})

test('successful cross-block IME stage can cancel and restore original selected range', () => {
  const h = mountedRestoreFixture()
  const bookmark = { anchor: h.point('a', 1), focus: h.point('b', 3) }
  assert.equal(h.controller.restore(bookmark), true)
  const handle = h.controller.beginComposition()
  assert.ok(handle)
  assert.equal(handle.blockId,'a')
  assert.equal(handle.fieldKey,'text')
  assert.equal(h.controller.active,false,'IME stage left old cross-block highlight active')
  assert.equal(handle.cancel(),true)
  assert.deepEqual(h.controller.bookmark,bookmark)
  assert.deepEqual(h.view.selectedIds,['a','b'])
  assert.equal(handle.cancel(),false,'settled composition restored old range again')
  h.controller.destroy()
})


async function queuedFocusBoundaryHarness(retire) {
  const node = { nodeType: 3 }
  const selection = { anchorNode: node, focusNode: node, anchorOffset: 1, focusOffset: 1 }
  const activeElement = {}
  const doc = {
    activeElement,
    defaultView: { AbortController, getSelection() { return selection } },
    addEventListener() {},
  }
  const root = { ownerDocument: doc, addEventListener() {}, contains() { return true },
    classList: { add() {}, remove() {} } }
  const mounted = {}
  const calls = []
  let reads = 0, currentReads = 0, controller
  const runtime = {
    readOnly: false, health: 'ready', generation: 1, revision: 1, modeEpoch: 0,
    has: id => id === 'a', ids: () => ['a'],
    replaceWholeDocument() { return { blockId:'a', fieldKey:'text', offset:3 } },
    interact(_name, operation) { this.revision++; return operation() },
  }
  const view = {
    selectedIds: [],
    get currentId() {
      currentReads++
      if (retire === 'current' && currentReads === 1) controller.destroy()
      return 'a'
    },
    element() {
      reads++
      if (retire === 'element' && reads === 2) {
        // Same mounted block, but it belongs to a replacement edit-mode
        // epoch when the view getter returns.
        runtime.modeEpoch += 2
      }
      return mounted
    },
    select(ids) { this.selectedIds = [...ids] },
    clearSelection() { this.selectedIds = [] },
    reconcileInteraction() {},
    setCurrent() {},
    focus(id,target) { calls.push({id,target}); return true },
  }
  controller = new SelectionController({ root, runtime, view,
    reconciler: { resolveEditableTarget() { return null } } })
  controller.selectBlocks(['a'])
  assert.equal(controller.replace({ kind:'text', text:'Hello' }), true)
  await Promise.resolve()
  return { controller, calls, reads, currentReads, runtime }
}

test('queued focus read of mounted view must not revive a retired edit epoch', async () => {
  const h = await queuedFocusBoundaryHarness('element')
  assert.equal(h.reads, 2)
  assert.deepEqual(h.calls, [], 'old queued focus was applied after mount lookup changed mode epoch')
  h.controller.destroy()
})

test('queued focus read of current block must not call editor focus after destruction', async () => {
  const h = await queuedFocusBoundaryHarness('current')
  assert.equal(h.currentReads, 1)
  assert.deepEqual(h.calls, [], 'queued focus called the view after its currentId lookup destroyed the editor')
  assert.equal(h.controller.active,false)
})


test('whole-block IME staging cannot replace a newer selected-block decision', () => {
  const h = harness()
  h.controller.selectBlocks(['a'])
  h.view.focus = () => {
    h.view.clearSelection()
    return true
  }
  assert.equal(h.controller.beginComposition(), null,
    'stale whole-block composition started after a newer author selection cleared the old blocks')
  assert.deepEqual(h.view.selectedIds, [])
  assert.equal(h.mutations(), 0)
  h.controller.destroy()
})

test('whole-block IME staging can still return a handle for unchanged selected blocks', () => {
  const h = harness()
  h.controller.selectBlocks(['a'])
  h.view.focus = () => true
  const pending = h.controller.beginComposition()
  assert.ok(pending, 'valid selected blocks could not start a composition')
  assert.equal(pending.blockId, 'a')
  assert.equal(pending.cancel(), true)
  assert.deepEqual(h.view.selectedIds, ['a'])
  h.controller.destroy()
})


test('whole-block IME focus callback cannot recursively open another composition handle', () => {
  const h = harness()
  h.controller.selectBlocks(['a'])
  let nested = 'not-called', ready = false
  h.view.focus = () => {
    if (!ready) {
      ready = true
      nested = h.controller.beginComposition()
    }
    return true
  }
  const pending = h.controller.beginComposition()
  assert.equal(nested, null,
    'nested focus callback independently opened a second composition session')
  assert.ok(pending, 'outer valid composition lost its focus ownership')
  assert.equal(pending.cancel(), true)
  assert.deepEqual(h.view.selectedIds, ['a'])
  h.controller.destroy()
})

test('cross-block IME focus callback cannot recursively open another composition handle', () => {
  let armed = false, nested = 'not-called'
  const h = mountedRestoreFixture({
    onFocus(context, id) {
      if (id === 'a' && armed) {
        armed = false
        nested = context.controller.beginComposition()
      }
    },
  })
  const bookmark = { anchor: h.point('a',1), focus: h.point('b',3) }
  assert.equal(h.controller.restore(bookmark), true)
  armed = true
  const pending = h.controller.beginComposition()
  assert.equal(nested, null,
    'native focus reentry created another IME session while the first was staging')
  assert.ok(pending)
  assert.equal(pending.cancel(), true)
  assert.deepEqual(h.controller.bookmark, bookmark)
  h.controller.destroy()
})


test('whole-block IME retained cancel never reselects blocks after a new author selection', () => {
  const h = harness()
  h.runtime.ids = () => ['a','b']
  h.runtime.has = id => id === 'a' || id === 'b'
  h.reconciler.getEditableFields = id => id === 'a'
    ? [{key:'text',mode:'rich-text',element:{}}] : []
  h.controller.selectBlocks(['a'])
  const pending = h.controller.beginComposition()
  assert.ok(pending)
  h.controller.selectBlocks(['b'])
  assert.deepEqual(h.view.selectedIds,['b'])
  assert.equal(pending.cancel(),false,
    'retired IME cancel reselected the superseded author block')
  assert.deepEqual(h.view.selectedIds,['b'])
  assert.equal(h.mutations(),0)
  h.controller.destroy()
})

test('cross-block IME retained cancel refuses to replace a newer native focus owner', () => {
  const h = mountedRestoreFixture()
  const bookmark = { anchor:h.point('a',1), focus:h.point('b',3) }
  assert.equal(h.controller.restore(bookmark),true)
  const pending = h.controller.beginComposition()
  assert.ok(pending)
  h.fields.get('b').element.focus()
  const newer = h.fields.get('b').child
  h.native.anchorNode = newer
  h.native.focusNode = newer
  h.native.anchorOffset = 2
  h.native.focusOffset = 2
  assert.equal(pending.cancel(),false,
    'retired IME cancellation reclaimed a previous cross-block selection')
  assert.equal(h.controller.active,false)
  assert.deepEqual(h.view.selectedIds,[])
  assert.equal(h.document.activeElement,h.fields.get('b').element)
  h.controller.destroy()
})


test('whole-block IME stage does not issue a handle after clear-selection callback chooses a successor', () => {
  const h = harness()
  h.runtime.ids = () => ['a','b']
  h.runtime.has = id => id === 'a' || id === 'b'
  h.reconciler.getEditableFields = id => id === 'a'
    ? [{key:'text',mode:'rich-text',element:{}}] : []
  h.controller.selectBlocks(['a'])
  h.view.clearSelection = function() { this.select(['b']) }
  assert.equal(h.controller.beginComposition(),null,
    'new selection from clearSelection observer was mistaken for the old IME stage')
  assert.deepEqual(h.view.selectedIds,['b'])
  assert.equal(h.mutations(),0)
  h.controller.destroy()
})

test('cross-block IME stage cannot supersede a selection accepted during old range teardown', () => {
  const h = mountedRestoreFixture()
  const bookmark = { anchor:h.point('a',1), focus:h.point('b',3) }
  assert.equal(h.controller.restore(bookmark),true)
  h.view.clearSelection = () => { h.view.select(['b']) }
  assert.equal(h.controller.beginComposition(),null)
  assert.deepEqual(h.view.selectedIds,['b'])
  h.controller.destroy()
})
test('failed cross-selection event registration releases all partially installed listeners', () => {
  const registrations = new Map()
  const add = (type, callback, options = {}) => {
    const current = registrations.get(type) ?? []
    current.push(callback)
    registrations.set(type, current)
    options.signal?.addEventListener?.('abort', () => {
      registrations.set(type, (registrations.get(type) ?? []).filter(item => item !== callback))
    })
    if (type === 'selectionchange') throw new Error('selection listener host failed')
  }
  const document = { defaultView: { AbortController }, addEventListener: add }
  const root = { ownerDocument: document, addEventListener: add }
  assert.throws(() => new SelectionController({
    root, runtime: {}, reconciler: {}, view: {},
  }), /selection listener host failed/)
  assert.deepEqual([...registrations.values()].flat(), [],
    'failed SelectionController constructor retained native DOM listeners')
})

function crossSelectionPointerReentryHarness(retireOn) {
  const handlers = new Map(), documentHandlers = new Map()
  const text = { nodeType: 3, textContent: 'Hello', data: 'Hello', previousSibling: null }
  const field = {
    nodeType: 1, childNodes: [text],
    contains(node) { return node === text || node === this },
    getBoundingClientRect() {
      if (retireOn === 'geometry') controller.destroy()
      return { left: 0, right: 100, top: 0, bottom: 30, width: 100, height: 30 }
    },
  }
  text.parentNode = field
  const document = {
    defaultView: { AbortController },
    addEventListener(type, fn) { documentHandlers.set(type, fn) },
    caretPositionFromPoint() { return { offsetNode: text, offset: 1 } },
  }
  const root = {
    ownerDocument: document,
    contains(node) { return node === field || node === text },
    classList: { add() {}, remove() {} },
    addEventListener(type, fn) { handlers.set(type, fn) },
  }
  const runtime = {
    readOnly: false, health: 'ready', generation: 1, revision: 0, modeEpoch: 0,
    ids() { return ['a'] }, indexOf() { return 0 },
  }
  const view = {
    selectedIds: [],
    clearSelection() { this.selectedIds = [] },
    select(ids) { this.selectedIds = [...ids] },
  }
  let controller
  const reconciler = {
    resolveEditableTarget() {
      if (retireOn === 'point') controller.destroy()
      return { blockId: 'a', fieldKey: 'text', mode: 'rich-text', element: field }
    },
    getEditableFields() {
      return [{ blockId: 'a', key: 'text', mode: 'rich-text', element: field }]
    },
  }
  controller = new SelectionController({ root, runtime, reconciler, view })
  return { controller, handlers, documentHandlers, runtime, reconciler, view, field }
}

test('selection mousedown cannot reopen drag after its point resolver destroys the owner', () => {
  const h = crossSelectionPointerReentryHarness('point')
  h.handlers.get('mousedown')({
    button: 0, clientX: 2, clientY: 2, target: h.field,
  })
  assert.equal(h.controller.dragging, false,
    'retired native mouse event issued a new logical drag session')
  h.controller.destroy()
})

test('selection mousemove cannot touch canceled drag after geometry callback destroys the owner', () => {
  const h = crossSelectionPointerReentryHarness('geometry')
  h.handlers.get('mousedown')({
    button: 0, clientX: 2, clientY: 2, target: h.field,
  })
  assert.equal(h.controller.dragging, true, 'initial drag did not start')
  assert.doesNotThrow(() => h.documentHandlers.get('mousemove')({
    buttons: 1, clientX: 8, clientY: 10,
    preventDefault() {},
  }), 'retired drag continued reading its now-cleared pointer state')
  assert.equal(h.controller.dragging, false)
})
test('selectBlocks lookup cannot revive a selection after synchronous controller teardown', () => {
  const h = crossSelectionPointerReentryHarness('none')
  const selections = []
  h.view.select = ids => selections.push([...ids])
  h.runtime.has = () => {
    h.controller.destroy()
    return true
  }
  h.controller.selectBlocks(['a'])
  assert.deepEqual(selections, [],
    'a destroyed selection controller published a stale whole-block choice')
  h.controller.destroy()
})

test('public cross-selection activation cannot publish after its endpoint resolver destroys owner', () => {
  const h = crossSelectionPointerReentryHarness('none')
  // A cross-block range was already captured, but the first mounted-field
  // lookup can synchronously destroy the selection controller.
  const first = h.field.childNodes[0]
  const second = { nodeType: 3, data: 'World', textContent: 'World', previousSibling: null }
  const fieldB = {
    childNodes: [second],
    contains(node) { return node === second },
  }
  second.parentNode = fieldB
  h.runtime.ids = () => ['a', 'b']
  h.runtime.indexOf = id => id === 'a' ? 0 : 1
  h.reconciler.resolveEditableTarget = node => {
    if (node === first) {
      h.controller.destroy()
      return { blockId: 'a', fieldKey: 'text', element: h.field }
    }
    return { blockId: 'b', fieldKey: 'text', element: fieldB }
  }
  const range = {
    collapsed: false,
    startContainer: first, startOffset: 1,
    endContainer: second, endOffset: 3,
    cloneRange() { return this },
  }
  assert.equal(h.controller.activate(range), false,
    'a retired controller accepted a cross-block native range with no live owner')
  assert.deepEqual(h.view.selectedIds, [],
    'stale selection activation published blocks after owner teardown')
  h.controller.destroy()
})
test('cross-selection destroy is idempotent under reentrant host cleanup', () => {
  const h = crossSelectionPointerReentryHarness('none')
  let cleanupCalls = 0
  h.view.clearSelection = () => {
    cleanupCalls++
    // A selection subscriber may synchronously destroy the same editor.
    // The first teardown must already have revoked its event owner.
    if (cleanupCalls < 3) h.controller.destroy()
  }
  h.controller.destroy()
  assert.equal(cleanupCalls, 1,
    'reentrant destroy processed the same selection owner repeatedly')
  h.controller.destroy()
  assert.equal(cleanupCalls, 1, 'a retired selection was cleaned twice')
})

test('cross-selection destroy revokes events even if UI cleanup throws', () => {
  const h = crossSelectionPointerReentryHarness('none')
  h.view.clearSelection = () => { throw new Error('selection observer cleanup failed') }
  assert.doesNotThrow(() => h.controller.destroy(),
    'a failed selection cleanup stopped the terminal owner teardown')
  let reads = 0
  h.reconciler.resolveEditableTarget = () => {
    reads++
    return { blockId: 'a', fieldKey: 'text', element: h.field }
  }
  const captured = h.handlers.get('mousedown')
  assert.doesNotThrow(() => captured({
    button: 0, clientX: 2, clientY: 2, target: h.field,
  }))
  assert.equal(reads, 0,
    'a callback captured before destruction still inspected detached selection')
  assert.equal(h.controller.dragging, false)
})


// Model the independently observed editing-host boundary, not the editor's
// decision about which logical interval owns subsequent commands.
function clippedRangeFixture(options = {}) {
  return mountedRestoreFixture({ supportsHighlight: true, ...options,
    onSelection(context) {
      const { native, fields } = context
      const ids = [...fields.keys()]
      const first = ids.findIndex(id => fields.get(id).element.contains(native.anchorNode))
      const last = ids.findIndex(id => fields.get(id).element.contains(native.focusNode))
      if (first !== last && first >= 0 && last >= 0) {
        native.focusNode = native.anchorNode
        native.focusOffset = first < last ? native.anchorNode.textContent.length : 0
        native.isCollapsed = native.anchorOffset === native.focusOffset
      }
      options.onSelection?.(context)
    },
  })
}

for (const backward of [false, true]) {
  test(`logical cross-host selection retains its full directed interval when the platform clips the native ${backward ? 'backward' : 'forward'} range`, () => {
    const h = clippedRangeFixture()
    const bookmark = { anchor: h.point(backward ? 'b' : 'a', backward ? 4 : 1), focus: h.point(backward ? 'a' : 'b', backward ? 1 : 4) }
    try {
      assert.equal(h.controller.restore(bookmark), true, 'the accepted logical selection must survive native clipping')
      assert.deepEqual(h.controller.bookmark, bookmark)
      assert.equal(h.controller.active, true)
      assert.deepEqual(h.view.selectedIds, ['a', 'b'])
      const range = h.controller.range
      assert.equal(range.startContainer, h.fields.get('a').child)
      assert.equal(range.startOffset, 1)
      assert.equal(range.endContainer, h.fields.get('b').child)
      assert.equal(range.endOffset, 4)
      assert.equal(h.highlights.size, 1, 'a logical projection must remain visible')
      assert.equal(h.native.anchorNode, h.native.focusNode, 'the browser itself is still limited to one host')
      assert.deepEqual([h.native.anchorOffset, h.native.focusOffset], backward ? [4, 0] : [1, 5])
    } finally { h.controller.destroy() }
    assert.equal(h.highlights.size, 0)
  })
}

for (const retirement of ['new native interval', 'collapsed caret', 'foreign focus', 'document revision', 'mode change', 'same-key field replacement', 'highlight retired']) {
  test(`projected logical selection expires without overwriting a newer browser owner: ${retirement}`, () => {
    const h = clippedRangeFixture()
    const bookmark = { anchor: h.point('a', 1), focus: h.point('b', 4) }
    try {
      assert.equal(h.controller.restore(bookmark), true)
      assert.equal(h.controller.projected, true)
      if (retirement === 'new native interval') h.native.focusOffset = 3
      if (retirement === 'collapsed caret') {
        h.native.focusOffset = h.native.anchorOffset
        h.native.isCollapsed = true
      }
      if (retirement === 'foreign focus') h.document.activeElement = {}
      if (retirement === 'document revision') h.runtime.revision++
      if (retirement === 'mode change') h.runtime.modeEpoch++
      if (retirement === 'same-key field replacement') h.replace('b')
      if (retirement === 'highlight retired') h.highlights.clear()
      const nativeBefore = [h.native.anchorNode, h.native.anchorOffset, h.native.focusNode, h.native.focusOffset]
      assert.equal(h.controller.active, false)
      assert.equal(h.controller.projected, false)
      assert.equal(h.controller.bookmark, null)
      assert.equal(h.controller.range, null)
      assert.deepEqual(h.view.selectedIds, [])
      assert.equal(h.highlights.size, 0)
      assert.deepEqual([h.native.anchorNode, h.native.anchorOffset, h.native.focusNode, h.native.focusOffset], nativeBefore,
        'Retiring a logical projection must not rewrite a new native selection')
    } finally { h.controller.destroy() }
  })
}

for (const reason of ['not the host edge', 'different anchor', 'foreign focus', 'no visual highlight']) {
  test(`native clipping cannot admit an unverified logical projection: ${reason}`, () => {
    const h = clippedRangeFixture({ supportsHighlight: reason !== 'no visual highlight', onSelection(context) {
      if (reason === 'not the host edge') context.native.focusOffset = 3
      if (reason === 'different anchor') context.native.anchorOffset = 2
      if (reason === 'foreign focus') context.document.activeElement = {}
    } })
    try {
      assert.equal(h.controller.restore({ anchor: h.point('a', 1), focus: h.point('b', 4) }), false)
      assert.equal(h.controller.active, false)
      assert.deepEqual(h.view.selectedIds, [])
      assert.equal(h.highlights.size, 0)
    } finally { h.controller.destroy() }
  })
}

for (const backward of [false, true]) {
  test(`converted cross-host range retains its logical selection and final caret after native ${backward ? 'backward' : 'forward'} clipping`, () => {
    const h = clippedRangeFixture()
    const bookmark = {
      anchor: h.point(backward ? 'b' : 'a', backward ? 4 : 1),
      focus: h.point(backward ? 'a' : 'b', backward ? 1 : 4),
      conversionCaret: true,
    }
    h.native.collapse = (node, offset) => {
      h.native.anchorNode = h.native.focusNode = node
      h.native.anchorOffset = h.native.focusOffset = offset
      h.native.rangeCount = 1
      h.native.isCollapsed = true
    }
    try {
      assert.equal(h.controller.restore(bookmark), true, 'verified native clipping must not prevent the conversion caret')
      assert.deepEqual(h.controller.bookmark, bookmark)
      assert.equal(h.controller.active, true)
      assert.equal(h.controller.projected, false, 'the transient clipped range must not own the final caret')
      assert.deepEqual(h.view.selectedIds, ['a', 'b'])
      const focus = h.fields.get(bookmark.focus.blockId)
      assert.equal(h.view.currentId, bookmark.focus.blockId)
      assert.equal(h.document.activeElement, focus.element)
      assert.equal(h.native.anchorNode, focus.child)
      assert.equal(h.native.focusNode, focus.child)
      assert.deepEqual([h.native.anchorOffset, h.native.focusOffset], [bookmark.focus.offset, bookmark.focus.offset])
      const range = h.controller.range
      assert.equal(range.startContainer, h.fields.get('a').child)
      assert.equal(range.startOffset, 1)
      assert.equal(range.endContainer, h.fields.get('b').child)
      assert.equal(range.endOffset, 4)
      assert.equal(h.highlights.size, 1, 'the complete converted range must remain highlighted')
      assert.equal(h.runtime.revision, 1)
    } finally { h.controller.destroy() }
    assert.equal(h.highlights.size, 0)
  })
}

test('conversion rejects a clipped range with a changed anchor without publishing a caret', () => {
  const h = clippedRangeFixture({ onSelection({ native }) { native.anchorOffset = 2 } })
  let collapsed = false
  h.native.collapse = () => { collapsed = true }
  try {
    assert.equal(h.controller.restore({
      anchor: h.point('a', 1), focus: h.point('b', 4), conversionCaret: true,
    }), false)
    assert.equal(collapsed, false)
    assert.equal(h.controller.active, false)
    assert.deepEqual(h.view.selectedIds, [])
    assert.equal(h.highlights.size, 0)
  } finally { h.controller.destroy() }
})

test('verified native clipping does not publish conversion state when the final collapse is ignored', () => {
  const h = clippedRangeFixture()
  h.native.collapse = () => {}
  try {
    assert.equal(h.controller.restore({
      anchor: h.point('a', 1), focus: h.point('b', 4), conversionCaret: true,
    }), false)
    assert.equal(h.controller.active, false)
    assert.deepEqual(h.view.selectedIds, [])
    assert.equal(h.highlights.size, 0)
  } finally { h.controller.destroy() }
})

for (const backward of [false, true]) {
  test(`a committed projection edit retains the verified ${backward ? 'backward' : 'forward'} cross-host range before public observers`, () => {
    const h = clippedRangeFixture()
    const block = id => ({ id, type: 'paragraph', data: { text: 'Alpha' } })
    const store = new DocumentStore({ version: '2.0.0', blocks: [block('a'), block('b')] })
    const history = new HistoryStore()
    Object.defineProperties(h.runtime, {
      revision: { get: () => store.revision },
      generation: { get: () => store.generation },
    })
    const bookmark = {
      anchor: h.point(backward ? 'b' : 'a', backward ? 4 : 1),
      focus: h.point(backward ? 'a' : 'b', backward ? 1 : 4),
    }
    const observed = []
    const engine = new TransactionEngine({
      store, history,
      selection: { capture: () => h.controller.bookmark, restore: value => h.controller.restore(value) },
      onCommit: () => observed.push({ bookmark: h.controller.bookmark, selected: [...h.view.selectedIds], highlights: h.highlights.size }),
    })
    try {
      assert.equal(h.controller.restore(bookmark), true)
      let continueSelection
      engine.execute({
        origin: 'user', name: 'inline.bold',
        selectionBefore: bookmark,
        selectionAfter: () => {
          assert.equal(h.controller.restore(bookmark), true)
          continueSelection = h.controller.prepareRevisionContinuation?.(bookmark)
          return bookmark
        },
        selectionCommit: () => continueSelection?.(),
      }, tx => tx.update('a', { ...block('a'), data: { text: '<b>Alpha</b>' } }))
      assert.deepEqual(observed, [{ bookmark, selected: ['a', 'b'], highlights: 1 }],
        'commit observers must receive the complete author selection, not the native clip')
      assert.deepEqual(h.controller.bookmark, bookmark)
      assert.equal(h.controller.projected, true)
      assert.equal(h.controller.active, true)
      assert.equal(engine.canUndo, true)
      assert.equal(engine.undo(), true)
      assert.deepEqual(h.controller.bookmark, bookmark)
      assert.equal(engine.redo(), true)
      assert.deepEqual(h.controller.bookmark, bookmark)
      assert.equal(continueSelection(), false, 'a completed continuation cannot renew an unrelated revision')
    } finally { h.controller.destroy() }
  })
}

test('a prepared revision continuation cannot be obtained for the clipped native interval alone', () => {
  const h = clippedRangeFixture()
  try {
    assert.equal(h.controller.restore({ anchor: h.point('a', 1), focus: h.point('b', 4) }), true)
    assert.equal(h.controller.prepareRevisionContinuation({ anchor: h.point('a', 1), focus: h.point('a', 5) }), null)
    h.runtime.revision++
    assert.equal(h.controller.bookmark, null)
  } finally { h.controller.destroy() }
})

for (const retirement of ['native interval', 'foreign focus', 'field replacement', 'mode change', 'generation change', 'skipped revision', 'highlight retired', 'destroy']) {
  test(`a committed revision continuation never revives a retired projection: ${retirement}`, () => {
    const h = clippedRangeFixture()
    const bookmark = { anchor: h.point('a', 1), focus: h.point('b', 4) }
    try {
      assert.equal(h.controller.restore(bookmark), true)
      const continueSelection = h.controller.prepareRevisionContinuation?.(bookmark)
      assert.equal(typeof continueSelection, 'function')
      if (retirement === 'native interval') h.native.focusOffset = 3
      if (retirement === 'foreign focus') h.document.activeElement = {}
      if (retirement === 'field replacement') h.replace('b')
      if (retirement === 'mode change') h.runtime.modeEpoch++
      if (retirement === 'generation change') h.runtime.generation++
      if (retirement === 'skipped revision') h.runtime.revision++
      if (retirement === 'highlight retired') h.highlights.clear()
      if (retirement === 'destroy') h.controller.destroy()
      h.runtime.revision++
      const nativeBefore = [h.native.anchorNode, h.native.anchorOffset, h.native.focusNode, h.native.focusOffset]
      const callsBefore = h.calls.native
      assert.equal(continueSelection(), false)
      assert.equal(continueSelection(), false)
      assert.equal(h.controller.bookmark, null)
      assert.equal(h.highlights.size, 0)
      assert.deepEqual([h.native.anchorNode, h.native.anchorOffset, h.native.focusNode, h.native.focusOffset], nativeBefore)
      assert.equal(h.calls.native, callsBefore, 'continuation must never write a native selection')
    } finally { h.controller.destroy() }
  })
}

for (const backward of [false, true]) {
  test(`a ${backward ? 'backward' : 'forward'} nonadjacent range preserves document order and detached selection witnesses`, t => {
    // Deliberately nonlexical IDs, with blocks outside the selected interval.
    const h = mountedRestoreFixture({ blocks: ['a', 'z', 'm', 'b', 'last'], supportsHighlight: true })
    t.after(() => h.controller.destroy())
    const start = h.point('z', 1), end = h.point('b', 4)
    const requested = backward ? { anchor: end, focus: start } : { anchor: start, focus: end }
    const expected = structuredClone(requested)
    assert.equal(h.controller.restore(requested), true)
    assert.deepEqual(h.view.selectedIds, ['z', 'm', 'b'])
    assert.equal(h.controller.active, true)
    assert.deepEqual(h.controller.bookmark, expected)
    const range = h.controller.range
    assert.equal(range.startContainer, h.fields.get('z').child)
    assert.equal(range.startOffset, 1)
    assert.equal(range.endContainer, h.fields.get('b').child)
    assert.equal(range.endOffset, 4)
    assert.equal(h.native.anchorNode, h.fields.get(expected.anchor.blockId).child)
    assert.equal(h.native.focusNode, h.fields.get(expected.focus.blockId).child)
    assert.deepEqual([h.native.anchorOffset, h.native.focusOffset], [expected.anchor.offset, expected.focus.offset])

    // Both the caller-owned input and the returned witnesses may be edited
    // without modifying the already accepted selection or its native range.
    requested.anchor.offset = 0
    requested.focus.blockId = 'last'
    const exposed = h.controller.bookmark
    exposed.anchor.blockId = 'a'
    exposed.focus.offset = 5
    range.setStart(h.fields.get('a').child, 0)
    range.setEnd(h.fields.get('last').child, 5)
    assert.deepEqual(h.controller.bookmark, expected)
    const retained = h.controller.range
    assert.equal(retained.startContainer, h.fields.get('z').child)
    assert.equal(retained.startOffset, 1)
    assert.equal(retained.endContainer, h.fields.get('b').child)
    assert.equal(retained.endOffset, 4)
    assert.deepEqual(h.view.selectedIds, ['z', 'm', 'b'])
    assert.equal(h.highlights.size, 1)
  })
}

test('invalid whole-block selection does not replace the preceding author selection', t => {
  const h = mountedRestoreFixture({ blocks: ['a', 'b', 'c'] })
  t.after(() => h.controller.destroy())
  h.controller.selectBlocks(['a', 'c'])
  assert.deepEqual(h.controller.wholeBlockIds, ['a', 'c'])
  for (const invalid of [null, 'b']) {
    assert.throws(() => h.controller.selectBlocks(invalid), TypeError)
    assert.deepEqual(h.controller.wholeBlockIds, ['a', 'c'])
  }
  for (const invalid of [['b', 'missing'], ['b', 3]]) {
    assert.throws(() => h.controller.selectBlocks(invalid), /Unknown block id/)
    assert.deepEqual(h.controller.wholeBlockIds, ['a', 'c'])
  }
  h.controller.selectBlocks(['b'])
  assert.deepEqual(h.controller.wholeBlockIds, ['b'])
  h.controller.clear()
  assert.deepEqual(h.controller.wholeBlockIds, [])
  assert.equal(h.controller.active, false)
})

for (const retirement of ['clear', 'destroy']) {
  test(`selection ${retirement} cannot remove a successor highlight in the shared document registry`, () => {
    const h = mountedRestoreFixture({ supportsHighlight: true })
    try {
      assert.equal(h.controller.restore({ anchor: h.point('a', 1), focus: h.point('b', 4) }), true)
      assert.equal(h.highlights.size, 1)
      const [key, original] = [...h.highlights][0]
      // A different editor can publish its own highlight under the shared
      // registry key before this controller's former owner is retired.
      const successor = { range: {} }
      assert.notEqual(successor, original)
      h.highlights.set(key, successor)
      h.controller[retirement]()
      assert.equal(h.highlights.size, 1)
      assert.equal(h.highlights.get(key), successor)
      assert.equal(h.controller.active, false)
      assert.equal(h.controller.bookmark, null)
      assert.deepEqual(h.view.selectedIds, [])
    } finally { h.controller.destroy() }
  })
}


// Keep the real event subscriptions and the observable selection/highlight
// ports. Only the native Selection and DOM geometry are modeled here.
for (const [type, retire] of [
  ['focusin', h => { h.document.activeElement = { nodeType: 1 } }],
  ['selectionchange', h => { h.native.focusOffset = 3 }],
]) {
  test(`projected selection retires immediately on ${type} without a logical getter`, t => {
    const h = clippedRangeFixture()
    t.after(() => h.controller.destroy())
    const bookmark = { anchor: h.point('a', 1), focus: h.point('b', 4) }
    assert.equal(h.controller.restore(bookmark), true)
    assert.equal(h.highlights.size, 1)
    assert.deepEqual(h.view.selectedIds, ['a', 'b'])
    // An event without a changed native owner must leave the range intact.
    h.document.dispatchEvent(new Event(type))
    assert.equal(h.highlights.size, 1)
    assert.deepEqual(h.view.selectedIds, ['a', 'b'])
    retire(h)
    const nativeBefore = [h.native.anchorNode, h.native.anchorOffset, h.native.focusNode, h.native.focusOffset]
    const activeBefore = h.document.activeElement
    h.document.dispatchEvent(new Event(type))
    // Do not call active, range or bookmark before these assertions: those
    // getters also reconcile ownership and would hide a missing listener.
    assert.equal(h.highlights.size, 0, 'retired selection is still highlighted after event delivery')
    assert.deepEqual(h.view.selectedIds, [])
    assert.equal(h.document.activeElement, activeBefore)
    assert.deepEqual([h.native.anchorNode, h.native.anchorOffset, h.native.focusNode, h.native.focusOffset], nativeBefore)
    assert.equal(h.controller.bookmark, null)
  })
}

test('document pointer events clear only the retired editor-owned native selection', t => {
  const h = mountedRestoreFixture({ supportsHighlight: true })
  t.after(() => h.controller.destroy())
  h.root.contains = node => [...h.fields.values()].some(field => field.element.contains(node))
  const bookmark = { anchor: h.point('a', 1), focus: h.point('b', 4) }
  const pointer = target => {
    const event = new Event('mousedown', { cancelable: true })
    Object.defineProperty(event, 'target', { value: target })
    assert.equal(h.document.dispatchEvent(event), true)
  }
  assert.equal(h.controller.restore(bookmark), true)
  pointer(h.fields.get('a').element)
  assert.equal(h.highlights.size, 1)
  assert.deepEqual(h.view.selectedIds, ['a', 'b'])
  assert.equal(h.native.rangeCount, 1)
  const outside = { nodeType: 1 }
  pointer(outside)
  assert.equal(h.highlights.size, 0)
  assert.deepEqual(h.view.selectedIds, [])
  assert.equal(h.native.rangeCount, 0)

  h.controller.selectBlocks(['a'])
  const foreignText = { nodeType: 3 }
  Object.assign(h.native, { anchorNode: foreignText, focusNode: foreignText, anchorOffset: 1, focusOffset: 2, rangeCount: 1 })
  pointer(outside)
  assert.deepEqual(h.view.selectedIds, [])
  assert.equal(h.native.rangeCount, 1, 'another owner’s native selection must remain intact')
  assert.equal(h.native.anchorNode, foreignText)
  assert.equal(h.native.focusNode, foreignText)
  assert.deepEqual([h.native.anchorOffset, h.native.focusOffset], [1, 2])
})

test('destroy removes actual selection subscriptions without affecting another editor in the same document', t => {
  const h = mountedRestoreFixture()
  const types = ['mousemove', 'mouseup', 'selectionchange', 'focusin', 'mousedown']
  const rootTypes = ['mousedown', 'dragstart']
  const siblingRoot = Object.assign(new EventTarget(), {
    ownerDocument: h.document,
    classList: { add() {}, remove() {} }, contains: () => false,
  })
  const siblingView = { selectedIds: [], clearSelection() { this.selectedIds = [] } }
  const sibling = new SelectionController({ root: siblingRoot, runtime: h.runtime, reconciler: h.reconciler, view: siblingView })
  t.after(() => { h.controller.destroy(); sibling.destroy() })
  const external = () => {}
  const surviving = new Map()
  for (const type of types) {
    h.document.addEventListener(type, external)
    const listeners = getEventListeners(h.document, type)
    assert.equal(listeners.length, 3, type)
    surviving.set(type, listeners.slice(1))
  }
  for (const type of rootTypes) {
    h.root.addEventListener(type, external)
    assert.equal(getEventListeners(h.root, type).length, 2, type)
    assert.equal(getEventListeners(siblingRoot, type).length, 1, type)
  }
  h.controller.destroy()
  h.controller.destroy()
  for (const type of types) assert.deepEqual(getEventListeners(h.document, type), surviving.get(type), type)
  for (const type of rootTypes) {
    assert.deepEqual(getEventListeners(h.root, type), [external], type)
    assert.equal(getEventListeners(siblingRoot, type).length, 1, type)
  }
  sibling.destroy()
  for (const type of types) assert.deepEqual(getEventListeners(h.document, type), [external], type)
  for (const type of rootTypes) assert.deepEqual(getEventListeners(siblingRoot, type), [], type)
})
