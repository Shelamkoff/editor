import { createSvgIcon } from '../../shared/editorIcons.js'
import { MEDIA_ICON_TRASH } from '../shared/mediaActionIcons.js'
import { isRichTextEmpty } from '../../shared/richTextEmpty.js'
// @ts-check
import { snapshotConfigMethods } from '../shared/configRecords.js'
import { synchronousResult } from '../../shared/synchronousResult.js'
import { pollDataSchema } from '../../shared/blockSchemas/poll.js'
import { retainControlFocus } from '../shared/retainControlFocus.js'
import { sanitizeHtml, setSanitizedHtml, setTrustedHtml } from '../../shared/sanitize/sanitizeHtml.js'
import { setSafeUrlAttribute } from '../../shared/sanitize/sanitizeUrl.js'
import { getRichTextPlainText } from '../../shared/richTextOperations.js'
import { createTextSelectionSlice } from '../shared/textSelectionSlice.js'
import { createTextClipboardSlice } from '../shared/textClipboardSlice.js'
import {
  applyLocalPollVote,
  normalizePollResults,
  shouldAcceptPollRevision,
} from '../../shared/pollData.js'

const ADD_ICON=createSvgIcon('<path d="M12 5v14M5 12h14"/>',14)
const TYPE_ICON=createSvgIcon('<circle cx="7" cy="7" r="2"/><circle cx="7" cy="17" r="2"/><path d="M12 7h8m-8 10h8"/>',14)
const SORT_ICON=createSvgIcon('<path d="M6 4v16m-3-3 3 3 3-3m3-12h8m-8 5h6m-6 5h4"/>',14)

const editorStyles=new URL('./poll.css',import.meta.url).href
const ICON='<svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M3 3v18h18"/><path d="M7 16v-4"/><path d="M12 16v-8"/><path d="M17 16V5"/></svg>'

/**
 * @typedef {import('../../shared/pollData').PollResults} PollResults
 * @typedef {Object} PollDataSource
 * @property {(context:{pollId:string,signal:AbortSignal})=>Promise<PollResults>} load Load the latest results for a poll.
 * @property {(context:{pollId:string,optionIds:string[],revision?:string,signal:AbortSignal})=>Promise<PollResults>} vote Submit a vote and return the resulting poll state.
 * @property {(context:{pollId:string,signal:AbortSignal,onUpdate(results:PollResults):void,onError(error:unknown):void})=>void|(()=>void)} [subscribe] Subscribe to live poll result updates; return an optional disposer.
 */

/**
 * Create an immutable Poll block definition with optional remote loading, voting, and live result subscription.
 * @param {{allowVoting?:boolean,dataSource?:PollDataSource,onError?:(error:unknown)=>void|Promise<void>,maxVoters?:number,compareRevisions?:(next:string,current:string)=>number,injectStyles?:boolean,css?:string}} [config]
 * @returns {import('../../plugin-kit/types').BlockPluginDefinition<any>}
 */
export function createPollPlugin(config={}){
  if(!config||typeof config!=='object'||Array.isArray(config))throw new TypeError('Poll configuration must be an object')
  const captured={...config}
  const snapshot=Object.freeze({...captured,dataSource:captured.dataSource
    ? snapshotConfigMethods(captured.dataSource,['load','vote','subscribe']) : captured.dataSource})
  const styles=[]
  if(snapshot.injectStyles!==false)styles.push(editorStyles)
  if(snapshot.css)styles.push(snapshot.css)
  const allowVoting=snapshot.allowVoting===true
  const maxVoters=Number.isFinite(snapshot.maxVoters)?Math.max(0,Math.floor(Number(snapshot.maxVoters))):50

  const capabilities=Object.freeze({
    selectionSlice:createTextSelectionSlice(pollDataSchema),
    clipboard:createTextClipboardSlice(pollDataSchema),
    empty:Object.freeze({
      isEmpty:(data,context)=>isRichTextEmpty(data.question,context)&&data.options.every(option=>isRichTextEmpty(option.text,context)),
    }),
    shortcuts:Object.freeze(/** @type {import('../../plugin-kit/types').ShortcutCapability<any>} */ ({
      handle(input,data,context){
        if(input.fieldKey==='question'&&input.key==='Enter'&&!input.shiftKey){
          return {kind:'focus',target:{fieldKey:'option:'+data.options[0].id,offset:'start'}}
        }
        if(input.fieldKey.startsWith('option:')&&input.key==='Enter'&&!input.shiftKey){
          const index=data.options.findIndex(option=>'option:'+option.id===input.fieldKey)
          if(index<0)return null
          const option={id:context.createId('option'),text:''}
          const options=[...data.options.slice(0,index+1),option,...data.options.slice(index+1)]
          return {kind:'update',data:{...data,options},focus:{fieldKey:'option:'+option.id,offset:'start'}}
        }
        if(input.fieldKey.startsWith('option:')&&input.key==='Backspace'&&data.options.length>2){
          const index=data.options.findIndex(option=>'option:'+option.id===input.fieldKey)
          if(index>=0&&isRichTextEmpty(data.options[index].text,context)){
            const previous=data.options[Math.max(0,index-1)]
            const next=index===0?data.options[1]:previous
            return {
              kind:'update',data:{...data,options:data.options.filter((_,itemIndex)=>itemIndex!==index)},
              focus:{fieldKey:'option:'+next.id,offset:context.fieldLength('option:'+next.id)},
            }
          }
        }
        if((input.fieldKey==='question'||input.fieldKey.startsWith('option:'))
          &&['Enter','Backspace','Delete','ArrowUp','ArrowDown'].includes(input.key))return {kind:'native'}
        return null
      },
    })),
    conversion:Object.freeze({
      selectionMode:'single',
      export:data=>({kind:'rich-text',data:{text:[data.question,...data.options.map(option=>option.text)].filter(Boolean).join('<br>')}}),
      canImport:payload=>payload?.kind==='rich-text'&&typeof payload.data?.text==='string',
      import(payload){
        if(payload?.kind!=='rich-text'||typeof payload.data?.text!=='string')throw new TypeError('Poll can only import rich-text payloads')
        const data=pollDataSchema.createDefault()
        return {...data,question:payload.data.text}
      },
    }),
    settings:Object.freeze({
      presentation:/** @type {'plugin'} */('plugin'),
      kind:/** @type {'actions'} */('actions'),
      actions(data){
        return [
          Object.freeze({id:'single',label:Object.freeze({key:'single',fallback:'Single choice'}),active:data.type==='single'}),
          Object.freeze({id:'multiple',label:Object.freeze({key:'multiple',fallback:'Multiple choice'}),active:data.type==='multiple'}),
          Object.freeze({id:'results-always',label:Object.freeze({key:'resultsAlways',fallback:'Always show results'}),active:data.resultsMode==='always'}),
          Object.freeze({id:'results-afterVote',label:Object.freeze({key:'resultsAfterVote',fallback:'Show after vote'}),active:data.resultsMode==='afterVote'}),
          Object.freeze({id:'results-hidden',label:Object.freeze({key:'resultsHidden',fallback:'Hide results'}),active:data.resultsMode==='hidden'}),
          Object.freeze({id:'sort',label:Object.freeze({key:'sort',fallback:'Sort'})}),
        ]
      },
      apply(data,actionId,context=undefined){
        if(actionId==='sort'){
          const ownerDocument=context?.ownerDocument??globalThis.document
          const options=data.options.map(option=>{
            const label=context?.getFieldText?.('option:'+option.id)??(ownerDocument
              ?getRichTextPlainText(option.text,undefined,ownerDocument,id=>'{{'+id+'}}')
              :option.text)
            return {option,label:label.trim()}
          })
          options.sort((a,b)=>a.label.localeCompare(b.label))
          return {...data,options:options.map(({option})=>option)}
        }
        if(actionId==='single'||actionId==='multiple'){
          const next={...data,type:actionId}
          const previous=data.initialResults?.currentUserVote??[]
          if(actionId==='single'&&previous.length>1&&!snapshot.dataSource){
            next.initialResults=applyLocalPollVote(data.initialResults,previous,previous.slice(0,1),data.options.map(option=>option.id))
          }
          return next
        }
        if(actionId.startsWith('results-')){
          const mode=actionId.slice(8)
          if(mode==='always'||mode==='afterVote'||mode==='hidden')return {...data,resultsMode:mode}
        }
        throw new RangeError('Unknown poll setting: '+actionId)
      },
    }),
  })

  return Object.freeze({
    type:'poll',
    label:Object.freeze({key:'title',fallback:'Poll'}),
    icon:ICON,
    styles:Object.freeze(styles),
    schema:pollDataSchema,
    capabilities,
    setup(runtimeContext){
      let destroyed=false
      return {
        create(initial,context){
          if(destroyed)throw new Error('Poll runtime is destroyed')
          const document=context.ownerDocument
          const wrapper=document.createElement('div')
          wrapper.className='oe-poll'
          wrapper.contentEditable='false'
          wrapper.tabIndex=-1
          const body=document.createElement('div')
          body.className='oe-poll__body'
          wrapper.appendChild(body)

          let data=cloneData(initial)
          let readOnly=context.isReadOnly()
          let dead=false
          const canAuthor=()=>!destroyed&&!readOnly&&!dead&&!context.signal.aborted&&!context.isReadOnly()
          let runtime=normalizePollResults(data.initialResults,data.options.map(option=>option.id),maxVoters,data.type)
          let selected=new Set(runtime.currentUserVote??[])
          let hasPendingSelection=false
          let hasVoted=(runtime.currentUserVote?.length??0)>0
          let loading=false
          let failed=false
          let submitting=false
          let controller=null
          let voteController=null
          let unsubscribe=null
          let connectionVersion=0
          let loadVersion=0
          // Authoring markers can survive a runtime-only projection, but the
          // submit/actions surface is regenerated on every projection.
          const ViewAbortController=document.defaultView?.AbortController??AbortController
          const optionPlaceholder=runtimeContext.t('optionPlaceholder','Option')
          const selectOptionLabel=runtimeContext.t('selectOption','Select option')
          let authorViewController=null
          let runtimeViewController=null
          /** @type {Map<string,{field:HTMLElement,choice:HTMLElement,placeholder:string,row:HTMLElement,list:HTMLElement,completedHtml:string|null}>} */
          const optionViews=new Map()
          /** @type {Map<string,{label:HTMLElement,row:HTMLElement,results:HTMLElement}>} */
          const resultViews=new Map()
          const ownsOption=view=>view&&!dead&&!context.signal.aborted
            &&view.field.parentNode===view.row&&view.row.parentNode===view.list&&view.list.parentNode===body&&body.parentNode===wrapper
          const ownsResult=view=>view&&!dead&&!context.signal.aborted
            &&view.label.parentNode===view.row&&view.row.parentNode===view.results&&view.results.parentNode===body&&body.parentNode===wrapper
          const completeResult=id=>{
            const source=optionViews.get(id),target=resultViews.get(id)
            if(!source||source.completedHtml===null||!ownsOption(source)||!ownsResult(target))return
            setSanitizedHtml(target.label,source.completedHtml)
          }
          context.signal.addEventListener('abort',()=>{
            authorViewController?.abort()
            runtimeViewController?.abort()
          },{once:true})

          const observeError=error=>{
            if(snapshot.onError){
              try{
                const observed=snapshot.onError(error)
                Promise.resolve(observed).catch(()=>{})
              }catch{}
            }else{
              console.warn('[Poll] Runtime operation failed',error)
            }
          }

          const report=(error,repaint=true)=>{
            if(!dead){
              failed=true
              if(repaint){
                try{projectRuntime()}
                catch(presentationError){
                  error=new AggregateError([error,presentationError],'Poll failure presentation failed',{cause:error})
                }
              }
            }
            observeError(error)
          }

          const acceptResults=(next,fromVote=false)=>{
            const previous=runtime
            const version=connectionVersion
            const connection=controller
            const active=()=>runtime===previous&&!destroyed&&!dead&&!context.signal.aborted
              &&version===connectionVersion&&controller===connection&&!connection?.signal.aborted
            let normalized,accepted
            try{
              normalized=normalizePollResults(next,data.options.map(option=>option.id),maxVoters,data.type)
              if(!active())return false
              accepted=shouldAcceptPollRevision(normalized.revision,previous.revision,snapshot.compareRevisions)
            }catch(error){
              // Capturing provider values and comparing revisions can deliver a
              // newer snapshot or retire the connection. Its predecessor no
              // longer owns either the result or a failure notification.
              if(!active())return false
              throw error
            }
            if(!active())return false
            if(fromVote){hasVoted=true;hasPendingSelection=false}
            if(!accepted)return false
            failed=false
            runtime=normalized
            if((!hasPendingSelection||submitting)&&normalized.currentUserVote){
              selected=new Set(normalized.currentUserVote)
              hasPendingSelection=false
            }
            hasVoted ||= (normalized.currentUserVote?.length??0)>0
            return true
          }

          const resultVisible=()=>data.resultsMode==='always'||(data.resultsMode==='afterVote'&&hasVoted)

          const project=(preserveFields=false)=>{
            wrapper.querySelector(':scope > .oe-poll__actions')?.remove()
            const question=wrapper.querySelector('.oe-poll__question')
            const list=wrapper.querySelector('.oe-poll__options')
            const rows=list?[...list.querySelectorAll('.oe-poll__option')]:[]
            const keepFields=preserveFields&&question&&list&&rows.length===data.options.length
              &&rows.every((row,index)=>row.getAttribute('data-option-id')===data.options[index].id)
            runtimeViewController?.abort()
            runtimeViewController=new ViewAbortController()
            const runtimeSignal=runtimeViewController.signal
            resultViews.clear()
            if(keepFields){
              for(const child of [...body.children])if(child!==question&&child!==list)child.remove()
              if(allowVoting)for(const row of rows){
                const choice=/** @type {HTMLButtonElement} */(row.querySelector('.oe-poll__option-marker'))
                const active=selected.has(choice.dataset.optionId)
                choice.setAttribute('aria-pressed',String(active))
                choice.classList.toggle('oe-poll__option-marker--selected',active)
                choice.disabled=readOnly||loading||submitting
              }
            }else{
              optionViews.clear()
              authorViewController?.abort()
              authorViewController=new ViewAbortController()
              const authorSignal=authorViewController.signal
              body.replaceChildren()

              const question=document.createElement('div')
              question.className='oe-poll__question'
              question.contentEditable=readOnly?'false':'true'
              question.dataset.placeholder=runtimeContext.t('questionPlaceholder','Ask a question...')
              setSanitizedHtml(question,data.question)
              question.setAttribute('data-oe-document-input','text')
              body.appendChild(question)

              const list=document.createElement('div')
              list.className='oe-poll__options'

              data.options.forEach((option,index)=>{
                const placeholder=optionPlaceholder+' '+(index+1)
                const row=document.createElement('div')
                row.className='oe-poll__option'
                row.dataset.optionId=option.id

                const choice=document.createElement(allowVoting?'button':'span')
                choice.className='oe-poll__option-marker oe-poll__option-marker--'+data.type
                if(allowVoting){
                  const button=/** @type {HTMLButtonElement} */ (choice)
                  button.type='button'
                  button.classList.add('oe-poll__choice')
                  button.dataset.optionId=option.id
                  button.setAttribute('aria-pressed',String(selected.has(option.id)))
                  button.setAttribute('aria-label',selectOptionLabel+': '+placeholder)
                  button.classList.toggle('oe-poll__option-marker--selected',selected.has(option.id))
                  button.disabled=readOnly||loading||submitting
                  button.addEventListener('click',()=>toggleSelection(option.id),{signal:authorSignal})
                }else choice.setAttribute('aria-hidden','true')

                const text=document.createElement('div')
                text.className='oe-poll__option-text'
                text.contentEditable=readOnly?'false':'true'
                setSanitizedHtml(text,option.text)
                text.dataset.optionId=option.id
                text.dataset.placeholder=placeholder
                text.setAttribute('data-oe-document-input','text')
                row.append(choice,text)

                if(!readOnly){
                  const remove=document.createElement('button')
                  remove.type='button'
                  remove.className='oe-poll__remove oe-poll__option-remove oe-plugin-action oe-plugin-action--danger oe-action-btn--icon'
                  setTrustedHtml(remove,MEDIA_ICON_TRASH)
                  remove.querySelector('svg')?.setAttribute('aria-hidden','true')
                  remove.setAttribute('aria-label',runtimeContext.t('removeOption','Remove option'))
                  remove.disabled=data.options.length<=2
                  remove.addEventListener('click',()=>{
                    if(data.options.length<=2)return
                    retainControlFocus(wrapper,()=>context.updateData(current=>({...current,options:current.options.filter(item=>item.id!==option.id)})))
                  },{signal:authorSignal})
                  row.appendChild(remove)
                }


                list.appendChild(row)
                optionViews.set(option.id,{field:text,choice,placeholder,row,list,completedHtml:null})
              })
              body.appendChild(list)

            }
            const byId=new Map(runtime.options.map(option=>[option.id,option.votes]))
            const total=Math.max(0,runtime.total||0)
            if(resultVisible()&&!loading){
              const results=document.createElement('div')
              results.className='oe-poll__results'
              for(const option of data.options){
                const row=document.createElement('div')
                row.className='oe-poll__result-row'
                const label=document.createElement('span')
                label.className='oe-poll__result-label'
                setSanitizedHtml(label,option.text||'—')
                const bar=document.createElement('div')
                bar.className='oe-poll__result-bar'
                const fill=document.createElement('div')
                fill.className='oe-poll__result-fill'
                const votes=byId.get(option.id)??0
                const percent=total>0?Math.round(votes/total*100):0
                fill.style.width=percent+'%'
                bar.appendChild(fill)
                const pct=document.createElement('span')
                pct.className='oe-poll__pct oe-poll__result-pct'
                pct.textContent=percent+'%'
                row.append(label,bar,pct)
                results.appendChild(row)
                resultViews.set(option.id,{label,row,results})
              }
              body.appendChild(results)
              // Runtime-only result updates preserve already-completed author
              // fields and therefore do not request another core projection.
              if(keepFields)for(const option of data.options)completeResult(option.id)

              if(runtime.voters?.length){
                const section=document.createElement('div')
                section.className='oe-poll__voters'
                const heading=document.createElement('div')
                heading.className='oe-poll__voters-title'
                heading.textContent=runtimeContext.t('voters','Voters')+': '+(runtime.votersTotal??runtime.voters.length)
                section.appendChild(heading)
                const list=document.createElement('ul')
                for(const voter of runtime.voters){
                  const item=document.createElement('li')
                  if(voter.avatar){
                    const avatar=document.createElement('img')
                    setSafeUrlAttribute(avatar,'src',voter.avatar,'media')
                    avatar.alt=''
                    avatar.width=24
                    avatar.height=24
                    item.appendChild(avatar)
                  }
                  const name=document.createElement('span')
                  name.textContent=voter.name||runtimeContext.t('anonymousVoter','Anonymous voter')
                  item.appendChild(name)
                  list.appendChild(item)
                }
                section.appendChild(list)
                body.appendChild(section)
              }
            }

            if(allowVoting){
              const submit=document.createElement('button')
              submit.type='button'
              submit.className='oe-poll__submit'
              submit.disabled=readOnly||loading||submitting||selected.size===0
              submit.textContent=submitting?runtimeContext.t('submitting','Submitting…'):runtimeContext.t('vote','Vote')
              submit.addEventListener('click',()=>void submitVote(),{signal:runtimeSignal})
              body.appendChild(submit)
            }

            if(!readOnly){
              const actions=document.createElement('div')
              actions.className='oe-poll__actions oe-plugin-controls'
              const add=document.createElement('button')
              add.type='button'
              add.className='oe-poll__add oe-poll__option-add oe-plugin-action'
              setTrustedHtml(add,ADD_ICON)
              add.querySelector('svg')?.setAttribute('aria-hidden','true')
              add.append(' ',runtimeContext.t('addOption','Add option'))
              add.addEventListener('click',()=>{
                if(!canAuthor())return
                const id=context.createId('option')
                retainControlFocus(wrapper,()=>context.updateData(current=>({...current,options:[...current.options,{id,text:''}]})))
              },{signal:runtimeSignal})
              actions.appendChild(add)

              const actionButton=(id,label,icon,operation)=>{
                const button=document.createElement('button')
                button.type='button'
                button.className='oe-poll__action-btn oe-plugin-action'
                if(id==='reset')button.classList.add('oe-plugin-action--danger','oe-action-btn--icon')
                button.dataset.pollAction=id
                setTrustedHtml(button,icon)
                button.querySelector('svg')?.setAttribute('aria-hidden','true')
                if(id==='reset')button.setAttribute('aria-label',label)
                else button.append(' ',label)
                button.addEventListener('mousedown',event=>event.preventDefault(),{signal:runtimeSignal})
                button.addEventListener('click',()=>{
                  if(!canAuthor())return
                  wrapper.focus({preventScroll:true})
                  retainControlFocus(wrapper,()=>context.updateData(operation))
                },{signal:runtimeSignal})
                actions.appendChild(button)
              }
              actionButton('type',runtimeContext.t(data.type==='single'?'single':'multiple','Choice type'),TYPE_ICON,current=>capabilities.settings.apply(current,current.type==='single'?'multiple':'single'))
              const resultsKey=data.resultsMode==='always'?'resultsAlways':data.resultsMode==='afterVote'?'resultsAfterVote':'resultsHidden'
              actionButton('results',runtimeContext.t(resultsKey,'Results'),ICON,current=>{
                const modes=['always','afterVote','hidden']
                return capabilities.settings.apply(current,'results-'+modes[(modes.indexOf(current.resultsMode)+1)%modes.length])
              })
              actionButton('sort',runtimeContext.t('sort','Sort'),SORT_ICON,current=>capabilities.settings.apply(current,'sort',context))
              actionButton('reset',runtimeContext.t('delete','Delete'),MEDIA_ICON_TRASH,()=>pollDataSchema.createDefault())
              wrapper.appendChild(actions)
            }

            if(loading||submitting||failed){
              const status=document.createElement('div')
              const errorVisible=failed&&!loading&&!submitting
              status.className='oe-poll__status'+(errorVisible?' oe-poll__status--error':'')
              status.setAttribute('role',errorVisible?'alert':'status')
              status.textContent=loading?runtimeContext.t('loading','Loading...')
                :submitting?runtimeContext.t('submitting','Submitting...')
                  :runtimeContext.t('loadError','Could not load poll results')
              body.appendChild(status)
            }
          }

          const projectRuntime=()=>{
            // Native source projections may commit without calling update().
            // Admit the current canonical owner before touching its view.
            const next=cloneData(context.getData())
            retainControlFocus(wrapper,()=>{data=next;project(true)})
          }

          const refreshRuntime=()=>{
            try{projectRuntime();return true}
            catch(error){report(error,false);return false}
          }

          const disconnect=()=>{
            const connection=controller
            const vote=voteController
            const dispose=unsubscribe
            controller=null
            voteController=null
            unsubscribe=null
            connection?.abort()
            vote?.abort()
            if(typeof dispose!=='function')return
            try{synchronousResult(dispose())}catch(error){observeError(error)}
          }

          const connect=()=>{
            const version=++connectionVersion
            disconnect()
            if(dead||context.signal.aborted||version!==connectionVersion)return
            submitting=false
            loading=false
            failed=false
            if(!snapshot.dataSource||!data.pollId)return
            const Ctor=document.defaultView?.AbortController??AbortController
            const connectionController=new Ctor()
            controller=connectionController
            const pendingLoad=++loadVersion
            const abort=()=>connectionController.abort(context.signal.reason)
            context.signal.addEventListener('abort',abort,{once:true,signal:connectionController.signal})
            loading=true
            projectRuntime()
            if(dead||connectionController.signal.aborted||version!==connectionVersion)return
            if(snapshot.dataSource.subscribe){
              try{
                const stop=synchronousResult(snapshot.dataSource.subscribe({
                  pollId:data.pollId,
                  signal:connectionController.signal,
                  onUpdate(results){
                    if(dead||connectionController.signal.aborted||version!==connectionVersion)return
                    try{
                      if(!acceptResults(results))return
                      loadVersion++
                      loading=false
                      refreshRuntime()
                    }catch(error){report(error)}
                  },
                  onError:error=>{if(!dead&&!connectionController.signal.aborted&&version===connectionVersion)report(error)},
                }))
                if(typeof stop==='function'){
                  if(dead||connectionController.signal.aborted||version!==connectionVersion){
                    // A synchronous subscribe callback can retire this
                    // instance before the unsubscribe capability is returned.
                    try{synchronousResult(stop())}catch(error){report(error)}
                  }else unsubscribe=stop
                }
              }catch(error){
                if(!dead&&!connectionController.signal.aborted&&version===connectionVersion)report(error)
              }
            }
            let loadFailure
            void Promise.resolve().then(()=>{
              if(dead||connectionController.signal.aborted||version!==connectionVersion||pendingLoad!==loadVersion)return undefined
              return snapshot.dataSource.load({pollId:data.pollId,signal:connectionController.signal})
            }).then(results=>{
              if(results===undefined||dead||connectionController.signal.aborted||version!==connectionVersion||pendingLoad!==loadVersion)return
              acceptResults(results)
            }).catch(error=>{
              if(!dead&&!connectionController.signal.aborted&&version===connectionVersion&&pendingLoad===loadVersion)loadFailure={error}
            }).finally(()=>{
              if(dead||connectionController.signal.aborted||version!==connectionVersion||pendingLoad!==loadVersion)return
              loading=false
              if(loadFailure)report(loadFailure.error)
              else refreshRuntime()
            })
          }

          const toggleSelection=optionId=>{
            if(submitting||!canAuthor())return
            const next=new Set(selected)
            if(data.type==='single'){
              next.clear()
              next.add(optionId)
            }else if(next.has(optionId)){
              next.delete(optionId)
            }else{
              next.add(optionId)
            }
            selected=next
            const confirmed=runtime.currentUserVote??[]
            hasPendingSelection=next.size!==confirmed.length||confirmed.some(id=>!next.has(id))
            refreshRuntime()
          }

          const submitVote=async ()=>{
            if(submitting||selected.size===0||!canAuthor())return
            const previous=[...(runtime.currentUserVote??[])]
            const optionIds=[...selected]
            if(snapshot.dataSource&&!data.pollId){
              report(new Error('Poll dataSource requires a non-empty pollId'))
              return
            }
            if(!snapshot.dataSource){
              runtime=applyLocalPollVote(runtime,previous,optionIds,data.options.map(option=>option.id))
              selected=new Set(optionIds)
              hasPendingSelection=false
              hasVoted=true
              retainControlFocus(wrapper,()=>{
                context.updateData(current=>({...current,initialResults:runtime}))
                projectRuntime()
              })
              return
            }
            const pollId=data.pollId
            const revision=runtime.revision
            const needsConnection=!controller||controller.signal.aborted
            const expectedVersion=connectionVersion+(needsConnection?1:0)
            if(needsConnection)connect()
            if(!canAuthor()||submitting||!controller||controller.signal.aborted
              ||connectionVersion!==expectedVersion||data.pollId!==pollId)return
            const connection=controller
            const Ctor=document.defaultView?.AbortController??AbortController
            const pendingVote=new Ctor()
            voteController=pendingVote
            const ownsVote=()=>!destroyed&&!dead&&!context.signal.aborted&&!pendingVote.signal.aborted
              &&voteController===pendingVote&&controller===connection&&!connection.signal.aborted
              &&connectionVersion===expectedVersion&&data.pollId===pollId
            const abort=()=>pendingVote.abort(context.signal.reason)
            context.signal.addEventListener('abort',abort,{once:true,signal:pendingVote.signal})
            submitting=true
            failed=false
            // The canonical read and repaint can retire this ballot before
            // the provider is invoked. Never send its selection to a new poll.
            if(!refreshRuntime()||!canAuthor()||!ownsVote()){
              if(voteController===pendingVote){
                submitting=false
                voteController=null
              }
              pendingVote.abort()
              return
            }
            let voteFailure
            try{
              const results=await snapshot.dataSource.vote({
                pollId,
                optionIds,
                revision,
                signal:pendingVote.signal,
              })
              if(ownsVote())acceptResults(results,true)
            }catch(error){
              if(ownsVote())voteFailure={error}
            }finally{
              if(voteController===pendingVote){
                const current=ownsVote()
                voteController=null
                submitting=false
                if(current){
                  if(voteFailure)report(voteFailure.error)
                  else refreshRuntime()
                }
              }
              pendingVote.abort()
            }
          }

          project()
          connect()

          return {
            element:wrapper,
            read:()=>{
              const question=wrapper.querySelector('.oe-poll__question')
              const optionNodes=[...wrapper.querySelectorAll('.oe-poll__option-text')]
              return {
                ...cloneData(data),
                question:question?.innerHTML??data.question,
                options:data.options.map(option=>{
                  const node=optionNodes.find(el=>el.dataset.optionId===option.id)
                  return node?{...option,text:node.innerHTML}:option
                }),
              }
            },
            update(next){
              const identityChanged=next.pollId!==data.pollId
              const optionsChanged=next.options.length!==data.options.length
                ||next.options.some((option,index)=>option.id!==data.options[index].id)
              const reconnect=identityChanged||next.type!==data.type||optionsChanged
              const initialChanged=JSON.stringify(next.initialResults??null)!==JSON.stringify(data.initialResults??null)
              const resetResults=identityChanged||initialChanged
              data=cloneData(next)
              // Author edits retain acknowledged results. A changed poll identity
              // or explicit seed replacement starts an independent result state.
              runtime=normalizePollResults(
                resetResults?data.initialResults:runtime,
                data.options.map(option=>option.id),
                maxVoters,
                data.type,
              )
              // A click is pending until Vote, so author-only updates must
              // preserve that local choice. A new poll identity or explicit
              // initialResults replacement is authoritative and resets it.
              const allowedOptions=new Set(data.options.map(option=>option.id))
              const pending=[...selected].filter(id=>allowedOptions.has(id))
              selected=new Set(resetResults
                ? (runtime.currentUserVote??[])
                : data.type==='single'?pending.slice(0,1):pending)
              if(resetResults){
                hasPendingSelection=false
                hasVoted=(runtime.currentUserVote?.length??0)>0
              }else hasVoted=(runtime.currentUserVote?.length??0)>0||hasVoted
              if(reconnect)connect()
              project()
            },
            editableFields:()=>Object.freeze([
              Object.freeze({key:'question',element:/** @type {HTMLElement} */(wrapper.querySelector('.oe-poll__question')),mode:/** @type {'rich-text'} */('rich-text')}),
              ...data.options.flatMap(option=>{
                const view=optionViews.get(option.id)
                return view&&ownsOption(view)?[Object.freeze({key:'option:'+option.id,element:view.field,mode:/** @type {'rich-text'} */('rich-text')})]:[]
              }),
            ]),
            afterProjection(field){
              if(field.mode!=='rich-text'||!field.key.startsWith('option:'))return
              const id=field.key.slice('option:'.length),view=optionViews.get(id)
              if(!view||view.field!==field.element||!ownsOption(view))return
              const target=resultViews.get(id)
              const container=document.createElement('div')
              const append=(parent,destination)=>{
                for(const node of parent.childNodes){
                  if(node.nodeType===3){destination.appendChild(document.createTextNode(node.textContent??''));continue}
                  if(node.nodeType!==1)continue
                  const element=/** @type {Element} */(node)
                  // Auxiliary labels retain author marks, but never acquire a
                  // second widget occurrence or interpret its private payload.
                  if(element.hasAttribute('data-inline-plugin')){
                    destination.appendChild(document.createTextNode(element.textContent??''))
                    continue
                  }
                  if(element.matches('button,input,textarea,select,[contenteditable],[data-oe-caret-padding]'))continue
                  const copy=element.cloneNode(false)
                  append(element,copy)
                  destination.appendChild(copy)
                }
              }
              append(view.field,container)
              const html=sanitizeHtml(container.innerHTML||'—',document)
              if(optionViews.get(id)!==view||!ownsOption(view))return
              // Provider-only refreshes reuse this completed value; they do
              // not admit arbitrary author DOM between core completions.
              view.completedHtml=html
              if(allowVoting&&view.choice.parentNode===view.row){
                const label=container.textContent?.trim()||view.placeholder
                view.choice.setAttribute('aria-label',selectOptionLabel+': '+label)
              }
              if(resultViews.get(id)===target&&ownsResult(target))completeResult(id)
            },
            setReadOnly(value){
              readOnly=value
              data=cloneData(context.getData())
              project()
            },
            focus(){if(!dead&&!readOnly)(wrapper.querySelector('.oe-poll__question'))?.focus()},
            destroy(){
              if(dead)return
              dead=true
              optionViews.clear()
              resultViews.clear()
              authorViewController?.abort()
              runtimeViewController?.abort()
              connectionVersion++
              loadVersion++
              disconnect()
            },
          }
        },
        destroy(){destroyed=true},
      }
    },
  })
}

function cloneData(data){
  const copy={
    question:data.question,
    type:data.type,
    options:data.options.map(option=>({...option})),
    resultsMode:data.resultsMode,
  }
  if(data.pollId)copy.pollId=data.pollId
  if(data.initialResults)copy.initialResults=structuredCloneSafe(data.initialResults)
  return copy
}

function structuredCloneSafe(value){
  return JSON.parse(JSON.stringify(value))
}
