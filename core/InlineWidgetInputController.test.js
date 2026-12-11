import test from 'node:test'
import assert from 'node:assert/strict'
import { getEventListeners } from 'node:events'

import { InlineWidgetInputController } from './InlineWidgetInputController.js'

function fixture(handle = () => null, { onClaim = null, onNativeSettled = null } = {}) {
  const events = {}
  const registrations = []
  const writes = []
  const diagnostics = []
  const claimed = []
  const scheduled = []
  const field = {
    isConnected: true,
    contentEditable: 'true',
    contains(node) { return node === this || node === widget || node === label },
    closest(selector) { return selector === '[contenteditable="true"]' ? this : null },
  }
  const label = { nodeType: 3, textContent:'@Ada', parentElement: null }
  const widget = {
    isConnected: true, isContentEditable: true,
    textContent:'@Ada', firstChild:label,
    contains(node) { return node === this || node === label },
  }
  label.parentElement = widget
  const foreign = {closest(selector) {return selector === '[contenteditable="true"]' ? this : null}}
  const root = Object.assign(new EventTarget(), {
    ownerDocument: Object.assign(new EventTarget(), { defaultView: {
      AbortController,
      getSelection() { return {isCollapsed:true,anchorNode:label,focusNode:label,anchorOffset:3,focusOffset:3} }
    } }),
    addEventListener(type, fn, options) {
      events[type] = fn
      registrations.push({ type, capture: options?.capture === true })
      return EventTarget.prototype.addEventListener.call(this, type, fn, options)
    },
    contains(node) { return node === field || field.contains(node) || node === foreign },
  })
  const runtime = {
    readOnly:false, generation:1, revision:2, modeEpoch:0, health:'ready',
    preparing:false,
    canAccessFormattingSelection() { return !this.readOnly },
    prepareExtensionValue(fn) {
      this.preparing=true
      try{return fn()}finally{this.preparing=false}
    },
    interact(_name, producer) { producer();this.revision++;return true },
    updateInlineWidget(blockId,id,producer) { writes.push(['update',blockId,id,producer()]) },
    removeInlineWidget(blockId,id) { writes.push(['remove',blockId,id]) },
    replaceInlineWidgetWithText(blockId,id,text) { writes.push(['plain',blockId,id,text]) },
  }
  let invokes=0
  const registry={getInlineDefinition:()=>({editing:{handle(input,data) {invokes++;return handle(input,data,runtime)}}})}
  const projection={
    resolveWidgetInputTarget:()=>({
      blockId:'a',fieldKey:'text',inlineId:'mention-1',type:'mention',
      element:widget,data:{id:'ada',name:'Ada'},position:'inside',offset:3,logicalOffset:5,
    }),
    resolveWidgetElement:node=>node===widget?widget:null,
  }
  const occurrence={id:'mention-1',type:'mention',fieldKey:'text',element:widget,instance:{}}
  projection.captureNativeField=()=>({fieldElement:field,occurrences:[occurrence]})
  projection.isCurrentNativeOccurrence=(_blockId,_fieldKey,source)=>source===occurrence
  const reconciler={getEditableField:()=>({key:'text',mode:'rich-text',element:field})}
  const selection={
    setCaret(...args) {writes.push(['caret',...args])},
    capture() {return {anchor:{blockId:'a',fieldKey:'text',offset:5},
      focus:{blockId:'a',fieldKey:'text',offset:5}}},
  }
  const controller=new InlineWidgetInputController({
    root,runtime,registry,reconciler,projection,selection,
    onNativeSettled,
    diagnostics:{emit:(code,metadata)=>diagnostics.push([code,metadata]),
      errorName:error=>error?.name||'UnknownError'},
    onOwnedBeforeInput:()=>{
      claimed.push('retired')
      onClaim?.(controller)
    },
  })
  const emit=(target=field,options={})=>{
    let canceled=false,stopped=false
    const event={
      target,inputType:'deleteContentBackward',isComposing:false,
      cancelable:true,defaultPrevented:false,data:null,
      preventDefault(){this.defaultPrevented=true;canceled=true},
      stopImmediatePropagation(){stopped=true},
      getTargetRanges:()=>[],
      ...options,
    }
    events.beforeinput(event)
    return {event,get canceled(){return canceled},get stopped(){return stopped}}
  }
  return {
    emit,field,foreign,widget,root,runtime,reconciler,projection,registry,selection,controller,writes,diagnostics,claimed,registrations,
    get invokes(){return invokes},
  }
}

test('a proven-owned edit runs under the shared preparation guard and commits once',()=>{
  const state=fixture((input,data,runtime)=>{
    assert.equal(runtime.preparing,true)
    assert.equal(input.offset,3)
    assert.deepEqual(data,{id:'ada',name:'Ada'})
    return {kind:'update',data:{id:'ada',name:'Aa'},caret:2}
  })
  const own=state.emit()
  assert.equal(own.canceled,true)
  assert.equal(own.stopped,true)
  assert.deepEqual(state.writes[0],['update','a','mention-1',{id:'ada',name:'Aa'}])
  assert.equal(state.invokes,1)
  assert.equal(state.runtime.revision,3)
  assert.deepEqual(state.diagnostics,[])
})

test('null is a true pass and keeps native event untouched',()=>{
  const state=fixture(()=>null)
  const own=state.emit()
  assert.equal(own.canceled,false)
  assert.equal(own.stopped,false)
  assert.equal(state.writes.length,0)
  assert.equal(state.runtime.revision,2)
  assert.equal(state.invokes,1)
})

test('a foreign field with retained Mention selection cannot invoke the capability',()=>{
  const state=fixture(()=>{throw new Error('must not run')})
  const own=state.emit(state.foreign)
  assert.equal(own.canceled,false)
  assert.equal(state.invokes,0)
  assert.deepEqual(state.writes,[])
})

test('a widget-targeted controlled event is recognized as belonging to that occurrence',()=>{
  const state=fixture(()=>({kind:'remove',caret:0}))
  const own=state.emit(state.widget)
  assert.equal(own.canceled,true)
  assert.deepEqual(state.writes[0],['remove','a','mention-1'])
})

test('a rejected or invalid owned action is canceled and reported without model changes',()=>{
  const cases=[
    ()=>({kind:'foreign'}),
    ()=>({kind:'update',data:null}),
    ()=>Promise.resolve({kind:'remove'}),
    ()=>{throw new Error('extension error')},
  ]
  for(const decide of cases){
    const state=fixture(decide)
    const own=state.emit()
    assert.equal(own.canceled,true)
    assert.equal(own.stopped,true)
    assert.equal(state.writes.length,0)
    assert.equal(state.diagnostics.length,1)
    assert.equal(state.diagnostics[0][0],'command.failed')
  }
})

test('noncancelable and composing beforeinput do not invoke an extension producer',()=>{
  const state=fixture(()=>({kind:'remove'}))
  assert.equal(state.emit(state.field,{cancelable:false}).canceled,false)
  assert.equal(state.emit(state.field,{isComposing:true}).canceled,false)
  assert.equal(state.invokes,0)
})

test('missing-range word deletion passes when the definition declines to guess a boundary',()=>{
  const state=fixture(()=>null)
  const event=state.emit(state.field,{inputType:'deleteWordBackward'})
  assert.equal(event.canceled,false)
  assert.equal(state.invokes,1)
  assert.deepEqual(state.writes,[])
})

test('a browser deletion crossing a widget boundary skips immediate editing',()=>{
  const state=fixture(()=>{throw new Error('unexpected handle')})
  const own=state.emit(state.field,{
    getTargetRanges:()=>[{
      startContainer:state.field,startOffset:0,
      endContainer:state.widget.firstChild,endOffset:2,
    }],
  })
  assert.equal(own.canceled,false)
  assert.equal(state.invokes,0)
  assert.deepEqual(state.writes,[])
})

test('read-only or invalid runtime phases refuse the event before calling handle',()=>{
  const state=fixture(()=>({kind:'remove'}))
  state.runtime.readOnly=true
  assert.equal(state.emit().canceled,false)
  state.runtime.readOnly=false
  state.runtime.canAccessFormattingSelection=()=>false
  assert.equal(state.emit().canceled,false)
  assert.equal(state.invokes,0)
})

test('missing-range word deletion snapshots every editable widget when one occurrence opts in',()=>{
  const state=fixture()
  const otherLabel={nodeType:3,textContent:'@Grace'}
  const otherWidget={
    isConnected:true,isContentEditable:true,textContent:'@Grace',firstChild:otherLabel,
    contains(node){return node===this||node===otherLabel},
  }
  const contains=state.field.contains.bind(state.field)
  state.field.contains=node=>contains(node)||otherWidget.contains(node)
  state.runtime.get=()=>({type:'paragraph'})
  state.projection.captureNativeField=()=>({
    blockId:'a',fieldKey:'text',fieldElement:state.field,
    occurrences:[{
      id:'mention-1',type:'mention',fieldKey:'text',element:state.widget,
      beforeText:'@Ada',data:{id:'ada',name:'Ada'},
      optedIn:true,instance:{},
    },{
      id:'mention-2',type:'mention',fieldKey:'text',element:otherWidget,
      beforeText:'@Grace',data:{id:'grace',name:'Grace'},
      optedIn:false,instance:{},
    }],
  })
  const original={target:state.field,inputType:'deleteWordBackward',defaultPrevented:false,isTrusted:false}
  const snapshot=state.controller.captureNativeDeletion(
    {blockId:'a',fieldKey:'text',mode:'rich-text',element:state.field},
    original,state.root.ownerDocument.defaultView.getSelection())
  assert.equal(snapshot?.blockType,'paragraph')
  assert.deepEqual(snapshot?.occurrences.map(({id,optedIn})=>[id,optedIn]), [
    ['mention-1',true],['mention-2',false],
  ])
  assert.equal(snapshot?.occurrences[1].element,otherWidget)
  assert.equal(snapshot?.originalEvent,original)
  assert.equal(snapshot?.trusted,false)
  assert.equal(snapshot?.fieldElement,state.field)
})

test('changed native label prepares one sidecar update and then delivers a retained notice',()=>{
  const state=fixture()
  const events=[]
  state.runtime.get=()=>({type:'paragraph'})
  const instance={}
  const occurrence={id:'mention-1',type:'mention',fieldKey:'text',element:state.widget,
    beforeText:'@Ada',data:{id:'ada',name:'Ada'},optedIn:true,instance}
  state.projection.captureNativeField=()=>({blockId:'a',fieldKey:'text',
    fieldElement:state.field,occurrences:[occurrence]})
  state.projection.isCurrentNativeOccurrence=()=>true
  state.projection.applyNativeInlineChanges=(...args)=>events.push(['apply',args[2]])
  state.projection.retireNativeInlineChanges=()=>events.push(['retire'])
  state.projection.notifyNativeInlineEdit=(blockId,id,notice)=>{
    events.push(['notice',blockId,id,notice.labelChanged,notice.text])
  }
  state.runtime.observeExtension=fn=>fn()
  state.runtime.reconcileNativeInlineInput=(snapshot,prepare)=>{
    const actions=state.runtime.prepareExtensionValue(prepare)
    assert.equal(actions.length,1)
    snapshot.applyChanges(actions)
    snapshot.settle(actions,'committed')
    return {status:'committed'}
  }
  state.registry.getInlineDefinition=()=>({editing:{
    handle:()=>null,
    reconcileNative(input,data){
      assert.equal(state.runtime.preparing,true)
      assert.equal(input.beforeText,'@Ada')
      assert.equal(input.text,'@Ad')
      return {kind:'update',data:{...data,name:'Ad'}}
    },
  }})
  const event={target:state.field,inputType:'deleteWordBackward',defaultPrevented:false,isTrusted:false}
  const snapshot=state.controller.captureNativeDeletion(
    {blockId:'a',fieldKey:'text',mode:'rich-text',element:state.field},
    event,state.root.ownerDocument.defaultView.getSelection())
  assert.ok(snapshot)
  state.widget.textContent='@Ad'
  const result=state.controller.completeNativeDeletion(snapshot,{target:state.field})
  assert.equal(result.status,'committed')
  assert.deepEqual(events.map(row=>row[0]),['apply','retire','notice'])
  assert.equal(events[0][1][0].action.data.name,'Ad')
  assert.deepEqual(state.diagnostics,[])
})

test('native sidecar finalization uses the normalized document supplied by the runtime',()=>{
  const state=fixture()
  state.runtime.get=()=>({type:'paragraph'})
  const calls=[]
  const instance={}
  const source={id:'mention-1',type:'mention',fieldKey:'text',element:state.widget,
    beforeText:'@Ada',data:{id:'ada',name:'Ada'},optedIn:true,instance}
  state.projection.captureNativeField=()=>({blockId:'a',fieldKey:'text',
    fieldElement:state.field,occurrences:[source]})
  state.projection.isCurrentNativeOccurrence=()=>true
  state.projection.applyNativeInlineChanges=()=>calls.push('DOM')
  state.projection.finalizeNativeInlineUpdates=(blockId,fieldKey,changes,inline)=>{
    assert.deepEqual([blockId,fieldKey],['a','text'])
    calls.push(['finalize',inline['mention-1'].data.name,changes.length])
  }
  state.projection.retireNativeInlineChanges=()=>calls.push('retire')
  state.projection.notifyNativeInlineEdit=()=>true
  state.runtime.observeExtension=fn=>fn()
  state.runtime.reconcileNativeInlineInput=(snapshot,prepare)=>{
    const changes=state.runtime.prepareExtensionValue(prepare)
    snapshot.applyChanges(changes)
    snapshot.finalizeChanges(changes,{'mention-1':{
      type:'mention',dataVersion:1,data:{id:'ada',name:'Ada'},
    }})
    snapshot.settle(changes,'unchanged')
    return {status:'unchanged'}
  }
  state.registry.getInlineDefinition=()=>({editing:{
    reconcileNative:()=>({kind:'update',data:{id:'ada',name:'  Ada '}}),
  }})
  const event={target:state.field,inputType:'deleteWordBackward',defaultPrevented:false,isTrusted:false}
  const snapshot=state.controller.captureNativeDeletion({
    blockId:'a',fieldKey:'text',mode:'rich-text',element:state.field,
  },event,state.root.ownerDocument.defaultView.getSelection())
  state.widget.textContent='@Ad'
  const settled=state.controller.completeNativeDeletion(snapshot,{target:state.field})
  assert.deepEqual(settled.status,'unchanged')
  assert.deepEqual(calls,['DOM',['finalize','Ada',1],'retire'])
})

test('native reconciliation refuses label drift in a surviving non-opted widget',()=>{
  const state=fixture()
  state.runtime.get=()=>({type:'paragraph'})
  const snapshot={
    blockId:'a',fieldKey:'text',blockType:'paragraph',fieldElement:state.field,
    generation:state.runtime.generation,revision:state.runtime.revision,
    occurrences:[{id:'plain-1',type:'plain',fieldKey:'text',element:state.widget,
      beforeText:'@Ada',data:{id:'ada'},optedIn:false,instance:{}}],
    selectionBefore:null,applyChanges(){},
  }
  state.projection.isCurrentNativeOccurrence=()=>true
  state.runtime.reconcileNativeInlineInput=(_capture,prepare)=>
    state.runtime.prepareExtensionValue(prepare)
  state.widget.textContent='@Ad'
  assert.throws(()=>state.controller.completeNativeDeletion(snapshot,{}),/Non-opted inline/)
  assert.equal(state.diagnostics.length,1)
})

test('failed native reconciliation restores the same Mention occurrence and label-local selection',()=>{
  const state=fixture()
  const applied=[]
  state.runtime.get=()=>({type:'paragraph',inline:{'mention-1':{type:'mention'}}})
  state.runtime.observeExtension=fn=>fn()
  state.widget.firstChild={
    nodeType:3,textContent:'@Ada',length:4,
    parentElement:{focus(){applied.push('focus')}},
  }
  state.projection.captureNativeField=()=>({
    occurrences:[{id:'mention-1',type:'mention',element:state.widget}],
  })
  state.root.ownerDocument.defaultView.getSelection=()=>({
    setBaseAndExtent(node,a,other,b){applied.push([node,a,other,b])},
  })
  state.runtime.reconcileNativeInlineInput=()=>{
    throw new Error('Native payload update failed')
  }
  const snapshot={
    blockId:'a',fieldKey:'text',blockType:'paragraph',
    fieldElement:state.field,generation:1,revision:2,
    occurrences:[{id:'mention-1',type:'mention'}],
    beforeLabelSelection:{
      anchor:{id:'mention-1',offset:2},
      focus:{id:'mention-1',offset:3},
    },
  }
  assert.throws(()=>state.controller.completeNativeDeletion(snapshot,{}),/Native payload update failed/)
  assert.equal(applied[0],'focus')
  assert.deepEqual(applied[1],[state.widget.firstChild,2,state.widget.firstChild,3])
  assert.equal(state.diagnostics.length,1)
})

test('native deletion failure after a revision change leaves label recovery untouched',()=>{
  const state=fixture()
  let focused=0
  state.runtime.get=()=>({type:'paragraph',inline:{'mention-1':{type:'mention'}}})
  state.projection.captureNativeField=()=>{
    focused++
    return {occurrences:[{id:'mention-1',type:'mention',element:state.widget}]}
  }
  state.runtime.reconcileNativeInlineInput=()=>{
    state.runtime.revision++
    throw new Error('Recover failed')
  }
  const snapshot={
    blockId:'a',fieldKey:'text',blockType:'paragraph',
    fieldElement:state.field,generation:1,revision:2,
    occurrences:[{id:'mention-1',type:'mention'}],
    beforeLabelSelection:{anchor:{id:'mention-1',offset:1},focus:{id:'mention-1',offset:3}},
  }
  assert.throws(()=>state.controller.completeNativeDeletion(snapshot,{}),/Recover failed/)
  assert.equal(focused,0)
  assert.equal(state.diagnostics.length,1)
})

test('native capture rejects a noncollapsed selection whose focus belongs to another field',()=>{
  const state=fixture()
  state.runtime.get=()=>({type:'paragraph'})
  state.projection.captureNativeField=()=>({blockId:'a',fieldKey:'text',
    fieldElement:state.field,
    occurrences:[{id:'mention-1',type:'mention',element:state.widget,
      optedIn:true,beforeText:'@Ada',data:{id:'ada',name:'Ada'},instance:{}}]})
  state.field.ownerDocument={createRange(){return {
    setStart(node,offset){this.startContainer=node;this.startOffset=offset},
    setEnd(node,offset){this.endContainer=node;this.endOffset=offset},
    intersectsNode(node){return node===state.widget},
  }}}
  const native={
    anchorNode:state.widget.firstChild,
    focusNode:{nodeType:3,textContent:'Unrelated'},
    isCollapsed:false,rangeCount:1,
    getRangeAt:()=>({startContainer:state.widget.firstChild,startOffset:0,
      endContainer:state.widget.firstChild,endOffset:4}),
  }
  const input={target:state.field,inputType:'deleteWordBackward',
    defaultPrevented:false,isTrusted:false,getTargetRanges:()=>[]}
  assert.equal(state.controller.captureNativeDeletion({
    blockId:'a',fieldKey:'text',mode:'rich-text',element:state.field,
  },input,native),null)
})

test('crossing a non-opted widget does not borrow an unrelated opted-in occurrence',()=>{
  const state=fixture()
  state.runtime.get=()=>({type:'paragraph'})
  const notOpted={isConnected:true,isContentEditable:true}
  const outside={nodeType:3,textContent:'Before'}
  const inside={nodeType:3,textContent:'Label'}
  notOpted.contains=node=>node===notOpted||node===inside
  state.field.contains=node=>node===state.field||node===outside
    ||node===inside||node===notOpted||node===state.widget
    ||node===state.widget.firstChild
  state.projection.captureNativeField=()=>({blockId:'a',fieldKey:'text',
    fieldElement:state.field,
    occurrences:[
      {id:'other',type:'mention',element:state.widget,optedIn:true,
        beforeText:'@Ada',data:{id:'ada',name:'Ada'},instance:{}},
      {id:'locked',type:'plain',element:notOpted,optedIn:false,
        beforeText:'Label',data:{},instance:{}},
    ]})
  state.field.ownerDocument={
    createRange(){return {
      setStart(node,offset){this.startContainer=node;this.startOffset=offset},
      setEnd(node,offset){this.endContainer=node;this.endOffset=offset},
      intersectsNode(node){return node===notOpted},
    }}
  }
  const input={target:state.field,inputType:'deleteWordBackward',
    defaultPrevented:false,isTrusted:false,
    getTargetRanges:()=>[{
      startContainer:outside,startOffset:0,endContainer:inside,endOffset:2,
    }]}
  assert.equal(state.controller.captureNativeDeletion({
    blockId:'a',fieldKey:'text',mode:'rich-text',element:state.field,
  },input,{isCollapsed:false,anchorNode:outside,focusNode:inside,rangeCount:1}),null)
})

test('a nested auxiliary button cannot borrow a retained Mention selection for native deletion',()=>{
  const state=fixture()
  state.runtime.get=()=>({type:'paragraph'})
  const button={
    nodeType:1,
    closest(selector){return selector.includes('button')?this:null},
  }
  state.widget.contains=node=>node===state.widget||node===state.widget.firstChild||node===button
  state.field.contains=node=>node===state.field||state.widget.contains(node)
  state.projection.resolveWidgetElement=node=>node===button?state.widget:null
  state.projection.captureNativeField=()=>({blockId:'a',fieldKey:'text',
    fieldElement:state.field,occurrences:[{
      id:'mention-1',type:'mention',element:state.widget,
      beforeText:'@Ada',data:{id:'ada',name:'Ada'},
      optedIn:true,instance:{},
    }],
  })
  const native=state.root.ownerDocument.defaultView.getSelection()
  const input={
    target:button,inputType:'deleteWordBackward',defaultPrevented:false,
    isTrusted:false,getTargetRanges:()=>[],
  }
  assert.equal(state.controller.captureNativeDeletion({
    blockId:'a',fieldKey:'text',mode:'rich-text',element:state.field,
  },input,native),null)
})

test('a collapsed browser target range is not a usable word-deletion interval',()=>{
  const state=fixture()
  state.runtime.get=()=>({type:'paragraph'})
  state.projection.captureNativeField=()=>({blockId:'a',fieldKey:'text',
    fieldElement:state.field,
    occurrences:[{id:'mention-1',type:'mention',element:state.widget,
      beforeText:'@Ada',data:{id:'ada',name:'Ada'},
      optedIn:true,instance:{}}]})
  const label=state.widget.firstChild
  const collapsed={
    startContainer:label,startOffset:2,
    endContainer:label,endOffset:2,
    collapsed:true,
  }
  const input={
    target:state.field,inputType:'deleteWordBackward',
    defaultPrevented:false,isTrusted:false,
    getTargetRanges:()=>[collapsed],
  }
  const native=state.root.ownerDocument.defaultView.getSelection()
  assert.equal(state.controller.captureNativeDeletion({
    blockId:'a',fieldKey:'text',mode:'rich-text',element:state.field,
  },input,native)?.inputType,'deleteWordBackward')
})

test('a collapsed browser target range permits a directly owned character deletion fallback',()=>{
  const state=fixture(input=>{
    assert.equal(input.inputType,'deleteContentBackward')
    assert.equal(input.deletionRange,undefined)
    return {kind:'update',data:{id:'ada',name:'Ad'},caret:3}
  })
  const text=state.widget.firstChild
  const own=state.emit(state.field,{
    getTargetRanges:()=>[{
      startContainer:text,startOffset:3,
      endContainer:text,endOffset:3,collapsed:true,
    }],
  })
  assert.equal(own.canceled,true)
  assert.equal(state.invokes,1)
  assert.deepEqual(state.writes[0],[
    'update','a','mention-1',{id:'ada',name:'Ad'},
  ])
})

test('failed post-native caret restoration cannot skip settled widget notices',()=>{
  const state=fixture()
  const notices=[]
  state.runtime.get=()=>({type:'paragraph'})
  state.runtime.observeExtension=operation=>operation()
  const source={id:'mention-1',type:'mention',fieldKey:'text',
    element:state.widget,beforeText:'@Ada',data:{id:'ada',name:'Ada'},
    optedIn:true,instance:{}}
  state.projection.isCurrentNativeOccurrence=()=>true
  state.projection.retireNativeInlineChanges=()=>{}
  state.projection.notifyNativeInlineEdit=(_blockId,_id,notice)=>{notices.push(notice)}
  state.root.ownerDocument.createRange=()=>({
    selectNodeContents(){},setEnd(){},toString(){return '@A'},
  })
  state.root.ownerDocument.defaultView.getSelection=()=>({
    anchorNode:state.widget.firstChild,anchorOffset:2,
    focusNode:state.widget.firstChild,focusOffset:2,
    setBaseAndExtent(){throw new Error('selection restoration refused')},
  })
  state.runtime.reconcileNativeInlineInput=(snapshot)=>{
    snapshot.settle([], 'unchanged')
    return {status:'unchanged'}
  }
  const snapshot={
    blockId:'a',fieldKey:'text',blockType:'paragraph',
    fieldElement:state.field,
    generation:state.runtime.generation,revision:state.runtime.revision,
    occurrences:[source],selectionBefore:null,
  }
  assert.deepEqual(state.controller.completeNativeDeletion(snapshot,{}),{
    status:'unchanged',inside:true,
  })
  assert.equal(notices.length,1)
  assert.equal(notices[0].caret,2)
})

test('failed stale inline discard reports diagnostics without authoring another change',()=>{
  const state=fixture()
  state.runtime.get=()=>({type:'paragraph'})
  let calls=0
  state.runtime.discardProjectionEdits=()=>{
    calls++
    throw new Error('projection restore failed')
  }
  const snapshot={blockId:'a',fieldKey:'text',blockType:'paragraph',
    fieldElement:state.field,generation:state.runtime.generation,
    revision:state.runtime.revision,
  }
  assert.throws(()=>state.controller.discardStaleNativeDeletion(snapshot),
    /projection restore failed/)
  assert.equal(calls,1)
  assert.equal(state.diagnostics.length,1)
  assert.equal(state.diagnostics[0][0],'command.failed')
  assert.deepEqual(state.writes,[])
})

test('claiming an inline edit retires prior pending input before a stopped bubble event',()=>{
  const accepted=fixture(()=>({kind:'remove',caret:0}))
  const owned=accepted.emit()
  assert.equal(owned.canceled,true)
  assert.deepEqual(accepted.claimed,['retired'])

  const failed=fixture(()=>{throw new Error('owned decision failed')})
  assert.equal(failed.emit().canceled,true)
  assert.deepEqual(failed.claimed,['retired'])

  const passed=fixture(()=>null)
  assert.equal(passed.emit().canceled,false)
  assert.deepEqual(passed.claimed,[])

  const foreign=fixture(()=>({kind:'remove'}))
  assert.equal(foreign.emit(foreign.foreign).canceled,false)
  assert.deepEqual(foreign.claimed,[])
})

test('a later native selection change revokes queued inline caret restoration',async()=>{
  const state=fixture(()=>({kind:'update',data:{id:'ada',name:'Ad'},caret:3}))
  state.field.ownerDocument=state.root.ownerDocument
  const moved={nodeType:3,textContent:'Unrelated'}
  let caretCalls=0
  const native={
    isCollapsed:true,
    anchorNode:state.widget.firstChild,anchorOffset:3,
    focusNode:state.widget.firstChild,focusOffset:3,
    setBaseAndExtent(){caretCalls++},
  }
  state.root.ownerDocument.defaultView.getSelection=()=>native
  const owned=state.emit()
  assert.equal(owned.canceled,true)
  native.anchorNode=moved
  native.focusNode=moved
  native.anchorOffset=0
  native.focusOffset=0
  await Promise.resolve()
  assert.equal(caretCalls,0,'A queued callback stole a subsequent user selection')
  assert.equal(state.writes.filter(call=>call[0]==='caret').length,0)
})


test('new native-control focus cancels a deferred inline caret even when selection stays unchanged',async()=>{
  for(const action of [
    {kind:'update',data:{id:'ada',name:'Ad'},caret:3},
    {kind:'remove',caret:0},
  ]){
    const state=fixture(()=>action)
    state.field.ownerDocument=state.root.ownerDocument
    const document=state.root.ownerDocument
    document.activeElement=state.widget
    let nativeCaretWrites=0
    const label=state.widget.firstChild
    const native={
      isCollapsed:true,
      anchorNode:label,focusNode:label,
      anchorOffset:3,focusOffset:3,
      setBaseAndExtent(){nativeCaretWrites++},
    }
    document.defaultView.getSelection=()=>native
    assert.equal(state.emit().canceled,true)
    assert.equal(state.runtime.revision,3,
      'The author operation must commit before focus handoff')
    const button={nodeType:1,tagName:'BUTTON'}
    document.activeElement=button
    await Promise.resolve()
    assert.equal(nativeCaretWrites,0,
      'A queued inline action moved native selection after button acquired focus')
    assert.deepEqual(state.writes.filter(call=>call[0]==='caret'),[],
      'A queued inline action reclaimed a caret from another control')
    assert.equal(document.activeElement,button,
      'A queued inline action replaced the author\'s newer focus')
  }
})

test('unchanged native selection permits the just-accepted inline caret result',async()=>{
  const state=fixture(()=>({kind:'update',data:{id:'ada',name:'Ad'},caret:3}))
  state.field.ownerDocument=state.root.ownerDocument
  let caretCalls=0,position=null
  const native={
    isCollapsed:true,
    anchorNode:state.widget.firstChild,anchorOffset:3,
    focusNode:state.widget.firstChild,focusOffset:3,
    setBaseAndExtent(node,offset,endNode,endOffset){
      caretCalls++
      position=[node,offset,endNode,endOffset]
    },
  }
  state.root.ownerDocument.defaultView.getSelection=()=>native
  const owned=state.emit()
  assert.equal(owned.canceled,true)
  await Promise.resolve()
  assert.equal(caretCalls,1,'Own inline caret was never restored')
  assert.deepEqual(position,[state.widget.firstChild,3,state.widget.firstChild,3])
})


test('accepted inline edit cannot restore a caret after read-only to editable round trip',async()=>{
  const state=fixture(()=>({kind:'update',data:{id:'ada',name:'Ad'},caret:3}))
  state.field.ownerDocument=state.root.ownerDocument
  let caretCalls=0
  const label=state.widget.firstChild
  const native={
    isCollapsed:true,anchorNode:label,anchorOffset:3,focusNode:label,focusOffset:3,
    setBaseAndExtent(){caretCalls++},
  }
  state.root.ownerDocument.defaultView.getSelection=()=>native
  const owned=state.emit()
  assert.equal(owned.canceled,true)
  const committedRevision=state.runtime.revision
  // Terminal control transitions do not edit authored content, so neither
  // the document revision nor the mounted field/selection identity changes.
  state.runtime.readOnly=true
  state.runtime.modeEpoch++
  state.runtime.readOnly=false
  state.runtime.modeEpoch++
  assert.equal(state.runtime.revision,committedRevision)
  await Promise.resolve()
  assert.equal(caretCalls,0,'retired inline edit stole focus after read-only round trip')
  assert.equal(state.writes.filter(call=>call[0]==='caret').length,0)
})

test('retired InlineWidgetInputController cannot claim a captured inline beforeinput',()=>{
  const state=fixture(()=>({kind:'remove'}))
  state.controller.destroy()
  const event=state.emit()
  assert.equal(event.canceled,false,'retired capture callback claimed native editing')
  assert.equal(event.stopped,false)
  assert.equal(state.invokes,0,'retired capture callback invoked inline editing extension')
  assert.deepEqual(state.writes,[])
})

test('retired InlineWidgetInputController cannot capture or settle a stale native deletion',()=>{
  const state=fixture()
  let fieldReads=0, commits=0
  state.reconciler.getEditableField=()=>{
    fieldReads++
    throw new Error('retired inline controller read a detached field')
  }
  state.runtime.reconcileNativeInlineInput=()=>{
    commits++
    throw new Error('retired inline controller attempted a canonical commit')
  }
  const original={
    target:state.field,inputType:'deleteWordBackward',
    defaultPrevented:false,isTrusted:false,
  }
  const snapshot={
    blockId:'a',fieldKey:'text',blockType:'paragraph',
    fieldElement:state.field,occurrences:[],
    generation:state.runtime.generation,revision:state.runtime.revision,
  }
  state.controller.destroy()
  assert.equal(state.controller.captureNativeDeletion(
    {blockId:'a',fieldKey:'text',mode:'rich-text',element:state.field},
    original,state.root.ownerDocument.defaultView.getSelection()),null)
  assert.deepEqual(state.controller.completeNativeDeletion(snapshot,original),{status:'stale'})
  assert.doesNotThrow(()=>state.controller.discardStaleNativeDeletion(snapshot))
  assert.equal(fieldReads,0)
  assert.equal(commits,0)
})

test('a retired inline input owner leaves subsequent beforeinput untouched',()=>{
  const state=fixture(()=>({kind:'remove',caret:0}))
  state.runtime.get=()=>({type:'paragraph'})
  state.controller.destroy()
  // An integration may invoke an earlier captured callback directly; it
  // cannot exercise a once-valid editing handle after the owner is retired.
  const late=state.emit()
  assert.equal(late.canceled,false)
  assert.equal(state.runtime.revision,2)
  assert.deepEqual(state.writes,[])
})

test('reentrant inline-controller destroy while claiming beforeinput prevents a late model commit',()=>{
  const state=fixture(()=>({kind:'remove',caret:0}),{
    onClaim: controller=>controller.destroy(),
  })
  const oldRevision=state.runtime.revision
  const event=state.emit()
  assert.equal(event.canceled,true,'controller already owned the event before teardown')
  assert.equal(event.stopped,true)
  assert.deepEqual(state.claimed,['retired'])
  assert.deepEqual(state.writes,[],
    'destruction during the owning beforeinput callback allowed a later canonical edit')
  assert.equal(state.runtime.revision,oldRevision)
})
test('retired inline action producer cannot consume the original native beforeinput', () => {
  let state
  state = fixture(() => {
    state.controller.destroy()
    return {kind:'remove'}
  })
  const result = state.emit()
  assert.equal(state.invokes, 1)
  assert.equal(result.canceled, false,
    'destroyed inline controller intercepted the native event after its plugin returned')
  assert.equal(result.stopped, false)
  assert.deepEqual(state.claimed, [])
  assert.deepEqual(state.writes, [],
    'retired plugin issued a canonical inline edit')
})

test('read-only round trip during an inline action producer cannot commit its old event', () => {
  const state = fixture((_input, _data, runtime) => {
    runtime.readOnly = true
    runtime.modeEpoch++
    runtime.readOnly = false
    runtime.modeEpoch++
    return {kind:'remove'}
  })
  const beforeRevision = state.runtime.revision
  const result = state.emit()
  assert.equal(result.canceled, false,
    'inline event from prior control epoch suppressed native editing after mode replacement')
  assert.equal(result.stopped, false)
  assert.deepEqual(state.writes, [],
    'a prior edit epoch performed an inline authoring transaction')
  assert.equal(state.runtime.revision, beforeRevision)
})
test('deferred inline caret cannot write after its widget resolver destroys the owner', async () => {
  const state = fixture(() => ({kind:'update',data:{id:'ada',name:'Ad'},caret:3}))
  state.field.ownerDocument = state.root.ownerDocument
  let nativeWrites = 0
  const label = state.widget.firstChild
  const native = {
    anchorNode:label,focusNode:label,anchorOffset:3,focusOffset:3,
    setBaseAndExtent() { nativeWrites++ },
  }
  state.root.ownerDocument.defaultView.getSelection = () => native
  const resolve = state.projection.resolveWidgetElement
  let retiredDuringResolve = false
  const priorRevision = state.runtime.revision
  state.projection.resolveWidgetElement = node => {
    if (state.runtime.revision > priorRevision && !retiredDuringResolve) {
      retiredDuringResolve = true
      state.controller.destroy()
    }
    return resolve(node)
  }
  assert.equal(state.emit().canceled, true)
  assert.equal(state.runtime.revision, priorRevision + 1,
    'the controlled inline edit was not committed before delayed focus')
  await Promise.resolve()
  assert.equal(retiredDuringResolve, true, 'deferred widget resolver was not exercised')
  assert.equal(nativeWrites, 0,
    'resolver destroyed inline scope but an obsolete native selection was still restored')
  assert.deepEqual(state.writes.filter(x => x[0] === 'caret'), [])
})
test('native inline notices stop when caret restoration destroys their owner', () => {
  const state = fixture()
  const notices = []
  state.runtime.get = () => ({type:'paragraph'})
  state.runtime.observeExtension = operation => operation()
  const source = {
    id:'mention-1',type:'mention',fieldKey:'text',element:state.widget,
    beforeText:'@Ada',data:{id:'ada',name:'Ada'},optedIn:true,instance:{},
  }
  state.projection.isCurrentNativeOccurrence = () => true
  state.projection.retireNativeInlineChanges = () => {}
  state.projection.notifyNativeInlineEdit = (_id, _inlineId, notice) => notices.push(notice)
  state.root.ownerDocument.createRange = () => ({
    selectNodeContents() {}, setEnd() {}, toString() {return '@Ad'},
  })
  const label = state.widget.firstChild
  let restorations = 0
  state.root.ownerDocument.defaultView.getSelection = () => ({
    anchorNode:label,focusNode:label,anchorOffset:2,focusOffset:2,
    setBaseAndExtent() {
      restorations++
      state.controller.destroy()
    },
  })
  state.runtime.reconcileNativeInlineInput = snapshot => {
    snapshot.settle([{...source,action:{kind:'update',data:{id:'ada',name:'Ad'}}}], 'committed')
    return {status:'committed'}
  }
  const captured = {
    blockId:'a',fieldKey:'text',blockType:'paragraph',
    fieldElement:state.field,
    generation:state.runtime.generation,revision:state.runtime.revision,
    occurrences:[source],selectionBefore:null,
  }
  assert.equal(state.controller.completeNativeDeletion(captured,{}).status,'committed')
  assert.equal(restorations,1, 'native caret restoration did not run')
  assert.deepEqual(notices,[],
    'a destroyed inline controller still sent plugin notices after native focus callbacks')
})

// The projection adapter models a permitted successful recreation, not the
// controller's completion algorithm. Its occurrence identity can change at
// the same public id, independently from the captured DOM selection.
function recreatedCaretFixture(caret = 2) {
  const action={kind:'update',data:{id:'ada',name:'Updated'}}
  if(caret!==null)action.caret=caret
  const h=fixture(()=>action)
  const applied=[]
  const doc=h.root.ownerDocument
  h.field.ownerDocument=doc
  doc.activeElement=h.field
  const native={isCollapsed:true,anchorNode:h.widget.firstChild,focusNode:h.widget.firstChild,
    anchorOffset:3,focusOffset:3,setBaseAndExtent(...args){applied.push(args)}}
  doc.defaultView.getSelection=()=>native
  let current={id:'mention-1',type:'mention',fieldKey:'text',element:h.widget,instance:{}}
  h.projection.captureNativeField=()=>{
    assert.equal(h.runtime.preparing,true,'result occurrence must be read under preparation')
    return {fieldElement:h.field,occurrences:[current]}
  }
  h.projection.isCurrentNativeOccurrence=(_blockId,_fieldKey,source)=>source===current
  h.projection.resolveWidgetElement=element=>element===current.element?element:null
  const successor=()=>{
    const text={nodeType:3,textContent:'Updated'}
    const element={isConnected:true,isContentEditable:true,firstChild:text,
      contains(node){return node===this||node===text}}
    text.parentElement=element
    return {id:'mention-1',type:'mention',fieldKey:'text',element,instance:{}}
  }
  h.runtime.updateInlineWidget=(_blockId,_id,producer)=>{
    producer()
    h.widget.isConnected=false
    current=successor()
    // The real transaction's logical selection is outside the atomic widget
    // before the controller performs its one allowed label-local completion.
    native.anchorNode=native.focusNode=h.field
    native.anchorOffset=native.focusOffset=1
  }
  return {h,applied,native,doc,get current(){return current},replace(){current=successor()}}
}

test('immediate inline caret is bound to the accepted replacement, not the retired target', async()=>{
  const f=recreatedCaretFixture()
  assert.equal(f.h.emit().canceled,true)
  assert.deepEqual(f.applied,[],'completion must remain queued')
  const text=f.current.element.firstChild
  await Promise.resolve()
  assert.deepEqual(f.applied,[[text,2,text,2]])
  assert.deepEqual(f.h.diagnostics,[])
})

for(const supersede of ['occurrence','selection','field','mode','revision','generation','destroy']){
  test(`queued replacement caret cannot outlive a newer ${supersede}`,async()=>{
    const f=recreatedCaretFixture()
    f.h.emit()
    if(supersede==='occurrence')f.replace()
    if(supersede==='selection')f.native.anchorOffset++
    if(supersede==='field')f.h.reconciler.getEditableField=()=>({element:{}})
    if(supersede==='mode')f.h.runtime.modeEpoch+=2
    if(supersede==='revision')f.h.runtime.revision++
    if(supersede==='generation')f.h.runtime.generation++
    if(supersede==='destroy')f.h.controller.destroy()
    await Promise.resolve()
    assert.deepEqual(f.applied,[])
    assert.deepEqual(f.h.writes.filter(item=>item[0]==='caret'),[])
  })
}

function nativeSettlementFocusFixture(transfer = 'none') {
  const outcome = { name: 'Ada', commits: 0, retirements: 0, freshQueriesRetired: 0,
    restorations: 0, currentId: 'a', notices: [] }
  const h = fixture(() => null, { onNativeSettled() { outcome.freshQueriesRetired++ } })
  const doc = h.root.ownerDocument
  const body = {}, outside = {}, keep = {}, keepText = { nodeType: 3, textContent: 'Untouched' }
  doc.activeElement = h.field
  const label = h.widget.firstChild
  Object.assign(label, { textContent: '@Aa', data: '@Aa', length: 3 })
  h.widget.textContent = '@Aa'
  const native = { anchorNode: label, focusNode: label, anchorOffset: 2, focusOffset: 2,
    setBaseAndExtent(anchorNode, anchorOffset, focusNode, focusOffset) {
      outcome.restorations++
      Object.assign(native, { anchorNode, anchorOffset, focusNode, focusOffset })
      focus(h.field)
    } }
  doc.defaultView.getSelection = () => native
  doc.createRange = () => {
    let end = 0
    return { selectNodeContents() {}, setEnd(_node, offset) { end = offset },
      toString() { return '@Aa'.slice(0, end) } }
  }
  let afterSourceFocus = null
  function focus(element) {
    if (doc.activeElement === element) return
    doc.activeElement = element
    if (element === h.field) outcome.currentId = 'a'
    if (element === keep) {
      outcome.currentId = 'keep'
      Object.assign(native, { anchorNode: keepText, focusNode: keepText, anchorOffset: 4, focusOffset: 4 })
    }
    const event = new Event('focusin')
    Object.defineProperty(event, 'target', { value: element })
    doc.dispatchEvent(event)
    if (element === h.field) afterSourceFocus?.()
  }
  const source = { id: 'mention-1', type: 'mention', fieldKey: 'text', element: h.widget,
    beforeText: '@Ada', data: { id: 'ada', name: 'Ada' }, optedIn: true, instance: {} }
  h.projection.isCurrentNativeOccurrence = () => true
  h.projection.retireNativeInlineChanges = () => { outcome.retirements++ }
  h.projection.notifyNativeInlineEdit = (_blockId, _id, notice) => { outcome.notices.push(notice) }
  h.registry.getInlineDefinition = () => ({ editing: {
    reconcileNative: () => ({ kind: 'update', data: { id: 'ada', name: 'Aa' } }),
  } })
  h.runtime.observeExtension = operation => operation()
  h.runtime.reconcileNativeInlineInput = (snapshot, prepare) => {
    const changes = h.runtime.prepareExtensionValue(prepare)
    outcome.name = changes[0].action.data.name
    outcome.commits++
    if (transfer === 'preparation') {
      doc.activeElement = body
      Object.assign(native, { anchorNode: h.field, focusNode: h.field, anchorOffset: 1, focusOffset: 1 })
      focus(h.field)
    }
    h.runtime.revision++
    if (transfer === 'outside') focus(outside)
    if (transfer === 'field') focus(keep)
    if (transfer === 'projection') doc.activeElement = body
    snapshot.settle(changes, 'committed')
    return { status: 'committed' }
  }
  const captured = { blockId: 'a', fieldKey: 'text', blockType: 'paragraph', fieldElement: h.field,
    inputType: 'deleteContentBackward',
    generation: h.runtime.generation, revision: h.runtime.revision, occurrences: [source], selectionBefore: null }
  return { h, doc, native, outside, keep, keepText, outcome,
    complete: () => h.controller.completeNativeDeletion(captured, {}),
    handOffDuringOwnFocus() { afterSourceFocus = () => focus(keep) } }
}

for (const transfer of ['outside', 'field']) {
  test(`native settlement preserves the ${transfer} focus acquired by its commit observer`, () => {
    const f = nativeSettlementFocusFixture(transfer)
    assert.equal(f.complete().status, 'committed')
    assert.equal(f.outcome.name, 'Aa')
    assert.equal(f.outcome.commits, 1)
    assert.equal(f.outcome.retirements, 1, 'focus handoff skipped committed occurrence cleanup')
    assert.equal(f.doc.activeElement, transfer === 'outside' ? f.outside : f.keep,
      'native inline settlement reclaimed the observer focus')
    assert.equal(f.outcome.currentId, transfer === 'outside' ? 'a' : 'keep')
    assert.equal(f.outcome.restorations, 0)
    assert.equal(f.outcome.freshQueriesRetired, 0, 'the old native edit retired a newer interaction query')
    assert.deepEqual(f.outcome.notices, [{ inputType: 'deleteContentBackward', text: '@Aa', labelChanged: true, caret: null }],
      'committed notices must survive with exterior caret ownership')
    if (transfer === 'field') {
      assert.equal(f.native.anchorNode, f.keepText)
      assert.equal(f.native.anchorOffset, 4)
    }
    assert.equal(getEventListeners(f.doc, 'focusin').length, 0)
  })
}

for (const transfer of ['none', 'projection', 'preparation']) {
  test(`native settlement retains ordinary label caret and query after ${transfer} focus loss`, () => {
    const f = nativeSettlementFocusFixture(transfer)
    assert.equal(f.complete().status, 'committed')
    assert.equal(f.outcome.name, 'Aa')
    assert.equal(f.outcome.commits, 1)
    assert.equal(f.outcome.retirements, 1)
    assert.equal(f.doc.activeElement, f.h.field)
    assert.equal(f.outcome.currentId, 'a')
    assert.equal(f.outcome.restorations, 1)
    assert.equal(f.outcome.freshQueriesRetired, 1)
    assert.equal(f.native.anchorNode, f.h.widget.firstChild)
    assert.equal(f.native.anchorOffset, 2)
    assert.deepEqual(f.outcome.notices, [{ inputType: 'deleteContentBackward', text: '@Aa', labelChanged: true, caret: 2 }])
    assert.equal(getEventListeners(f.doc, 'focusin').length, 0)
  })
}

test('native settlement retains a newer handoff made during its own permitted focus restoration', () => {
  const f = nativeSettlementFocusFixture('projection')
  f.handOffDuringOwnFocus()
  assert.equal(f.complete().status, 'committed')
  assert.equal(f.outcome.name, 'Aa')
  assert.equal(f.outcome.commits, 1)
  assert.equal(f.outcome.retirements, 1)
  assert.equal(f.outcome.restorations, 1, 'the ordinary restoration did not exercise its focus observer')
  assert.equal(f.doc.activeElement, f.keep)
  assert.equal(f.outcome.currentId, 'keep')
  assert.equal(f.native.anchorNode, f.keepText)
  assert.equal(f.native.anchorOffset, 4)
  assert.equal(f.outcome.freshQueriesRetired, 0)
  assert.deepEqual(f.outcome.notices, [{ inputType: 'deleteContentBackward', text: '@Aa', labelChanged: true, caret: null }])
  assert.equal(getEventListeners(f.doc, 'focusin').length, 0)
})

test('native settlement releases its temporary focus observation when reconciliation fails', () => {
  const f = nativeSettlementFocusFixture()
  const error = new Error('native reconciliation rejected')
  f.h.runtime.reconcileNativeInlineInput = () => { throw error }
  assert.throws(f.complete, actual => actual === error)
  assert.equal(f.outcome.commits, 0)
  assert.equal(f.outcome.restorations, 0)
  assert.deepEqual(f.outcome.notices, [])
  assert.equal(getEventListeners(f.doc, 'focusin').length, 0)
})

test('accepted replacement without an inline caret retains exterior logical completion',async()=>{
  const f=recreatedCaretFixture(null)
  f.h.emit()
  await Promise.resolve()
  assert.deepEqual(f.applied,[])
  assert.deepEqual(f.h.writes,[['caret','a',{fieldKey:'text',offset:6}]])
})

// Capture capability arguments outside the extension failure-containment
// boundary. The DOM adapter supplies only an independently chosen text range.
for (const inputType of ['deleteContentBackward', 'insertReplacementText', 'insertText']) {
  test(`inline ${inputType} delivers the exact edit input and original sidecar to its registered capability`, t => {
    const h = fixture(), calls = []
    t.after(() => h.controller.destroy())
    const label = h.widget.firstChild, document = h.root.ownerDocument
    const authored = '@A😀Z', payload = { id: '42', name: 'A😀Z' }
    label.textContent = h.widget.textContent = authored
    h.widget.ownerDocument = document
    document.createRange = () => {
      let end
      return { selectNodeContents() {}, setEnd(node, offset) {
        if (node !== label) throw new Error('Unknown label endpoint')
        end = offset
      }, toString: () => authored.slice(0, end) }
    }
    const target = h.projection.resolveWidgetInputTarget()
    h.projection.resolveWidgetInputTarget = () => ({ ...target, data: payload, position: 'inside', offset: 4 })
    const editing = { handle(input, data) { calls.push({ receiver: this, input, data }); return null } }
    h.registry.getInlineDefinition = () => ({ editing })
    const data = inputType === 'deleteContentBackward' ? null : 'Ö'
    const owned = h.emit(h.field, { inputType, data, getTargetRanges: () => [
      { startContainer: label, startOffset: 2, endContainer: label, endOffset: 4 },
    ] })
    assert.equal(owned.canceled, false)
    assert.equal(owned.stopped, false)
    assert.equal(calls.length, 1)
    assert.equal(calls[0].receiver, editing)
    assert.deepEqual(calls[0].input, { inputType, position: 'inside', offset: 4, text: '@A😀Z', data,
      ...(inputType === 'insertText' ? {} : { deletionRange: { start: 2, end: 4 } }) })
    assert.deepEqual(calls[0].data, payload)
    assert.deepEqual(h.writes, [])
    assert.deepEqual(h.diagnostics, [])
  })
}

test('a prepared widget edit owns its payload before the event claim invokes external observers', t => {
  const action = { kind: 'update', data: { id: '42', name: 'Accepted', details: { score: 7 } }, caret: 2 }
  let claimed = 0
  const h = fixture(() => action, { onClaim() {
    claimed++
    action.kind = 'remove'
    action.data.name = 'Changed during claim'
    action.data.details.score = 99
  } })
  t.after(() => h.controller.destroy())
  const owned = h.emit()
  assert.equal(owned.canceled, true)
  assert.equal(owned.stopped, true)
  assert.equal(claimed, 1)
  assert.deepEqual(h.writes, [['update', 'a', 'mention-1', { id: '42', name: 'Accepted', details: { score: 7 } }]])
  assert.deepEqual(h.diagnostics, [])
})

for (const [action, write, offset] of [
  [{ kind: 'update', data: { id: 'ada', name: 'Ad' }, caret: 2 }, ['update', 'a', 'mention-1', { id: 'ada', name: 'Ad' }], 6],
  [{ kind: 'remove' }, ['remove', 'a', 'mention-1'], 5],
  [{ kind: 'replace-text', text: '🦊Hi', caret: 2 }, ['plain', 'a', 'mention-1', '🦊Hi'], 7],
  [{ kind: 'replace-text', text: '🦊Hi', caret: 99 }, ['plain', 'a', 'mention-1', '🦊Hi'], 9],
  [{ kind: 'replace-text', text: '🦊Hi' }, ['plain', 'a', 'mention-1', '🦊Hi'], 5],
]) {
  test(`inline ${action.kind} plans the canonical caret at ${offset} after exactly one edit`, async t => {
    const h = fixture(() => action), interactions = []
    t.after(() => h.controller.destroy())
    // Observe the interaction interface, not the transaction implementation.
    // Browser integration tests separately verify actual native restoration.
    h.runtime.interact = (name, operation, selectionAfter) => {
      operation()
      interactions.push({ name, bookmark: selectionAfter() })
      h.runtime.revision++
      return true
    }
    const owned = h.emit()
    assert.equal(owned.canceled, true)
    assert.equal(owned.stopped, true)
    const point = { blockId: 'a', fieldKey: 'text', offset }
    assert.deepEqual(interactions, [{ name: 'inline.edit', bookmark: { anchor: point, focus: point } }])
    assert.deepEqual(h.writes, [write])
    assert.equal(h.runtime.revision, 3)
    assert.deepEqual(h.diagnostics, [])
  })
}

for (const [name, action] of [
  ['array data', { kind: 'update', data: [] }],
  ['numeric replacement', { kind: 'replace-text', text: 123 }],
  ['negative caret', { kind: 'remove', caret: -1 }],
  ['fractional caret', { kind: 'remove', caret: 1.5 }],
  ['string caret', { kind: 'remove', caret: '2' }],
]) {
  test(`an owned inline action with ${name} is rejected before the canonical mutation`, t => {
    const h = fixture(() => action)
    t.after(() => h.controller.destroy())
    const owned = h.emit()
    assert.equal(h.invokes, 1)
    assert.equal(owned.canceled, true)
    assert.equal(owned.stopped, true)
    assert.deepEqual(h.claimed, ['retired'])
    assert.deepEqual(h.writes, [])
    assert.equal(h.runtime.revision, 2)
    assert.deepEqual(h.diagnostics, [['command.failed', { operation: 'inline-widget.immediate', errorName: 'TypeError' }]])
  })
}

for (const [retirement, retire] of [
  ['document revision', h => { h.runtime.revision++ }],
  ['document generation', h => { h.runtime.generation++ }],
  ['widget owner', h => { h.projection.resolveWidgetElement = () => null }],
]) {
  test(`an inline action prepared before a newer ${retirement} cannot claim the event`, t => {
    const h = fixture(() => { retire(h); return { kind: 'remove' } })
    t.after(() => h.controller.destroy())
    const owned = h.emit()
    assert.equal(h.invokes, 1)
    assert.equal(owned.canceled, false)
    assert.equal(owned.stopped, false)
    assert.deepEqual(h.claimed, [])
    assert.deepEqual(h.writes, [])
    assert.deepEqual(h.diagnostics, [])
  })
}

test('native inline route status belongs only to its original event and cannot survive retirement', t => {
  const h = fixture(), original = {}, successor = {}, result = { status: 'committed', inside: true }
  t.after(() => h.controller.destroy())
  assert.equal(h.controller.nativeInputRoute(original), null)
  h.controller.markNativeInputEvent(original, result)
  result.status = 'failed'; result.inside = false
  assert.deepEqual(h.controller.nativeInputRoute(original), { status: 'committed', inside: true })
  assert.equal(h.controller.nativeInputRoute(successor), null)
  h.controller.markNativeInputEvent(successor, null)
  assert.deepEqual(h.controller.nativeInputRoute(successor), { status: 'failed', inside: false })
  assert.deepEqual(h.controller.nativeInputRoute(original), { status: 'committed', inside: true })
  h.controller.destroy()
  assert.equal(h.controller.nativeInputRoute(original), null)
  assert.equal(h.controller.nativeInputRoute(successor), null)
  h.controller.markNativeInputEvent(original, { status: 'committed', inside: true })
  assert.equal(h.controller.nativeInputRoute(original), null)
})

// Model the author field as the event target; registration, cancellation and
// subscriber lifetime use the real EventTarget. Native bubbling across DOM
// ancestors remains the responsibility of the browser fixtures.
function dispatchWidgetInput(h, { prevented = false } = {}) {
  const event = Object.assign(new Event('beforeinput', { cancelable: true }), {
    inputType: 'deleteContentBackward', data: null, isComposing: false, getTargetRanges: () => [],
  })
  Object.defineProperty(event, 'target', { value: h.field })
  if (prevented) event.preventDefault()
  assert.equal(h.root.dispatchEvent(event), !event.defaultPrevented)
  return event
}

test('inline event ownership precedes later listeners and teardown removes only its subscription', t => {
  const first = fixture(() => ({ kind: 'remove' })), second = fixture(() => ({ kind: 'remove' }))
  t.after(() => { first.controller.destroy(); second.controller.destroy() })
  // The earlier capture owner must be registered before the native bubble
  // owner. EventTarget itself does not simulate DOM capture/bubble phases.
  assert.deepEqual(first.registrations, [{ type: 'beforeinput', capture: true }])
  assert.deepEqual(second.registrations, [{ type: 'beforeinput', capture: true }])
  const [handler] = getEventListeners(first.root, 'beforeinput')
  const [sibling] = getEventListeners(second.root, 'beforeinput')
  assert.equal(typeof handler, 'function')
  assert.equal(typeof sibling, 'function')
  let downstream = 0
  const external = () => { downstream++ }
  first.root.addEventListener('beforeinput', external)
  assert.equal(dispatchWidgetInput(first).defaultPrevented, true)
  assert.deepEqual(first.writes, [['remove', 'a', 'mention-1']])
  assert.equal(downstream, 0, 'owned inline input must not reach the later persistence listener')
  assert.deepEqual(second.writes, [])
  first.controller.destroy()
  first.controller.destroy()
  assert.deepEqual(getEventListeners(first.root, 'beforeinput'), [external])
  assert.deepEqual(getEventListeners(second.root, 'beforeinput'), [sibling])
  assert.equal(dispatchWidgetInput(first).defaultPrevented, false)
  assert.equal(downstream, 1)
  assert.equal(first.invokes, 1)
  assert.equal(first.writes.length, 1)
  assert.equal(dispatchWidgetInput(second).defaultPrevented, true)
  assert.deepEqual(second.writes, [['remove', 'a', 'mention-1']])
  second.controller.destroy()
  assert.deepEqual(getEventListeners(second.root, 'beforeinput'), [])
})

test('an already prevented beforeinput cannot acquire inline mutation authority', t => {
  const h = fixture(() => ({ kind: 'remove' }))
  t.after(() => h.controller.destroy())
  assert.equal(dispatchWidgetInput(h, { prevented: true }).defaultPrevented, true)
  assert.equal(h.invokes, 0)
  assert.deepEqual(h.claimed, [])
  assert.deepEqual(h.writes, [])
  assert.equal(h.runtime.revision, 2)
  assert.equal(dispatchWidgetInput(h).defaultPrevented, true)
  assert.deepEqual(h.writes, [['remove', 'a', 'mention-1']])
})

test('an inline capability receives detached sidecar data even when it declines to edit', t => {
  const canonical = { id: 'ada', name: 'Ada', details: { tags: ['author'] } }
  const h = fixture((_input, data) => {
    data.name = 'Changed locally'
    data.details.tags.push('extension-local')
    return null
  })
  t.after(() => h.controller.destroy())
  const target = h.projection.resolveWidgetInputTarget()
  h.projection.resolveWidgetInputTarget = () => ({ ...target, data: canonical })
  assert.equal(dispatchWidgetInput(h).defaultPrevented, false)
  assert.equal(h.invokes, 1)
  assert.deepEqual(canonical, { id: 'ada', name: 'Ada', details: { tags: ['author'] } })
  assert.deepEqual(h.writes, [])
  assert.equal(h.runtime.revision, 2)
  assert.deepEqual(h.diagnostics, [])
})

test('a rejected inline interaction cannot schedule a caret for an uncommitted edit', async t => {
  const f = recreatedCaretFixture()
  const { h } = f
  t.after(() => h.controller.destroy())
  let admitted = 0
  const original = h.runtime.interact
  h.runtime.interact = () => { admitted++; return false }
  assert.equal(dispatchWidgetInput(h).defaultPrevented, true)
  assert.equal(admitted, 1)
  assert.equal(h.runtime.revision, 2)
  await Promise.resolve()
  assert.deepEqual(f.applied, [])
  assert.deepEqual(h.writes, [])
  h.runtime.interact = original
  assert.equal(dispatchWidgetInput(h).defaultPrevented, true)
  const label = f.current.element.firstChild
  await Promise.resolve()
  assert.deepEqual(f.applied, [[label, 2, label, 2]])
  assert.equal(h.runtime.revision, 3)
})
