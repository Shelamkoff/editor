// @ts-check
/** @import { LinkPreviewData } from '../../shared/blockDataTypes.js' */
/** @import { BlockPluginDefinition, BlockCapabilities, DataTask } from '../../plugin-kit/types' */

import { setSafeUrlAttribute } from '../../plugin-kit/index.js'
import { linkPreviewDataSchema } from '../../shared/blockSchemas/linkPreview.js'
import { LINK_PREVIEW_TEMPLATES } from '../../shared/blockOptions.js'
import { sanitizeUrl } from '../../shared/sanitize/sanitizeUrl.js'
import { setTrustedHtml } from '../../shared/sanitize/sanitizeHtml.js'
import { TEMPLATE_ICONS } from './templateIcons.js'
import { MEDIA_ICON_SETTINGS, MEDIA_ICON_TRASH } from '../shared/mediaActionIcons.js'
import { createPluginLayer } from '../shared/layer.js'
import { createPluginPanelPositioner } from '../shared/positionPluginPanel.js'
import { retainControlFocus } from '../shared/retainControlFocus.js'

const editorStyles=new URL('./link-preview.css',import.meta.url).href
const ICON='<svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M9 15l6-6"/><path d="M11 6l.463-.536a5 5 0 0 1 7.071 7.072L18 13"/><path d="M13 18l-.397.534a5.068 5.068 0 0 1-7.127 0 4.972 4.972 0 0 1 0-7.071L6 11"/></svg>'

const META_FIELDS=Object.freeze(/** @type {const} */ (['title','description','image','favicon','domain']))

const TEMPLATE_LABELS=Object.freeze({
  horizontal:'Horizontal',
  compact:'Compact',
  'large-top':'Large top',
  minimal:'Minimal',
  twitter:'Twitter',
  notion:'Notion',
  split:'Split',
})

/**
 * Create an immutable Link Preview block definition with optional asynchronous metadata resolution.
 * @param {{fetchMeta?:(url:string,context:{signal:AbortSignal})=>Promise<{title?:string,description?:string,image?:string,favicon?:string,domain?:string}>,injectStyles?:boolean,css?:string}} [config]
 * @returns {BlockPluginDefinition<LinkPreviewData>}
 */
export function createLinkPreviewPlugin(config={}){
  if(!config||typeof config!=='object'||Array.isArray(config))throw new TypeError('Link Preview configuration must be an object')
  const snapshot=Object.freeze({...config})
  const styles=[]
  if(snapshot.injectStyles!==false)styles.push(editorStyles)
  if(snapshot.css)styles.push(snapshot.css)

  const capabilities=Object.freeze(/** @satisfies {BlockCapabilities<LinkPreviewData>} */ ({
    empty:Object.freeze(/** @satisfies {BlockCapabilities<LinkPreviewData>['empty']} */ ({isEmpty:data=>!data.url})),
    conversion:Object.freeze(/** @satisfies {BlockCapabilities<LinkPreviewData>['conversion']} */ ({
      selectionMode:'single',
      export:data=>({kind:'plain-text',data:{text:data.title||data.url}}),
      canImport:payload=>(payload?.kind==='plain-text'||payload?.kind==='rich-text')&&typeof payload.data?.text==='string',
      import(payload){
        if((payload?.kind!=='plain-text'&&payload?.kind!=='rich-text')||typeof payload.data?.text!=='string'){
          throw new TypeError('Link Preview can only import textual payloads')
        }
        const value=linkPreviewDataSchema.createDefault()
        const url=sanitizeUrl(payload.data.text,{policy:'external',allowRelative:false,fallback:''})
        return {...value,url,domain:host(url)}
      },
    })),
    settings:Object.freeze(/** @satisfies {import('../../plugin-kit/types').SettingsActionCapability<LinkPreviewData> & {presentation: 'plugin'}} */ ({
      presentation:/** @type {'plugin'} */('plugin'),
      kind:/** @type {'actions'} */('actions'),
      actions(data){
        return LINK_PREVIEW_TEMPLATES.map(template=>Object.freeze({
          id:template,
          label:Object.freeze({key:'template.'+template,fallback:TEMPLATE_LABELS[template]??template}),
          active:data.template===template,
        }))
      },
      apply(data,actionId){
        const template=LINK_PREVIEW_TEMPLATES.find(option=>option===actionId)
        if(!template)throw new RangeError('Unknown link-preview template: '+actionId)
        return {...data,template}
      },
    })),
    paste:Object.freeze(/** @satisfies {BlockCapabilities<LinkPreviewData>['paste']} */ ({
      accepts(input){return input.kind==='text'&&/^https?:\/\/\S+$/i.test(input.text)},
      resolve(input){
        if(input.kind!=='text')return null
        const url=sanitizeUrl(input.text,{policy:'external',allowRelative:false,fallback:''})
        if(!url)return null
        return {kind:/** @type {'block'} */('block'),data:{...linkPreviewDataSchema.createDefault(),url,domain:host(url)}}
      },
    })),
  }))

  return Object.freeze(/** @satisfies {BlockPluginDefinition<LinkPreviewData>} */ ({
    type:'linkPreview',
    label:Object.freeze({key:'title',fallback:'Link Preview'}),
    icon:ICON,
    styles:Object.freeze(styles),
    schema:linkPreviewDataSchema,
    capabilities,
    setup(runtimeContext){
      let destroyed=false
      return {
        create(initial,context){
          if(destroyed)throw new Error('Link Preview runtime is destroyed')
          const document=context.ownerDocument
          const wrapper=document.createElement('div')
          wrapper.className='oe-lp'
          wrapper.contentEditable='false'
          wrapper.tabIndex=-1

          const input=document.createElement('input')
          input.type='text'
          input.className='oe-lp__url-input'
          input.setAttribute('data-oe-document-input','value')
          input.placeholder=runtimeContext.t('placeholder','Paste a link...')

          const urlBar=document.createElement('div')
          urlBar.className='oe-lp__url-bar'
          const urlIcon=document.createElement('span')
          urlIcon.className='oe-lp__url-icon'
          const urlFavicon=document.createElement('img')
          urlFavicon.alt=''
          urlIcon.appendChild(urlFavicon)
          urlBar.append(urlIcon,input)
          const card=document.createElement('a')
          card.className='oe-lp__card'
          card.target='_blank'
          card.rel='noopener noreferrer'

          const image=document.createElement('img')
          image.alt=''
          const imageWrap=document.createElement('div')
          imageWrap.className='oe-lp__image'
          imageWrap.appendChild(image)
          const body=document.createElement('div')
          body.className='oe-lp__content'
          const title=document.createElement('div')
          title.className='oe-lp__title'
          const description=document.createElement('div')
          description.className='oe-lp__desc'
          const domain=document.createElement('div')
          domain.className='oe-lp__domain'
          const favicon=document.createElement('img')
          favicon.className='oe-lp__favicon'
          favicon.alt=''
          domain.appendChild(favicon)
          const domainText=document.createElement('span')
          domain.appendChild(domainText)
          const largeFavicon=document.createElement('img')
          largeFavicon.className='oe-lp__favicon-large'
          largeFavicon.alt=''
          body.append(title,description,domain)
          card.append(largeFavicon,body,imageWrap)
          const actions=document.createElement('div')
          actions.className='oe-lp__actions oe-plugin-controls'
          const dropdown=document.createElement('div')
          dropdown.className='oe-lp__dropdown'
          const dropdownLayer=createPluginLayer(wrapper,context.signal)
          const settings=document.createElement('button')
          settings.type='button'
          settings.className='oe-lp__action-btn oe-plugin-action'
          setTrustedHtml(settings,MEDIA_ICON_SETTINGS)
          settings.append(document.createTextNode(runtimeContext.t('settings','Settings')))
          settings.setAttribute('aria-expanded','false')
          const panel=document.createElement('div')
          panel.className='oe-lp__dropdown-panel'
          panel.setAttribute('role','group')
          panel.setAttribute('aria-label',runtimeContext.t('template','Template'))
          const positioner=createPluginPanelPositioner(panel,dropdown,{signal:context.signal})
          const templateGrid=document.createElement('div')
          templateGrid.className='oe-lp__tpl-grid'
          const templateButtons=new Map()
          for(const template of LINK_PREVIEW_TEMPLATES){
            const button=document.createElement('button')
            button.type='button'
            button.className='oe-lp__tpl-btn oe-plugin-action'
            const templateKey='template.'+template
            button.title=runtimeContext.t(templateKey,TEMPLATE_LABELS[template])
            button.setAttribute('aria-label',button.title)
            setTrustedHtml(button,TEMPLATE_ICONS[template])
            button.dataset.template=template
            button.addEventListener('mousedown',event=>event.preventDefault(),{signal:context.signal})
            button.addEventListener('click',()=>{
              if(readOnly||dead)return
              withInputFocus(()=>context.updateData(current=>({...current,template})))
            },{signal:context.signal})
            templateButtons.set(template,button)
            templateGrid.appendChild(button)
          }
          panel.appendChild(templateGrid)
          dropdown.append(settings,panel)
          const remove=document.createElement('button')
          remove.type='button'
          remove.className='oe-lp__action-btn oe-plugin-action oe-lp__action-btn--danger oe-plugin-action--danger'
          remove.classList.add('oe-action-btn--icon')
          remove.title=runtimeContext.t('delete','Delete')
          remove.setAttribute('aria-label',remove.title)
          setTrustedHtml(remove,MEDIA_ICON_TRASH)
          actions.append(dropdown,remove)
          wrapper.append(urlBar,card,actions)

          let data={...initial}
          // A value may change away and back while a metadata request is
          // pending. Track projected field revisions, not just equality.
          const metaRevisions=Object.create(null)
          for(const key of META_FIELDS)metaRevisions[key]=0
          let readOnly=context.isReadOnly()
          /** @param {Event} event */
          const onCardActivate=event=>{
            if(!readOnly)event.preventDefault()
          }
          card.addEventListener('click',onCardActivate,{signal:context.signal})
          card.addEventListener('auxclick',onCardActivate,{signal:context.signal})
          let dead=false
          /** @type {DataTask<LinkPreviewData> | null} */
          let currentTask=null
          let generation=0
          /** @type {number | null} */
          let inputTimer=null
          /** @type {string | null} */
          let submittedValue=null
          let composing=false
          // The instance scope retires before its DOM listeners are removed.
          const canSubmitUrl=()=>!destroyed&&!readOnly&&!dead&&!context.signal.aborted&&!context.isReadOnly()
          /** @param {() => void} operation */
          const withInputFocus=operation=>retainControlFocus(wrapper,operation,undefined,()=>{
            if(canSubmitUrl())input.focus()
          })
          const timerHost=document.defaultView??globalThis
          const clearInputTimer=()=>{
            if(inputTimer!==null)timerHost.clearTimeout(inputTimer)
            inputTimer=null
          }

          /** @param {Readonly<LinkPreviewData>} next @param {Readonly<LinkPreviewData>} [previous] */
          const project=(next,previous=data)=>{
            // A metadata request only owns the URL for which it started. When
            // the host replaces that URL or enters read-only mode, revoke the
            // request before any further callbacks can observe the projection.
            if(readOnly||next.url!==data.url){
              const retiredTask=currentTask
              const predecessor=data
              currentTask=null
              const current=++generation
              retiredTask?.cancel()
              if(dead||context.signal.aborted||data!==predecessor||generation!==current)return
            }
            // Native URL input can commit without reprojecting the source DOM.
            // Host edits of metadata or template must retain its live draft
            // and the original pending debounce deadline. A genuine remote
            // URL replacement or read-only transition invalidates both.
            const authoredUrl=sanitizeUrl(input.value,{policy:'external',allowRelative:false,fallback:''})
            // A blur may run before its queued submission. Keep the deadline
            // only for the address already accepted by the document.
            const focused=document.activeElement===input
            const retainDraft=!readOnly&&(
              (focused&&next.url===previous.url)||
              ((focused||inputTimer!==null)&&!!authoredUrl&&next.url===authoredUrl)
            )
            if(!retainDraft)clearInputTimer()
            for(const key of META_FIELDS){
              if(next[key]!==data[key])metaRevisions[key]++
            }
            data={...next}
            if(!retainDraft){input.value=data.url;submittedValue=input.value}
            input.readOnly=readOnly
            wrapper.dataset.template=data.template
            const filled=!!data.url
            wrapper.classList.toggle('oe-lp--filled',filled)
            card.hidden=!filled
            actions.hidden=readOnly||!filled
            if(!filled)setOpen(false)
            urlBar.hidden=false
            card.className='oe-lp__card oe-lp__card--'+data.template
            for(const [template,button] of templateButtons){
              button.classList.toggle('oe-lp__tpl-btn--active',template===data.template)
              button.setAttribute('aria-pressed',String(template===data.template))
            }
            if(filled)setSafeUrlAttribute(card,'href',data.url,'external')
            else card.removeAttribute('href')
            title.textContent=data.title||data.url
            image.alt=data.title
            description.textContent=data.description
            domainText.textContent=data.domain||host(data.url)
            for(const element of [favicon,largeFavicon,urlFavicon]){
              element.hidden=!data.favicon
              if(data.favicon)setSafeUrlAttribute(element,'src',data.favicon,'media')
              else element.removeAttribute('src')
            }
            largeFavicon.hidden=!data.favicon||data.template!=='notion'
            favicon.hidden=!data.favicon||data.template==='notion'
            if(data.image){
              imageWrap.hidden=data.template==='minimal'||data.template==='notion'
              setSafeUrlAttribute(image,'src',data.image,'media')
            }else{
              imageWrap.hidden=true
              image.removeAttribute('src')
            }
          }

          /** @param {string} url */
          const resolveMeta=async(url,{authorSubmission=false}={})=>{
            if(!snapshot.fetchMeta||!url||!canSubmitUrl())return
            // Abort listeners can synchronously submit a newer request. Retire
            // this slot before notifying them and keep their successor current.
            const retiredTask=currentTask
            currentTask=null
            const current=++generation
            retiredTask?.cancel()
            if(generation!==current||!canSubmitUrl())return
            const task=context.beginTask()
            currentTask=task
            const active=()=>!destroyed&&!dead&&!readOnly&&!context.signal.aborted
              &&!task.signal.aborted&&current===generation&&currentTask===task
            try{
              // The data authority can be revoked synchronously even after
              // beginTask(). Both snapshot acquisition and external metadata
              // providers belong to the same finally/cancellation boundary.
              // Preserve newer host edits when the URL stays unchanged.
              const atRequest=context.getData()
              if(!active()||atRequest.url!==url)return
              const requestRevisions={...metaRevisions}
              const result=await snapshot.fetchMeta(url,{signal:task.signal})
              if(!active())return
              const meta=result&&typeof result==='object'?result:{}
              const latest=context.getData()
              if(!active()||latest.url!==url)return
              // Provider getters are application code. Capture eligible fields
              // once, before entering the document transaction, and stop if
              // that code retires the request or changes its ownership.
              /** @type {Record<string,string>} */
              const captured=Object.create(null)
              for(const key of META_FIELDS){
                if(!active())return
                if(metaRevisions[key]!==requestRevisions[key]||latest[key]!==atRequest[key])continue
                const value=meta[key]
                if(!active())return
                if(typeof value==='string')captured[key]=value
              }
              task.commit(previous=>{
                if(!active()||previous.url!==url)return previous
                const next={...previous}
                for(const key of META_FIELDS){
                  if(metaRevisions[key]!==requestRevisions[key]||previous[key]!==atRequest[key])continue
                  if(Object.hasOwn(captured,key))next[key]=captured[key]
                  else if(key==='domain')next.domain=previous.domain||host(url)
                }
                return next
              },authorSubmission?{mergeWithPreviousField:'url'}:undefined)
            }catch(error){
              if(!task.signal.aborted)console.warn('[LinkPreview] Metadata resolution failed',error)
            }finally{
              task.cancel()
              if(currentTask===task)currentTask=null
            }
          }

          // Native input may already have saved a new URL without repainting
          // this card. A subsequent partial draft must keep that saved value.
          const refreshAcceptedUrl=()=>{
            const accepted=context.getData()
            if(data.url!==accepted.url)project(accepted,accepted)
          }

          const commitUrl=()=>{
            if(composing||!canSubmitUrl())return
            clearInputTimer()
            const url=sanitizeUrl(input.value,{policy:'external',allowRelative:false,fallback:''})
            // Match read(): a partial URL remains a draft. Only an empty field clears the card.
            if(!url&&input.value.trim())return refreshAcceptedUrl()
            context.updateData(current=>{
              if(url&&url===current.url)return {...current,domain:current.domain||host(url)}
              return {...linkPreviewDataSchema.createDefault(),template:current.template,url,domain:host(url)}
            })
            if(!canSubmitUrl())return
            // Native input can already own the canonical URL. Its deferred
            // submission is then a no-op and has no update() projection.
            if(data.url!==url)refreshAcceptedUrl()
            if(data.url!==url||!canSubmitUrl())return
            submittedValue=input.value
            if(url)void resolveMeta(url,{authorSubmission:true})
          }

          /** @param {boolean} open */
          const setOpen=open=>{
            dropdown.classList.toggle('oe-lp__dropdown--open',open)
            settings.setAttribute('aria-expanded',String(open))
            if(open){
              dropdownLayer.open()
              positioner.open()
              settings.focus({preventScroll:true})
            }else{
              dropdownLayer.close()
              positioner.close()
            }
          }
          settings.addEventListener('mousedown',event=>event.preventDefault(),{signal:context.signal})
          settings.addEventListener('click',()=>{if(!readOnly)setOpen(settings.getAttribute('aria-expanded')!=='true')},{signal:context.signal})
          document.addEventListener('click',event=>{
            const NodeCtor=document.defaultView?.Node
            if(!NodeCtor||!(event.target instanceof NodeCtor)||!dropdown.contains(event.target))setOpen(false)
          },{signal:context.signal})
          dropdown.addEventListener('keydown',event=>{
            if(event.key==='Escape'){
              event.preventDefault();event.stopPropagation();setOpen(false);settings.focus()
            }
          },{signal:context.signal})
          remove.addEventListener('mousedown',event=>event.preventDefault(),{signal:context.signal})
          remove.addEventListener('click',()=>{
            if(readOnly||dead)return
            withInputFocus(()=>{
              clearInputTimer()
              const retiredTask=currentTask
              currentTask=null
              ++generation
              try{
                setOpen(false)
                context.updateData(()=>linkPreviewDataSchema.createDefault())
              }finally{retiredTask?.cancel()}
            })
          },{signal:context.signal})

          input.addEventListener('compositionstart',()=>{
            composing=true
            clearInputTimer()
          },{signal:context.signal})
          input.addEventListener('compositionend',()=>{
            composing=false
            clearInputTimer()
            if(!readOnly&&!dead)inputTimer=timerHost.setTimeout(commitUrl,500)
          },{signal:context.signal})
          input.addEventListener('keydown',event=>{
            if(composing||event.isComposing||event.keyCode===229)return
            if(event.key==='Enter'){
              event.preventDefault()
              event.stopPropagation()
              commitUrl()
            }else if(!event.ctrlKey&&!event.metaKey){
              event.stopPropagation()
            }
          },{signal:context.signal})
          input.addEventListener('change',()=>{
            if(readOnly||dead||context.signal.aborted)return
            const value=input.value,current=generation
            if(value===submittedValue)return
            // Removing a focused control can deliver change during projection.
            // Wait for retirement, and keep an Enter/debounce submission live.
            queueMicrotask(()=>{
              if(dead||readOnly||context.signal.aborted||generation!==current
                ||input.isConnected===false||input.value!==value||submittedValue===value)return
              commitUrl()
            })
          },{signal:context.signal})
          input.addEventListener('input',event=>{
            clearInputTimer()
            if(readOnly||dead||composing||('isComposing' in event&&event.isComposing))return
            submittedValue=null
            inputTimer=timerHost.setTimeout(commitUrl,500)
          },{signal:context.signal})

          project(data)
          // Initial metadata enrichment belongs only to the URL seen at
          // creation. A user submit or host update before this microtask runs
          // must not restart a newer request or enrich obsolete data.
          const initialMetaUrl=data.url
          if(snapshot.fetchMeta&&!context.restoring&&initialMetaUrl&&!data.title&&!data.image&&!data.favicon){
            queueMicrotask(()=>{
              if(!canSubmitUrl()||currentTask
                ||data.url!==initialMetaUrl||data.title||data.image||data.favicon)return
              void resolveMeta(initialMetaUrl)
            })
          }

          return {
            element:wrapper,
            read:()=>{
              const url=sanitizeUrl(input.value,{policy:'external',allowRelative:false,fallback:''})
              if(!url&&input.value.trim())return {...context.getData()}
              return url===data.url?{...data}:{...linkPreviewDataSchema.createDefault(),template:data.template,url,domain:host(url)}
            },
            update(next,previous){if(!dead)project(next,previous)},
            editableFields:()=>Object.freeze([Object.freeze({key:'url',element:input,mode:/** @type {'plain-text'} */('plain-text')})]),
            setReadOnly(value){
              if(value){composing=false;setOpen(false)}
              readOnly=value
              // Native URL input may have committed without updating this
              // instance while the browser input selection was preserved.
              project(context.getData())
            },
            focus(){if(!dead&&!readOnly)input.focus()},
            destroy(){dead=true;composing=false;clearInputTimer();setOpen(false);currentTask?.cancel();currentTask=null},
          }
        },
        destroy(){destroyed=true},
      }
    },
  }))
}

/** @param {string} url */
function host(url){
  try{return url?new URL(url).hostname:''}catch{return ''}
}
