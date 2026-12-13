// @ts-check
import { uid } from '../../plugin-kit/index.js'
import { invokeObserver } from '../../shared/invokeObserver.js'
import { synchronousResult } from '../../shared/synchronousResult.js'
import { setSafeUrlAttribute } from '../../shared/sanitize/sanitizeUrl.js'
import { mentionWidgetSchema } from '../../shared/inlineSchemas/mention.js'
import { containedTextRange } from '../../shared/containedTextRange.js'
import { findNodeAtOffset } from '../../shared/textOffset.js'
import { decideMentionLabelEdit, mentionCharacterDeletion } from './labelEdit.js'

const STYLES_URL=new URL('./styles.css',import.meta.url).href
const NATIVE_DELETION_INPUTS=new Set([
  'deleteContentBackward','deleteContentForward',
  'deleteWordBackward','deleteWordForward',
  'deleteSoftLineBackward','deleteSoftLineForward',
  'deleteHardLineBackward','deleteHardLineForward','deleteEntireSoftLine',
])
const ICON='<svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="7" r="4"/><path d="M5.5 21a6.5 6.5 0 0 1 13 0"/><path d="M19 8v6m-3-3h6"/></svg>'

function isElement(value,document){
  const Ctor=document.defaultView?.HTMLElement
  return !!Ctor&&value instanceof Ctor
}

/** @param {() => HTMLElement | null | undefined} render */
function renderOptionalRow(render) {
  try {
    return synchronousResult(render())
  } catch {
    return null
  }
}

/** @param {HTMLElement} field @param {number} offset */
function caretRect(field,offset){
  const point=findNodeAtOffset(field,offset,'end')
  const range=field.ownerDocument.createRange()
  range.setStart(point.node,point.offset)
  range.collapse(true)
  const rect=range.getClientRects()[0]
  return rect&&rect.height>0?rect:null
}

function normalizeResult(raw) {
  const page = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : null
  const source = page ? page.items : raw
  const items = []
  if (Array.isArray(source)) {
    for (const item of source) {
      if (!item || typeof item !== 'object') continue
      const { id, name, ...metadata } = item
      if ((typeof id === 'string' || Number.isFinite(id)) && typeof name === 'string') {
        items.push({ ...metadata, id, name })
      }
    }
  }
  const nextPageUrl = page?.nextPageUrl
  const cursor = typeof nextPageUrl === 'string' && nextPageUrl ? nextPageUrl : null
  return { items, cursor }
}

/**
 * @typedef {Object} MentionV2Options
 * @property {string} [trigger='@'] Single-code-point trigger that starts mention search.
 * @property {(query:string,nextPageUrl:string|null,context:{signal:AbortSignal})=>Promise<any>} [searchFunction] Resolve mention candidates for the current query and optional next page.
 * @property {number} [debounceDelay=300] Delay in milliseconds before invoking mention search.
 * @property {string} [noResultsText] Fallback label shown when search returns no candidates.
 * @property {string} [dropdownClass] Additional class applied to the mention results popup.
 * @property {(data:{id:string|number,name:string})=>void} [onMentionSelect] Observer invoked after a mention is committed.
 * @property {(data:any,index:number,isActive:boolean)=>HTMLElement|null|undefined} [renderItem] Render one search-result row in the editor owner document.
 * @property {(text:string)=>HTMLElement|null|undefined} [renderNoResults] Render custom empty-search content.
 * @property {()=>HTMLElement|null|undefined} [renderLoading] Render custom loading content while fetching more results.
 */

/** Create an immutable inline mention-widget definition.\n * @param {MentionV2Options} [options] Consumer-owned options snapshotted by the factory.\n * @returns {import('../../plugin-kit/types').InlinePluginDefinition<{id:string,name:string}>}\n */
export function createMentionPlugin(options={}){
  if(!options||typeof options!=='object'||Array.isArray(options))throw new TypeError('Mention options must be an object')
  const captured={...options}
  const trigger=captured.trigger??'@'
  if(typeof trigger!=='string'||Array.from(trigger).length!==1)throw new TypeError('Mention trigger must be exactly one Unicode code point')
  const snapshot=Object.freeze({...captured,trigger})
  const delay=Number.isFinite(snapshot.debounceDelay)?Math.max(0,Number(snapshot.debounceDelay)):300

  return Object.freeze({
    type:'mention',
    label:Object.freeze({key:'title',fallback:'Mention'}),
    icon:ICON,
    styles:Object.freeze([STYLES_URL]),
    trigger,
    schema:mentionWidgetSchema,
    toText:data=>trigger+data.name,
    editing:Object.freeze({
      handle(input,data){
        const inputType=input.inputType
        const deleting=NATIVE_DELETION_INPUTS.has(inputType)
        const inserting=(inputType==='insertText'||inputType==='insertReplacementText')
          &&typeof input.data==='string'
        if(!deleting&&!inserting)return null
        const display=trigger+data.name

        // A browser target range can cover a whole grapheme while native
        // Backspace removes only its final combining mark. For an interior
        // character edit, reconcile the browser's actual label through the
        // existing native-input owner instead of predicting its text change.
        if(input.position==='inside'&&input.deletionRange
          &&(inputType==='deleteContentBackward'||inputType==='deleteContentForward'))return null

        let interval=input.deletionRange??null
        if(!interval){
          // Word/line deletions without an explicit target interval belong
          // to native reconciliation. Character fallback alone may infer
          // exactly one whole Unicode code point from a collapsed caret.
          if(inputType!=='deleteContentBackward'&&inputType!=='deleteContentForward')return null
          let offset=input.offset
          if(input.position==='after')offset=display.length
          if(input.position==='before')offset=0
          interval=mentionCharacterDeletion(display,offset,
            inputType==='deleteContentBackward'?'backward':'forward')
          if(!interval)return null
        }
        return decideMentionLabelEdit({
          trigger,current:data,display,range:interval,
          replacement:inserting?input.data:'',
        })
      },
      reconcileNative(input,data){
        return decideMentionLabelEdit({
          trigger,current:data,display:input.beforeText,
          range:{start:0,end:input.beforeText.length},
          replacement:input.text,
        })
      },
    }),
    insertion:Object.freeze({
      trailingText:'\u00a0',
      createInitial(){
        return {kind:/** @type {'text'} */('text'),text:trigger}
      },
    }),
    setup(runtimeContext){
      let destroyed=false
      let popup=null
      let popupHandle=null
      let popupPresentation=null
      let activeSession=null
      let items=[]
      let selected=0
      let cursor=null
      let query=''
      let searchController=null
      let timer=null
      let loadingMore=false
      let compositionSession=null
      let rowController=null
      let focusVersion=0
      const onFocusIn=()=>{focusVersion++}
      const widgetEntries=new Map()
      const listboxId='oe-mention-'+uid()

      const view=runtimeContext.ownerDocument.defaultView??globalThis
      const setCaret=(node,offset)=>{
        const selection=runtimeContext.ownerDocument.defaultView?.getSelection?.()
        if(!selection)return
        const range=runtimeContext.ownerDocument.createRange()
        try{
          range.setStart(node,offset)
          range.collapse(true)
          selection.removeAllRanges()
          selection.addRange(range)
        }catch{}
      }
      const fieldForSpan=span=>span.parentElement?.closest?.('[contenteditable="true"]')??span.parentElement??span
      const ownsEvent=(entry,event)=>{
        if(event.target?.closest?.('input, textarea, select, button'))return false
        return event.target===fieldForSpan(entry.span)||entry.span.contains(event.target)
      }
      const ownedAtNode=node=>{
        if(!node)return null
        const element=node.nodeType===1?node:node.parentElement
        const span=element?.closest?.('[data-inline-plugin="mention"]')
        const entry=span?widgetEntries.get(span):null
        return entry&&span.isConnected?entry:null
      }
      const ownedAtCaret=()=>ownedAtNode(runtimeContext.ownerDocument.defaultView?.getSelection?.()?.anchorNode)
      const ownedAtDeletionBoundary=inputType=>{
        const selection=runtimeContext.ownerDocument.defaultView?.getSelection?.()
        if(!selection?.isCollapsed||!selection.anchorNode)return null
        const node=selection.anchorNode,offset=selection.anchorOffset
        let adjacent=null
        if(inputType==='deleteContentBackward'){
          if(node.nodeType===3&&offset===0)adjacent=node.previousSibling
          else if(node.nodeType===1&&offset>0)adjacent=node.childNodes[offset-1]
        }else if(inputType==='deleteContentForward'){
          if(node.nodeType===3&&offset===(node.textContent?.length??0))adjacent=node.nextSibling
          else if(node.nodeType===1)adjacent=node.childNodes[offset]
        }
        const entry=adjacent?widgetEntries.get(adjacent):null
        return entry&&entry.span.isConnected?entry:null
      }
      const offsetInSpan=(entry,node,offset)=>{
        if(!node||!entry.span.contains(node))return null
        try{
          const range=runtimeContext.ownerDocument.createRange()
          range.selectNodeContents(entry.span)
          range.setEnd(node,offset)
          return range.toString().length
        }catch{return null}
      }
      const caretOffsetInSpan=entry=>{
        const selection=runtimeContext.ownerDocument.defaultView?.getSelection?.()
        return selection?offsetInSpan(entry,selection.anchorNode,selection.anchorOffset):null
      }
      const clearTimer=()=>{
        if(timer!==null){
          view.clearTimeout(timer)
          timer=null
        }
      }
      const abortSearch=()=>{
        const retired=searchController
        searchController=null
        clearTimer()
        loadingMore=false
        retired?.abort()
      }
      const clearAria=session=>{
        const anchor=session?.anchor
        if(!anchor)return
        if(anchor.getAttribute('aria-controls')===listboxId)anchor.removeAttribute('aria-controls')
        anchor.removeAttribute('aria-expanded')
        anchor.removeAttribute('aria-haspopup')
        anchor.removeAttribute('aria-autocomplete')
        anchor.removeAttribute('aria-activedescendant')
      }
      const syncAria=()=>{
        const anchor=activeSession?.anchor
        if(!anchor||!popup)return
        anchor.setAttribute('aria-controls',listboxId)
        anchor.setAttribute('aria-expanded','true')
        anchor.setAttribute('aria-haspopup','listbox')
        anchor.setAttribute('aria-autocomplete','list')
        const active=popup.querySelector('.oe-mention-item--active[role="option"]')
        if(active?.id)anchor.setAttribute('aria-activedescendant',active.id)
        else anchor.removeAttribute('aria-activedescendant')
      }
      const retireRows=()=>{
        rowController?.abort()
        rowController=null
      }
      const close=(expectedSession=activeSession)=>{
        if(expectedSession&&expectedSession!==activeSession)return
        retireRows()
        const session=activeSession
        if(session?.editEntry){
          const entry=session.editEntry
          if(!entry.dead&&entry.span.isConnected){
            entry.span.classList.remove('oe-ip--mention--editing')
            try{entry.project(entry.context.getData())}catch{}
          }
        }
        activeSession=null
        items=[]
        selected=0
        cursor=null
        query=''
        clearAria(session)
        const handle=popupHandle
        const closingPopup=popup
        popupHandle=null
        popupPresentation=null
        popup=null
        // An abort listener can synchronously reopen Mention.
        abortSearch()
        handle?.close()
        closingPopup?.remove()
      }

      const render=()=>{
        retireRows()
        const surface=popup
        if(!surface)return
        const Ctor=runtimeContext.ownerDocument.defaultView?.AbortController??AbortController
        const controller=new Ctor()
        rowController=controller
        const signal=controller.signal,session=activeSession
        runtimeContext.signal.addEventListener('abort',()=>controller.abort(),{once:true,signal})
        surface.replaceChildren()
        if(signal.aborted)return
        if(items.length===0){
          const text=snapshot.noResultsText??runtimeContext.t('noResults','No results')
          const custom = renderOptionalRow(() => snapshot.renderNoResults?.(text))
          if(signal.aborted)return
          if(isElement(custom,runtimeContext.ownerDocument)){
            custom.classList.add('oe-mention-no-results')
            custom.setAttribute('role','status')
            surface.appendChild(custom)
          }else{
            const empty=runtimeContext.ownerDocument.createElement('div')
            empty.className='oe-mention-item oe-mention-no-results'
            empty.setAttribute('role','status')
            empty.textContent=text
            surface.appendChild(empty)
          }
          if(!signal.aborted)syncAria()
          return
        }

        for(const [index,item] of items.entries()){
          let row=renderOptionalRow(() => snapshot.renderItem?.({ ...item }, index, index === selected))
          if(signal.aborted)return
          if(!isElement(row,runtimeContext.ownerDocument)){
            const button=runtimeContext.ownerDocument.createElement('button')
            button.type='button'
            button.className='oe-mention-item'
            row=button
            if(item.avatar){
              const image=runtimeContext.ownerDocument.createElement('img')
              image.className='oe-mention-avatar'
              image.alt=''
              setSafeUrlAttribute(image,'src',String(item.avatar),'media')
              row.appendChild(image)
            }else{
              const placeholder=runtimeContext.ownerDocument.createElement('span')
              placeholder.className='oe-mention-avatar-placeholder'
              placeholder.textContent=(item.name||'?').charAt(0).toUpperCase()
              row.appendChild(placeholder)
            }
            const info=runtimeContext.ownerDocument.createElement('span')
            info.className='oe-mention-info'
            const name=runtimeContext.ownerDocument.createElement('span')
            name.className='oe-mention-name'
            name.textContent=item.name
            info.appendChild(name)
            if(item.details){
              const details=runtimeContext.ownerDocument.createElement('span')
              details.className='oe-mention-details'
              details.textContent=String(item.details)
              info.appendChild(details)
            }
            row.appendChild(info)
          }
          row.classList.add('oe-mention-item')
          row.classList.toggle('oe-mention-item--active',index===selected)
          row.dataset.index=String(index)
          row.id=`${listboxId}-option-${index}`
          row.setAttribute('role','option')
          row.setAttribute('aria-selected',String(index===selected))
          row.addEventListener('mousedown',event=>event.preventDefault(),{signal})
          row.addEventListener('click',()=>{
            if(activeSession!==session)return
            selected=index
            commitSelected()
          },{signal})
          surface.appendChild(row)
          if(signal.aborted)return
        }
        syncAria()
        const active=surface.querySelector('.oe-mention-item--active')
        queueMicrotask(()=>{
          if(!signal.aborted&&active?.isConnected&&popup?.contains(active))active.scrollIntoView({block:'nearest'})
        })
      }

      const showLoading=()=>{
        const surface=popup
        if(!surface)return false
        let loader = renderOptionalRow(() => snapshot.renderLoading?.())
        if(popup!==surface)return false
        if(!isElement(loader,runtimeContext.ownerDocument)){
          loader=runtimeContext.ownerDocument.createElement('div')
          loader.className='oe-mention-loading'
          loader.textContent=runtimeContext.t('loading','Loading...')
        }
        loader.classList.add('oe-mention-loading')
        loader.setAttribute('role','status')
        surface.appendChild(loader)
        return popup===surface
      }

      const commitSelected=()=>{
        const session=activeSession
        const item=items[selected]
        if(!session||!item)return
        const payload={id:String(item.id),name:item.name}
        if(session.commit(payload,{trailingText:'\u00a0'})){
          invokeObserver(()=>snapshot.onMentionSelect?.({id:item.id,name:item.name}))
          close(session)
        }
      }

      const load=async(nextPageUrl=null,append=false)=>{
        const session=activeSession
        if(!session||destroyed)return
        if(typeof snapshot.searchFunction!=='function'){
          items=[]
          cursor=null
          render()
          return
        }
        searchController?.abort()
        const Ctor=runtimeContext.ownerDocument.defaultView?.AbortController??AbortController
        const controller=new Ctor()
        searchController=controller
        const abort=()=>controller.abort(runtimeContext.signal.reason)
        runtimeContext.signal.addEventListener('abort',abort,{once:true,signal:controller.signal})
        try{
          if(append){
            loadingMore=true
            if(!showLoading())return
          }
          const raw=await snapshot.searchFunction(query,nextPageUrl,{signal:controller.signal})
          if(controller.signal.aborted||session!==activeSession)return
          const normalized=normalizeResult(raw)
          // Reading a provider's result may synchronously start another query.
          if(controller.signal.aborted||session!==activeSession)return
          items=append?[...items,...normalized.items]:normalized.items
          cursor=normalized.cursor
          selected=Math.min(selected,Math.max(0,items.length-1))
          render()
        }catch{
          if(!controller.signal.aborted&&session===activeSession){
            if(!append){
              items=[]
              cursor=null
            }
            render()
          }
        }finally{
          if(searchController===controller)searchController=null
          if(activeSession===session)loadingMore=false
        }
      }

      const startEditSession=(entry,nextText,nextOffset,version=focusVersion)=>{
        const current=()=>!destroyed&&!runtimeContext.signal.aborted
          &&focusVersion===version&&!entry.dead&&!entry.readOnly&&entry.span.isConnected
        if(!current())return
        const field=fieldForSpan(entry.span)
        if(!field)return
        const query=nextText.startsWith(trigger)?nextText.slice(trigger.length):nextText
        const session={
          blockId:entry.context.blockId,
          fieldKey:entry.context.fieldKey,
          query,
          range:Object.freeze({start:0,end:0}),
          anchor:field,
          editEntry:entry,
          commit(payload,options){
            if(entry.dead||entry.readOnly||!entry.span.isConnected)return false
            try{
              entry.context.updateData(()=>payload,options)
              return true
            }catch{return false}
          },
          cancel(){close(session)},
        }
        schedule(session)
        if(!current())return
        entry.span.classList.add('oe-ip--mention--editing')
        const text=entry.span.firstChild
        if(text?.nodeType===3)setCaret(text,Math.min(nextOffset,text.data.length))
      }

      const removeMention=(entry)=>{
        close()
        const span=entry.span
        const field=fieldForSpan(span)
        entry.context.commitDomMutation(()=>{
          const previous=span.previousSibling
          const next=span.nextSibling
          span.remove()
          if(previous?.nodeType===3){
            setCaret(previous,previous.textContent?.length??0)
          }else if(next){
            const range=runtimeContext.ownerDocument.createRange()
            const selection=runtimeContext.ownerDocument.defaultView?.getSelection?.()
            try{
              range.setStartBefore(next)
              range.collapse(true)
              selection?.removeAllRanges()
              selection?.addRange(range)
            }catch{}
          }else if(field){
            const range=runtimeContext.ownerDocument.createRange()
            const selection=runtimeContext.ownerDocument.defaultView?.getSelection?.()
            try{
              range.selectNodeContents(field)
              range.collapse(false)
              selection?.removeAllRanges()
              selection?.addRange(range)
            }catch{}
          }
        })
      }

      const unwrapMention=(entry,text,offset=0)=>{
        close()
        const span=entry.span
        entry.context.commitDomMutation(()=>{
          const node=runtimeContext.ownerDocument.createTextNode(text)
          span.replaceWith(node)
          setCaret(node,Math.min(offset,node.data.length))
        })
      }

      const applyLabelDecision=(entry,decision)=>{
        if(decision.kind==='remove')removeMention(entry)
        else if(decision.kind==='replace-text')unwrapMention(entry,decision.text,decision.caret)
        else{
          // Publication can hand native focus to another field or control.
          // Preserve that owner while retaining this accepted label update.
          const version=focusVersion
          entry.context.updateData(()=>decision.data)
          startEditSession(entry,trigger+decision.data.name,decision.caret,version)
        }
      }
      const replaceLabelRange=(entry,text,start,end,value)=>{
        const decision=decideMentionLabelEdit({
          trigger,current:entry.context.getData(),display:text,
          range:{start,end},replacement:value,
        })
        applyLabelDecision(entry,decision)
      }

      /** A boundary immediately outside the label is equivalent to its
       * first/last text position, but only when the other endpoint actually
       * belongs to this same owned label.
       */
      const labelBoundaryOffset=(entry,node,at)=>{
        const span=entry.span,text=span.textContent??''
        if(span.contains(node))return offsetInSpan(entry,node,at)
        if(node===span.nextSibling&&at===0)return text.length
        if(node===span.previousSibling&&node.nodeType===3
          &&at===(node.textContent?.length??0))return 0
        if(node===span.parentNode){
          const index=Array.prototype.indexOf.call(node.childNodes,span)
          if(at===index)return 0
          if(at===index+1)return text.length
        }
        return null
      }
      const handleWidgetClipboard=event=>{
        if(event.defaultPrevented||event.cancelable===false||compositionSession)return
        const native=runtimeContext.ownerDocument.defaultView?.getSelection?.()
        if(!native?.anchorNode||!native.focusNode)return
        const anchorOwner=ownedAtNode(native.anchorNode)
        const focusOwner=ownedAtNode(native.focusNode)
        const entry=anchorOwner??focusOwner
        if(!entry||entry.dead||entry.readOnly||!entry.span.isConnected
          ||(anchorOwner&&focusOwner&&anchorOwner!==focusOwner)
          ||!ownsEvent(entry,event))return
        const anchor=labelBoundaryOffset(entry,native.anchorNode,native.anchorOffset)
        const focus=labelBoundaryOffset(entry,native.focusNode,native.focusOffset)
        if(anchor===null||focus===null)return
        const start=Math.min(anchor,focus),end=Math.max(anchor,focus)
        const text=entry.span.textContent??''
        if(event.type==='copy'&&start===end)return

        // A proved-owned operation is consumed even when ClipboardData rejects
        // the read/write or the requested format is missing.
        event.preventDefault()
        const clipboard=event.clipboardData
        if(!clipboard)return
        let originalData=null
        if(event.type==='paste'||event.type==='cut'){
          try{originalData=entry.context.getData()}catch{return}
        }
        const stillOwned=()=>{
          if(entry.dead||entry.readOnly||!entry.span.isConnected
            ||entry.span.textContent!==text||!ownsEvent(entry,event))return false
          const current=runtimeContext.ownerDocument.defaultView?.getSelection?.()
          if(!current?.anchorNode||!current.focusNode)return false
          const a=labelBoundaryOffset(entry,current.anchorNode,current.anchorOffset)
          const f=labelBoundaryOffset(entry,current.focusNode,current.focusOffset)
          if(a!==anchor||f!==focus)return false
          if(ownedAtNode(current.anchorNode)!==entry
            &&ownedAtNode(current.focusNode)!==entry)return false
          try{
            const latest=entry.context.getData()
            return latest.id===originalData.id&&latest.name===originalData.name
          }catch{return false}
        }
        if(event.type==='paste'){
          let value
          try {
            if(!Array.from(clipboard.types??[]).includes('text/plain'))return
            value=clipboard.getData('text/plain')
          }catch{return}
          if(typeof value!=='string'||!value||!stillOwned())return
          replaceLabelRange(entry,text,start,end,value)
          return
        }
        if(start===end)return
        const selected=text.slice(start,end)
        try{
          clipboard.setData('text/plain',selected)
          if(event.type==='cut'&&clipboard.getData('text/plain')!==selected)return
        }catch{return}
        if(event.type==='cut'&&stillOwned()){
          replaceLabelRange(entry,text,start,end,'')
        }
      }

      const handleWidgetBeforeInput=event=>{
        if(event.defaultPrevented||event.cancelable===false||event.isComposing||compositionSession)return
        const native=runtimeContext.ownerDocument.defaultView?.getSelection?.()
        const deleting=NATIVE_DELETION_INPUTS.has(event.inputType)
        const replacing=event.inputType==='insertReplacementText'&&typeof event.data==='string'
        const browserRange=deleting||replacing?event.getTargetRanges?.()[0]:null
        if(replacing&&browserRange){
          const target=ownedAtNode(browserRange.startContainer)
          const range=target?containedTextRange(target.span,browserRange):null
          if(!target||target.dead||target.readOnly||!range||!ownsEvent(target,event))return
          event.preventDefault()
          replaceLabelRange(target,target.span.textContent??'',range.start,range.end,event.data)
          return
        }
        const inside=ownedAtCaret()??(native&&!native.isCollapsed?ownedAtNode(native.focusNode):null)
        let entry=inside??ownedAtDeletionBoundary(event.inputType)
        if(!entry&&browserRange){
          const candidate=ownedAtNode(browserRange.startContainer)
          if(candidate&&containedTextRange(candidate.span,browserRange))entry=candidate
        }
        if(!entry||entry.readOnly||entry.dead||!ownsEvent(entry,event))return
        const offset=native&&!native.isCollapsed?0:inside?caretOffsetInSpan(entry)
          :event.inputType==='deleteContentBackward'?(entry.span.textContent?.length??0):0
        if(offset===null)return
        const span=entry.span
        const text=span.textContent??''
        const atStart=offset===0
        const atEnd=offset===text.length
        if(event.inputType==='insertText'&&typeof event.data==='string'
          &&native?.isCollapsed
          &&(atStart||atEnd&&(!activeSession?.editEntry||/\s/.test(event.data)))){
          close()
          return
        }

        if(native&&!native.isCollapsed){
          if(!native.rangeCount)return
          const range=native.getRangeAt(0)
          const start=labelBoundaryOffset(entry,range.startContainer,range.startOffset)
          const end=labelBoundaryOffset(entry,range.endContainer,range.endOffset)
          if(start===null||end===null)return
          const inserting=(event.inputType==='insertText'||event.inputType==='insertReplacementText'||event.inputType==='insertCompositionText')&&typeof event.data==='string'
          const deleting=NATIVE_DELETION_INPUTS.has(event.inputType)
          if(!inserting&&!deleting)return
          event.preventDefault()
          const value=inserting?event.data:''
          replaceLabelRange(entry,text,start,end,value)
          return
        }

        const deletionRange=containedTextRange(span,browserRange)
        if(deletionRange&&native?.isCollapsed&&inside===entry
          &&(event.inputType==='deleteContentBackward'||event.inputType==='deleteContentForward'))return
        if(deletionRange){
          event.preventDefault()
          replaceLabelRange(entry,text,deletionRange.start,deletionRange.end,'')
          return
        }
        // A range crossing this label's boundary belongs to the native
        // field reconciliation path. Do not clip its neighboring author text.
        if(browserRange)return

        if(event.inputType==='deleteContentBackward'){
          event.preventDefault()
          if(text===trigger&&offset>=trigger.length){
            replaceLabelRange(entry,text,0,trigger.length,'')
            return
          }
          if(atStart){
            const previous=span.previousSibling
            if(previous?.nodeType===3&&(previous.textContent?.length??0)>0){
              entry.context.commitDomMutation(()=>{
                const value=previous.textContent??''
                const interval=mentionCharacterDeletion(value,value.length,'backward')
                if(!interval)return
                previous.textContent=value.slice(0,interval.start)
                setCaret(previous,interval.start)
              })
            }
            return
          }
          const interval=mentionCharacterDeletion(text,offset,'backward')
          if(interval)replaceLabelRange(entry,text,interval.start,interval.end,'')
          return
        }

        if(event.inputType==='deleteContentForward'){
          event.preventDefault()
          if(atEnd){
            const next=span.nextSibling
            if(next?.nodeType===3&&(next.textContent?.length??0)>0){
              entry.context.commitDomMutation(()=>{
                const value=next.textContent??''
                const interval=mentionCharacterDeletion(value,0,'forward')
                if(!interval)return
                next.textContent=value.slice(interval.end)
                setCaret(span.firstChild??span,text.length)
              })
            }
            return
          }
          const interval=mentionCharacterDeletion(text,offset,'forward')
          if(interval)replaceLabelRange(entry,text,interval.start,interval.end,'')
          return
        }

        if(
          (event.inputType==='insertText'||event.inputType==='insertCompositionText')
          &&typeof event.data==='string'
        ){
          if(atStart||atEnd&&!activeSession?.editEntry){
            event.preventDefault()
            entry.context.commitDomMutation(()=>{
              const node=runtimeContext.ownerDocument.createTextNode(event.data)
              if(atStart)span.before(node)
              else span.after(node)
              setCaret(node,event.data.length)
            })
            return
          }
          event.preventDefault()
          replaceLabelRange(entry,text,offset,offset,event.data)
          return
        }

        if(event.inputType==='insertLineBreak'||event.inputType==='insertParagraph'){
          if(activeSession?.editEntry===entry&&items.length){
            event.preventDefault()
            commitSelected()
          }
        }
      }

      const handleEditKeydown=event=>{
        const entry=ownedAtCaret()
        if(!entry||activeSession?.editEntry!==entry||!ownsEvent(entry,event))return
        const result=handleSessionKeydown(event,activeSession)
        if(result==='handled'){
          event.preventDefault()
          event.stopPropagation()
        }
      }

      // Each query owns a fresh, detached surface. Reusing the connected
      // previous popup violates the host's lifetime contract and steals it.
      let scheduleEpoch=0
      const schedule=session=>{
        const epoch=++scheduleEpoch
        popupHandle?.close()
        if(destroyed||scheduleEpoch!==epoch)return
        abortSearch()
        retireRows()
        activeSession=session
        query=session.query
        items=[]
        selected=0
        cursor=null
        {
          popup=runtimeContext.ownerDocument.createElement('div')
          popup.id=listboxId
          popup.className=['oe-mention-dropdown','oe-mention-dropdown--active',snapshot.dropdownClass??''].filter(Boolean).join(' ')
          popup.setAttribute('role','listbox')
          const scrollPopup=popup
          popup.addEventListener('scroll',()=>{
            if(!cursor||loadingMore||popup!==scrollPopup)return
            if(scrollPopup.scrollTop+scrollPopup.clientHeight>=scrollPopup.scrollHeight-24)void load(cursor,true)
          },{signal:runtimeContext.signal})
        }
        popup.replaceChildren()
        if(!showLoading())return
        const presentation={session,popup}
        popupPresentation=presentation
        const measureAnchor=()=>session.editEntry?.span.getBoundingClientRect()
          ??caretRect(session.anchor,session.range.end)
        const handle=runtimeContext.showPopup(session.anchor,popup,()=>{
          clearAria(session)
          if(popupPresentation===presentation){
            popupPresentation=null
            popupHandle=null
            retireRows()
            session.editEntry?.span.classList.remove('oe-ip--mention--editing')
            activeSession=null
            popup=null
            abortSearch()
          }
        },measureAnchor)
        if(popupPresentation!==presentation){handle.close();return}
        popupHandle=handle
        syncAria()
        timer=view.setTimeout(()=>{
          timer=null
          void load(null,false)
        },query?delay:0)
      }

      const handleSessionKeydown=(event,session)=>{
        if(destroyed||session!==activeSession||compositionSession
          ||event.defaultPrevented||event.isComposing||event.keyCode===229)return 'pass'
        if(!items.length&&(event.key==='ArrowUp'||event.key==='ArrowDown'))return 'pass'
        if(event.key==='ArrowDown'){
          if(items.length){
            if(selected===items.length-1&&cursor&&!loadingMore){
              void load(cursor,true)
            }else{
              selected=Math.min(selected+1,items.length-1)
              render()
            }
          }
          return 'handled'
        }
        if(event.key==='ArrowUp'){
          if(items.length)selected=Math.max(selected-1,0)
          render()
          return 'handled'
        }
        if((event.key==='Enter'||(event.key==='Tab'&&!event.shiftKey))&&items.length){
          commitSelected()
          return 'handled'
        }
        if(event.key==='Escape'){
          session.cancel()
          close(session)
          return 'handled'
        }
        return 'pass'
      }

      runtimeContext.ownerDocument.addEventListener('focusin',onFocusIn,{
        capture:true,signal:runtimeContext.signal,
      })
      runtimeContext.ownerDocument.addEventListener('compositionstart',event=>{
        const entry=ownedAtCaret()
        if(!entry||entry.dead||entry.readOnly||!ownsEvent(entry,event))return
        const selection=runtimeContext.ownerDocument.defaultView?.getSelection?.()
        const anchor=caretOffsetInSpan(entry),focus=selection?offsetInSpan(entry,selection.focusNode,selection.focusOffset):null
        if(anchor===null||focus===null)return
        const version=focusVersion
        close()
        let task
        try{
          task=entry.context.beginTask()
        }catch(error){
          // A retiring instance can still be connected while its tasks abort.
          if(error?.name==='AbortError')return
          throw error
        }
        compositionSession={entry,task,anchor,focus,focusVersion:version}
      },{capture:true,signal:runtimeContext.signal})
      const finishComposition=(session,confirmed)=>{
        const {entry,task,anchor,focus,focusVersion:version}=session
        if(entry.dead||entry.readOnly||!entry.span.isConnected||task.signal.aborted){
          task.cancel()
          return
        }
        if(!confirmed){
          task.cancel()
          entry.project(entry.context.getData())
          const node=entry.span.firstChild,selection=runtimeContext.ownerDocument.defaultView?.getSelection?.()
          if(focusVersion===version&&node?.nodeType===3)selection?.setBaseAndExtent(node,Math.min(anchor,node.data.length),node,Math.min(focus,node.data.length))
          return
        }
        const text=entry.span.textContent??'',offset=caretOffsetInSpan(entry)??text.length
        if(text.startsWith(trigger)){
          if(task.commit(current=>({...current,name:text.slice(trigger.length)})))startEditSession(entry,text,offset,version)
        }else{
          task.cancel()
          if(text)unwrapMention(entry,text,offset)
          else removeMention(entry)
        }
      }
      runtimeContext.ownerDocument.addEventListener('compositionend',event=>{
        const session=compositionSession
        if(session&&!ownsEvent(session.entry,event))return
        compositionSession=null
        // Changing contenteditable can end IME during a host projection or
        // read-only transition. Commit only after that phase has completed.
        if(session)queueMicrotask(()=>finishComposition(session,!!event.data))
      },{capture:true,signal:runtimeContext.signal})

      runtimeContext.ownerDocument.addEventListener('selectionchange',()=>{
        const entry=activeSession?.editEntry
        if(entry&&ownedAtCaret()!==entry)close()
      },{signal:runtimeContext.signal})

      runtimeContext.ownerDocument.addEventListener('beforeinput',handleWidgetBeforeInput,{
        capture:true,
        signal:runtimeContext.signal,
      })
      for(const type of ['copy','cut','paste']){
        runtimeContext.ownerDocument.addEventListener(type,handleWidgetClipboard,{
          capture:true,
          signal:runtimeContext.signal,
        })
      }
      runtimeContext.ownerDocument.addEventListener('keydown',handleEditKeydown,{
        capture:true,
        signal:runtimeContext.signal,
      })

      return {
        create(id,initial,context){
          if(destroyed)throw new Error('Mention inline runtime is destroyed')
          const span=runtimeContext.ownerDocument.createElement('span')
          span.className='oe-ip oe-ip--mention'
          let data={...initial}
          let readOnly=context.isReadOnly()
          let dead=false
          const entry={span,context,readOnly,dead,project:null}
          widgetEntries.set(span,entry)

          const project=next=>{
            data={...next}
            span.dataset.value=data.id
            const label=trigger+data.name
            if(span.textContent!==label)span.textContent=label
            span.contentEditable=readOnly?'false':'true'
            if(readOnly)span.contentEditable='false'
            else span.removeAttribute('contenteditable')
            span.tabIndex=readOnly?-1:0
            if(readOnly)span.classList.remove('oe-ip--mention--editing')
            entry.readOnly=readOnly
          }
          entry.project=project
          project(data)

          return {
            element:span,
            update(next){if(!dead)project(next)},
            afterNativeEdit(notice){
              if(dead||readOnly||!span.isConnected)return
              if(notice.caret===null){
                if(activeSession?.editEntry===entry)close()
                return
              }
              if(notice.labelChanged||activeSession?.editEntry===entry){
                startEditSession(entry,notice.text,notice.caret)
              }
            },
            setReadOnly(value){
              readOnly=value
              entry.readOnly=readOnly
              // A mode change may interrupt IME without compositionend.
              if(value&&compositionSession?.entry===entry){
                const task=compositionSession.task
                compositionSession=null
                task.cancel()
              }
              project(data)
            },
            focus(){if(!dead&&!readOnly)span.focus()},
            destroy(){
              dead=true
              entry.dead=true
              widgetEntries.delete(span)
              if(compositionSession?.entry===entry){
                compositionSession.task.cancel()
                compositionSession=null
              }
              if(activeSession?.editEntry===entry)close()
            },
          }
        },
        onTriggerQuery(session){
          if(!destroyed)schedule(session)
        },
        onTriggerKeydown(event,session){
          return handleSessionKeydown(event,session)
        },
        onTriggerCancel(){
          close()
        },
        destroy(){
          destroyed=true
          try{runtimeContext.ownerDocument.removeEventListener('focusin',onFocusIn,{capture:true})}catch{}
          compositionSession?.task.cancel()
          compositionSession=null
          close()
        },
      }
    },
  })
}
