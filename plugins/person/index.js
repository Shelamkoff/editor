import { createSvgIcon } from '../../shared/editorIcons.js'
import { isRichTextEmpty } from '../../shared/richTextEmpty.js'
import { copyThemeProperties } from '../../shared/editorDom.js'
// @ts-check
import { mediaLabel } from '../../shared/mediaLabel.js'
import { snapshotConfigRecords } from '../shared/configRecords.js'
import { setSanitizedHtml } from '../../plugin-kit/index.js'
import { setTrustedHtml } from '../../shared/sanitize/sanitizeHtml.js'
import { personDataSchema } from '../../shared/blockSchemas/person.js'
import { acceptsTextPayload, richTextFromPayload } from '../shared/textConversion.js'
import { createTextSelectionSlice } from '../shared/textSelectionSlice.js'
import { createTextClipboardSlice } from '../shared/textClipboardSlice.js'
import { retainControlFocus } from '../shared/retainControlFocus.js'
import { sanitizeUrl, setSafeUrlAttribute } from '../../shared/sanitize/sanitizeUrl.js'
import { requiresTrustedHtml } from '../../shared/sanitize/trustedHtml.js'
import { CropperDialog, cropperStylesUrl } from '@shelamkoff/cropper'
import { isSupportedImageFile, triggerFileInput } from '../shared/fileInput.js'
import { resolveSocialIcon, SOCIAL_ICONS } from './socialResolver.js'

const editorStyles=new URL('./person.css',import.meta.url).href
const ADD_ICON = createSvgIcon('<path d="M12 5v14M5 12h14"/>', 14)
const CROP_CANCEL_ICON = createSvgIcon('<path d="m6 6 12 12M6 18 18 6"/>', 14)
const CROP_APPLY_ICON = createSvgIcon('<path d="m5 12 4 4L19 6"/>', 14)
const cropperThemeProperties = [
  '--oe-transition', '--oe-danger', '--oe-danger-light', '--oe-danger-alpha', '--oe-success', '--oe-success-alpha',
  '--oe-overlay-dark', '--oe-surface-elevated', '--oe-surface-2', '--oe-border',
  '--oe-text-1', '--oe-text-2', '--oe-accent', '--oe-accent-hover', '--oe-row-hover', '--oe-focus-ring',
  '--oe-control-height', '--oe-control-height-compact', '--oe-control-radius', '--oe-control-font-size', '--oe-control-line-height',
]
const ICON='<svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="9"/><circle cx="12" cy="10" r="3"/><path d="M6.2 18.8A6 6 0 0 1 10 16h4a6 6 0 0 1 3.8 2.8"/></svg>'
const CAMERA='<svg xmlns="http://www.w3.org/2000/svg" width="28" height="28" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6"><path d="M12 20H5a2 2 0 0 1-2-2V9a2 2 0 0 1 2-2h1a2 2 0 0 0 2-2a1 1 0 0 1 1-1h6a1 1 0 0 1 1 1a2 2 0 0 0 2 2h1a2 2 0 0 1 2 2v3"/><circle cx="12" cy="13" r="3"/></svg>'
const REMOVE='<svg xmlns="http://www.w3.org/2000/svg" width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M18 6L6 18M6 6l12 12"/></svg>'
const GRIP='<svg xmlns="http://www.w3.org/2000/svg" width="10" height="12" viewBox="0 0 10 12" fill="currentColor"><circle cx="3" cy="2" r="1"/><circle cx="7" cy="2" r="1"/><circle cx="3" cy="6" r="1"/><circle cx="7" cy="6" r="1"/><circle cx="3" cy="10" r="1"/><circle cx="7" cy="10" r="1"/></svg>'

function cloneData(data){
  return {
    persons:data.persons.map(person=>({
      ...person,
      links:person.links.map(link=>({...link})),
    })),
  }
}

function meaningful(person,context){
  return Boolean(person.avatar||!isRichTextEmpty(person.name,context)
    ||!isRichTextEmpty(person.role,context)||!isRichTextEmpty(person.bio,context)
    ||person.links.some(link=>link.url))
}

function linkFieldKey(personId,linkId){
  const part=id=>id.replaceAll('%','%25').replaceAll(':','%3A')
  return 'person:'+part(personId)+':link:'+part(linkId)+':url'
}

/**
 * @typedef {Object} PersonV2Config
 * @property {(file:File,context:{signal:AbortSignal})=>Promise<{url:string}>} [uploadFile] Upload a person avatar image.
 * @property {Array<{test:RegExp|((url:string)=>boolean),type:string,icon?:string}>} [socialResolvers] Custom URL-to-social-type resolvers.
 * @property {boolean} [injectStyles=true] Whether to acquire the built-in Person styles.
 * @property {string} [css] Additional stylesheet URL acquired with the definition.
 */

/** Create an immutable Person block definition.\n * @param {PersonV2Config} [config] Consumer-owned configuration snapshotted by the factory.\n * @returns {import('../../plugin-kit/types').BlockPluginDefinition<any>}\n */
export function createPersonPlugin(config={}){
  if(!config||typeof config!=='object'||Array.isArray(config))throw new TypeError('Person configuration must be an object')
  const captured = { ...config }
  const snapshot = Object.freeze({
    ...captured,
    socialResolvers:snapshotConfigRecords(captured.socialResolvers, 'socialResolvers'),
  })
  const styles=[]
  if(snapshot.injectStyles!==false)styles.push(editorStyles,cropperStylesUrl)
  if(snapshot.css)styles.push(snapshot.css)

  /** @type {import('../../plugin-kit/types').BlockCapabilities<any>} */
  const capabilities=Object.freeze({
    selectionSlice:createTextSelectionSlice(personDataSchema),
    clipboard:createTextClipboardSlice(personDataSchema),
    empty:Object.freeze({isEmpty:(data,context)=>data.persons.every(person=>!meaningful(person,context))}),
    shortcuts:Object.freeze(/** @type {import('../../plugin-kit/types').ShortcutCapability<any>} */ ({
      handle(input){
        const textField=input.fieldKey.startsWith('person:')
          && (input.fieldKey.endsWith(':name')||input.fieldKey.endsWith(':role')||input.fieldKey.endsWith(':bio'))
        if(textField&&input.key==='Enter'&&!input.fieldKey.endsWith(':bio'))return {kind:'consume'}
        if(textField&&['Enter','Backspace','Delete'].includes(input.key))return {kind:'native'}
        return null
      },
    })),
    conversion:Object.freeze({
      selectionMode:'single',
      export(data){
        return {
          kind:'rich-text',
          data:{text:data.persons.map(person=>[person.name,person.role,person.bio].filter(Boolean).join('<br>')).filter(Boolean).join('<br>')},
        }
      },
      canImport(payload){
        return acceptsTextPayload(payload)
      },
      import(payload){
        return {
          persons:[{
            id:'person-0',
            avatar:'',
            name:'',
            role:'',
            bio:richTextFromPayload(payload),
            links:[],
          }],
        }
      },
    }),
  })

  return Object.freeze({
    type:'person',
    label:Object.freeze({key:'title',fallback:'Person'}),
    icon:ICON,
    styles:Object.freeze(styles),
    schema:personDataSchema,
    capabilities,
    setup(runtimeContext){
      let destroyed=false
      return {
        create(initial,context){
          if(destroyed)throw new Error('Person runtime is destroyed')
          const document=context.ownerDocument
          const wrapper=document.createElement('div')
          wrapper.className='oe-person'
          wrapper.contentEditable='false'
          wrapper.tabIndex=-1

          const tabs=document.createElement('div')
          tabs.className='oe-person__tabs'
          const body=document.createElement('div')
          body.className='oe-person__body'
          wrapper.append(tabs,body)

          let data=cloneData(initial)
          let activeId=data.persons[0]?.id??''
          let readOnly=context.isReadOnly()
          let dead=false
          let dragId=null
          /** @type {Map<string,{picker:AbortController,task:import('../../plugin-kit/types').DataTask<any>|null}>} */
          const avatarRequests=new Map()
          let cropperDialog=null
          let cropperTask=null
          // Tabs repaint independently of the active editing body.
          // Dispose each projection's event handlers without revoking the other.
          const AbortControllerCtor=document.defaultView?.AbortController??AbortController
          let tabsController=null
          let bodyController=null
          /** @type {{personId:string,name:HTMLElement,info:HTMLElement,card:HTMLElement,links:HTMLElement,controls:Array<{id:string,input:HTMLInputElement,icon:HTMLElement,row:HTMLElement}>}|null} */
          let activeNameView=null
          /** @type {{personId:string,label:HTMLElement,select:HTMLElement,tab:HTMLElement}|null} */
          let activeTabView=null

          const activePerson=()=>data.persons.find(person=>person.id===activeId)??data.persons[0]
          const fallbackName=index=>runtimeContext.t('fallbackName','Person '+(index+1),{number:index+1})
          const ownsNameView=view=>view&&view===activeNameView&&!dead&&!context.signal.aborted
            &&view.personId===activeId&&view.name.parentNode===view.info
            &&view.info.parentNode===view.card&&view.card.parentNode===body&&body.parentNode===wrapper
          const ownsTabView=view=>view&&view===activeTabView&&!dead&&!context.signal.aborted
            &&view.personId===activeId&&view.label.parentNode===view.select
            &&view.select.parentNode===view.tab&&view.tab.parentNode===tabs&&tabs.parentNode===wrapper
          const updateActiveLabel=()=>{
            const source=activeNameView,target=activeTabView
            if(!ownsNameView(source)||!ownsTabView(target))return
            const text=mediaLabel(source.name).trim()||fallbackName(data.persons.findIndex(person=>person.id===source.personId))
            if(ownsNameView(source)&&ownsTabView(target))target.label.textContent=text
          }

          const syncControls=(projectIcons=false)=>{
            const person=activePerson(),view=activeNameView
            if(!person||!view)return
            for(const control of view.controls){
              const link=person.links.find(item=>item.id===control.id)
              if(!link)continue
              const ownsSource=()=>!dead&&!context.signal.aborted&&activeNameView===view&&view.personId===activeId
                &&control.input.parentNode===control.row&&control.row.parentNode===view.links
                &&view.links.parentNode===view.info&&view.info.parentNode===view.card
                &&view.card.parentNode===body&&body.parentNode===wrapper
              if(!ownsSource())continue
              // Core admits the original plugin root before read/mode work.
              // This local snapshot only revalidates that same path across a
              // custom social resolver; it cannot grant a new owner lease.
              const parents=[]
              for(let node=/** @type {Node|null} */(wrapper);node;node=node.parentNode)parents.push({node,parent:node.parentNode})
              const safe=sanitizeUrl(control.input.value,{policy:'link',fallback:''})
              const resolved=resolveSocialIcon(safe,snapshot.socialResolvers)
              const markup=resolved.icon||SOCIAL_ICONS.website||''
              if(!ownsSource()||parents.some(({node,parent})=>node.parentNode!==parent)){
                throw new Error('Person link control left its accepted owner')
              }
              link.url=safe
              link.type=resolved.type
              if(projectIcons&&control.icon.parentNode===control.row&&control.icon.innerHTML!==markup){
                setTrustedHtml(control.icon,markup)
              }
            }
          }

          const flushVisible=()=>{
            if(!readOnly)context.commitDomMutation(()=>{})
            data=cloneData(context.getData())
          }

          const commit=(producer,nextActiveId=activeId)=>{
            flushVisible()
            activeId=nextActiveId
            retainControlFocus(wrapper,()=>context.updateData(current=>producer(cloneData(current))))
          }

          const retireAvatarRequests=(people=[],previous=[])=>{
            if(!avatarRequests.size)return
            const avatars=new Map(previous.map(person=>[person.id,person.avatar]))
            const remaining=new Set(people.filter(person=>person.avatar===avatars.get(person.id)).map(person=>person.id))
            const retired=[]
            for(const [id,request] of avatarRequests){
              if(remaining.has(id))continue
              avatarRequests.delete(id)
              retired.push(request)
            }
            for(const request of retired){
              request.picker.abort()
              request.task?.cancel()
            }
          }
          const retireAllAvatarRequests=()=>retireAvatarRequests()
          context.signal.addEventListener('abort',retireAllAvatarRequests,{once:true})

          const ownsAvatarTask=(personId,request,task)=>!destroyed&&!dead&&!readOnly
            &&!context.signal.aborted&&!request.picker.signal.aborted
            &&avatarRequests.get(personId)===request&&request.task===task&&!task.signal.aborted

          const beginAvatarTask=(personId,request)=>{
            if(destroyed||dead||readOnly||context.signal.aborted||request.picker.signal.aborted
              ||avatarRequests.get(personId)!==request||context.isReadOnly())return null
            const previous=request.task
            const task=context.beginTask()
            request.task=task
            task.signal.addEventListener('abort',()=>{
              if(request.task===task)request.task=null
              if(cropperTask===task){
                cropperDialog?.destroy()
                cropperDialog=null
                cropperTask=null
              }
            },{once:true})
            previous?.cancel()
            if(ownsAvatarTask(personId,request,task))return task
            task.cancel()
            if(request.task===task)request.task=null
            return null
          }

          const readAvatar=async(file,signal)=>{
            const {readImageDataUrl}=await import('../shared/readImageDataUrl.js')
            let url=''
            await readImageDataUrl(file,result=>{url=result.url},signal,document)
            return url
          }

          const selectAvatar=personId=>{
            if(destroyed||readOnly||dead||context.isReadOnly()||!data.persons.some(person=>person.id===personId))return
            const request=avatarRequests.get(personId)??{picker:new AbortControllerCtor(),task:null}
            avatarRequests.set(personId,request)
            triggerFileInput({
              ownerDocument:document,
              accept:'image/*',
              signal:request.picker.signal,
              onFiles:files=>{
                const file=files[0]
                if(!file||!isSupportedImageFile(file))return
                void (async()=>{
                  const task=beginAvatarTask(personId,request)
                  if(!task)return
                  try{
                    let blob=/** @type {Blob} */(file)
                    let filename=file.name||'avatar'
                    let mime=file.type||'application/octet-stream'
                    if(document===globalThis.document&&!requiresTrustedHtml(document)){
                      cropperDialog?.destroy()
                      const view=document.defaultView
                      const viewportSize=Math.max(1,Math.min(360,(view?.innerWidth??424)-64,(view?.innerHeight??536)-176))
                      const dialog=new CropperDialog(file,{
                        viewportSize,
                        theme:wrapper.closest('.oe-theme-light')?'light':'dark',
                        title:runtimeContext.t('cropTitle','Crop avatar'),
                        confirmText:runtimeContext.t('cropConfirm','Apply'),
                        cancelText:runtimeContext.t('cropCancel','Cancel'),
                      })
                      dialog.element.classList.add('oe-person-cropper','oe-plugin-surface')
                      for(const control of dialog.element.querySelectorAll('button.oe-cropper-toolbar__btn')){
                        control.classList.add('oe-plugin-action','oe-action-btn--icon')
                      }
                      for(const [selector,icon] of [['.oe-cropper-btn--cancel',CROP_CANCEL_ICON],['.oe-cropper-btn--confirm',CROP_APPLY_ICON]]){
                        const control=dialog.element.querySelector(selector)
                        if(!control)continue
                        const label=control.textContent
                        control.classList.add('oe-plugin-action')
                        setTrustedHtml(control,icon)
                        control.querySelector('svg')?.setAttribute('aria-hidden','true')
                        control.append(' ',label)
                      }
                      copyThemeProperties(wrapper,dialog.element,cropperThemeProperties)
                      cropperDialog=dialog
                      cropperTask=task
                      dialog.open()
                      try{
                        const cropped=await dialog.result
                        if(!cropped||task.signal.aborted)return
                        blob=cropped
                        filename='avatar.webp'
                        mime='image/webp'
                      }finally{
                        if(cropperDialog===dialog)cropperDialog=null
                        if(cropperTask===task)cropperTask=null
                        if(!dead&&!readOnly&&!task.signal.aborted&&document.activeElement===document.body&&document.hasFocus()){
                          wrapper.focus({preventScroll:true})
                        }
                      }
                    }
                    if(!ownsAvatarTask(personId,request,task))return
                    let url=''
                    if(snapshot.uploadFile){
                      const FileCtor=document.defaultView?.File??File
                      const upload=new FileCtor([blob],filename,{type:mime})
                      if(!ownsAvatarTask(personId,request,task))return
                      const result=await snapshot.uploadFile(upload,{signal:task.signal})
                      if(!ownsAvatarTask(personId,request,task))return
                      url=sanitizeUrl(result?.url??'',{policy:'media',fallback:''})
                    }else{
                      url=String(await readAvatar(blob,task.signal))
                    }
                    if(!url||!ownsAvatarTask(personId,request,task))return
                    retainControlFocus(wrapper,()=>task.commit(current=>{
                      // The accepted avatar change will retire its picker.
                      // Leave the committing task free to finish normally.
                      request.task=null
                      return {persons:current.persons.map(person=>person.id===personId?{...person,avatar:url}:person)}
                    }))
                  }catch{
                    // Cancelled/failed avatar work leaves canonical data unchanged.
                  }finally{
                    task.cancel()
                    if(request.task===task)request.task=null
                  }
                })()
              },
            })
          }

          const renderTabs=()=>{
            // A detached source tab cannot complete its old native drag.
            dragId=null
            activeTabView=null
            tabsController?.abort()
            tabsController=new AbortControllerCtor()
            tabs.replaceChildren()
            for(const [index,person] of data.persons.entries()){
              const tab=document.createElement('div')
              tab.className='oe-person__tab'+(person.id===activeId?' oe-person__tab--active':'')
              tab.dataset.personId=person.id
              tab.draggable=!readOnly
              const select=document.createElement('button')
              select.type='button'
              select.className='oe-person__tab-select'
              select.setAttribute('aria-pressed',String(person.id===activeId))
              const grip=document.createElement('span')
              grip.className='oe-person__tab-grip'
              grip.setAttribute('aria-hidden','true')
              setTrustedHtml(grip,GRIP)
              select.appendChild(grip)
              if(person.avatar){
                const avatar=document.createElement('img')
                avatar.className='oe-person__tab-avatar'
                setSafeUrlAttribute(avatar,'src',person.avatar,'media')
                avatar.alt=''
                select.appendChild(avatar)
              }
              const label=document.createElement('span')
              label.className='oe-person__tab-label'
              label.textContent=context.getFieldText('person:'+person.id+':name').trim()||fallbackName(index)
              select.appendChild(label)
              if(person.id===activeId)activeTabView={personId:person.id,label,select,tab}
              select.addEventListener('click',()=>{
                const ownsTarget=()=>!dead&&!context.signal.aborted&&label.parentNode===select
                  &&select.parentNode===tab&&tab.parentNode===tabs&&tabs.parentNode===wrapper
                if(activeId===person.id||!ownsTarget())return
                flushVisible()
                if(!ownsTarget())return
                const previous=activeTabView
                if(ownsTabView(previous)){
                  previous.tab.classList.remove('oe-person__tab--active')
                  previous.select.setAttribute('aria-pressed','false')
                }
                activeId=person.id
                tab.classList.add('oe-person__tab--active')
                select.setAttribute('aria-pressed','true')
                activeTabView={personId:person.id,label,select,tab}
                renderBody()
                wrapper.focus({preventScroll:true})
              },{signal:tabsController.signal})
              tab.appendChild(select)
              if(!readOnly&&data.persons.length>1){
                const remove=document.createElement('button')
                remove.type='button'
                remove.className='oe-person__tab-remove'
                setTrustedHtml(remove,REMOVE)
                remove.title=runtimeContext.t('removePerson','Remove person')
                remove.setAttribute('aria-label',remove.title)
                remove.addEventListener('click',()=>{
                  const remaining=data.persons.filter(item=>item.id!==person.id)
                  const nextActiveId=activeId===person.id?remaining[Math.min(index,remaining.length-1)]?.id??'':activeId
                  commit(current=>({persons:current.persons.filter(item=>item.id!==person.id)}),nextActiveId)
                },{signal:tabsController.signal})
                tab.appendChild(remove)
              }
              tab.addEventListener('dragstart',event=>{
                if(readOnly)return
                dragId=person.id
                tab.classList.add('oe-person__tab--dragging')
                event.dataTransfer?.setData('text/plain',person.id)
                if(event.dataTransfer)event.dataTransfer.effectAllowed='move'
              },{signal:tabsController.signal})
              tab.addEventListener('dragend',()=>{
                dragId=null
                tab.classList.remove('oe-person__tab--dragging')
                for(const target of tabs.children)target.classList.remove('oe-person__tab--dragover')
              },{signal:tabsController.signal})
              tab.addEventListener('dragover',event=>{
                if(readOnly||!dragId||dragId===person.id)return
                event.preventDefault()
                tab.classList.add('oe-person__tab--dragover')
              },{signal:tabsController.signal})
              tab.addEventListener('dragleave',()=>{
                tab.classList.remove('oe-person__tab--dragover')
              },{signal:tabsController.signal})
              tab.addEventListener('drop',event=>{
                tab.classList.remove('oe-person__tab--dragover')
                if(readOnly||!dragId||dragId===person.id)return
                event.preventDefault()
                const from=dragId
                dragId=null
                commit(current=>{
                  const persons=[...current.persons]
                  const fromIndex=persons.findIndex(item=>item.id===from)
                  const toIndex=persons.findIndex(item=>item.id===person.id)
                  if(fromIndex<0||toIndex<0)return current
                  const moved=persons.splice(fromIndex,1)[0]
                  persons.splice(toIndex,0,moved)
                  return {persons}
                })
              },{signal:tabsController.signal})
              tabs.appendChild(tab)
            }
            if(!readOnly){
              const add=document.createElement('button')
              add.type='button'
              add.className='oe-person__tab-add oe-plugin-action oe-action-btn--icon'
              setTrustedHtml(add,ADD_ICON)
              add.querySelector('svg')?.setAttribute('aria-hidden','true')
              add.setAttribute('aria-label',runtimeContext.t('addPerson','Add person'))
              add.addEventListener('click',()=>{
                if(context.isReadOnly())return
                const id=context.createId('person')
                commit(current=>({
                  persons:[...current.persons,{id,avatar:'',name:'',role:'',bio:'',links:[]}],
                }),id)
              },{signal:tabsController.signal})
              tabs.appendChild(add)
            }
            // A sibling update may rebuild tabs while the current healthy
            // author field and its inline instances correctly receive no hook.
            updateActiveLabel()
          }

          const createLinkRow=(person,link,controls)=>{
            const row=document.createElement('div')
            row.className='oe-person__link-row'
            const icon=document.createElement('span')
            icon.className='oe-person__link-icon'
            const resolved=resolveSocialIcon(link.url,snapshot.socialResolvers)
            setTrustedHtml(icon,resolved.icon||SOCIAL_ICONS.website||'')
            const input=document.createElement('input')
            input.type='url'
            input.className='oe-person__link-url'
            input.dataset.linkId=link.id
            input.value=link.url
            input.readOnly=readOnly
            input.setAttribute('data-oe-document-input','value')
            input.addEventListener('keydown',event=>{
              if(event.isComposing||event.keyCode===229)return
              if(event.key==='Enter'){
                event.preventDefault()
                event.stopPropagation()
              }
            },{signal:bodyController.signal})
            row.append(icon,input)
            controls.push({id:link.id,input,icon,row})
            if(!readOnly){
              const remove=document.createElement('button')
              remove.type='button'
              remove.className='oe-person__link-remove'
              setTrustedHtml(remove,REMOVE)
              remove.setAttribute('aria-label',runtimeContext.t('removeLink','Remove link'))
              remove.addEventListener('click',()=>{
                commit(current=>({
                  persons:current.persons.map(item=>item.id===person.id
                    ?{...item,links:item.links.filter(candidate=>candidate.id!==link.id)}
                    :item),
                }))
              },{signal:bodyController.signal})
              row.appendChild(remove)
            }
            return row
          }

          const renderBody=()=>{
            activeNameView=null
            bodyController?.abort()
            bodyController=new AbortControllerCtor()
            body.replaceChildren()
            const person=activePerson()
            if(!person)return
            const card=document.createElement('div')
            card.className='oe-person__card'

            const avatarWrap=document.createElement('div')
            avatarWrap.className='oe-person__avatar-wrap'
            if(person.avatar){
              const image=document.createElement('img')
              image.className='oe-person__avatar-img'
              setSafeUrlAttribute(image,'src',person.avatar,'media')
              image.alt=''
              avatarWrap.appendChild(image)
            }else{
              const placeholder=document.createElement('div')
              placeholder.className='oe-person__avatar-placeholder'
              setTrustedHtml(placeholder,CAMERA)
              avatarWrap.appendChild(placeholder)
            }
            if(!readOnly){
              const upload=document.createElement('button')
              upload.type='button'
              upload.className='oe-person__avatar-upload'
              setTrustedHtml(upload,CAMERA)
              upload.setAttribute('aria-label',runtimeContext.t('uploadAvatar','Upload avatar'))
              upload.addEventListener('click',()=>selectAvatar(person.id),{signal:bodyController.signal})
              avatarWrap.appendChild(upload)
            }

            const info=document.createElement('div')
            info.className='oe-person__info'
            const name=document.createElement('div')
            name.className='oe-person__name'
            name.contentEditable=readOnly?'false':'true'
            name.dataset.placeholder=runtimeContext.t('namePlaceholder','Name')
            if(person.name)setSanitizedHtml(name,person.name)

            const role=document.createElement('div')
            role.className='oe-person__role'
            role.contentEditable=readOnly?'false':'true'
            role.dataset.placeholder=runtimeContext.t('rolePlaceholder','Role / Position')
            if(person.role)setSanitizedHtml(role,person.role)

            const bio=document.createElement('div')
            bio.className='oe-person__bio'
            bio.contentEditable=readOnly?'false':'true'
            bio.dataset.placeholder=runtimeContext.t('bioPlaceholder','Short bio...')
            if(person.bio)setSanitizedHtml(bio,person.bio)

            const links=document.createElement('div')
            links.className='oe-person__links'
            const controls=[]
            for(const link of person.links)links.appendChild(createLinkRow(person,link,controls))
            if(!readOnly){
              const addLink=document.createElement('button')
              addLink.type='button'
              addLink.className='oe-person__link-add oe-plugin-action'
              setTrustedHtml(addLink,ADD_ICON)
              addLink.querySelector('svg')?.setAttribute('aria-hidden','true')
              addLink.append(' ',runtimeContext.t('addLink','Add link'))
              addLink.addEventListener('click',()=>{
                if(context.isReadOnly())return
                const id=context.createId('link')
                commit(current=>({
                  persons:current.persons.map(item=>item.id===person.id
                    ?{...item,links:[...item.links,{id,type:'website',url:''}]}
                    :item),
                }))
              },{signal:bodyController.signal})
              links.appendChild(addLink)
            }

            info.append(name,role,bio,links)

            card.append(avatarWrap,info)
            body.appendChild(card)
            activeNameView={personId:person.id,name,info,card,links,controls}
          }

          const render=()=>{
            if(!data.persons.some(person=>person.id===activeId))activeId=data.persons[0]?.id??''
            renderTabs()
            renderBody()
          }

          render()

          return {
            element:wrapper,
            read(){
              syncControls(true)
              return cloneData(data)
            },
            update(next,previous){
              if(dead)return
              const previousId=activeId
              // The accepted predecessor includes native source commits that
              // intentionally did not call this instance's update(). Decorated
              // inline DOM is not the canonical rich-text value to compare.
              const previousActive=previous.persons.find(person=>person.id===previousId)
              data=cloneData(next)
              const nextActive=data.persons.find(person=>person.id===previousId)
              // Core projects rich fields independently. Changing one rich
              // value must not detach healthy sibling hosts or native inputs;
              // only changes to the card's non-rich structure need a new body.
              if(activeNameView?.personId===previousId&&nextActive&&previousActive
                &&nextActive.avatar===previousActive.avatar
                &&JSON.stringify(nextActive.links)===JSON.stringify(previousActive.links)){
                renderTabs()
              }else render()
              retireAvatarRequests(data.persons,previous.persons)
            },
            editableFields(){
              const person=activePerson()
              if(!person)return Object.freeze([])
              const result=[]
              const name=/** @type {HTMLElement|null} */(body.querySelector('.oe-person__name'))
              const role=/** @type {HTMLElement|null} */(body.querySelector('.oe-person__role'))
              const bio=/** @type {HTMLElement|null} */(body.querySelector('.oe-person__bio'))
              if(name)result.push(Object.freeze({key:'person:'+person.id+':name',element:name,mode:/** @type {'rich-text'} */('rich-text')}))
              if(role)result.push(Object.freeze({key:'person:'+person.id+':role',element:role,mode:/** @type {'rich-text'} */('rich-text')}))
              if(bio)result.push(Object.freeze({key:'person:'+person.id+':bio',element:bio,mode:/** @type {'rich-text'} */('rich-text')}))
              for(const input of body.querySelectorAll('input[data-link-id]')){
                result.push(Object.freeze({
                  key:linkFieldKey(person.id,input.dataset.linkId),
                  element:/** @type {HTMLElement} */(input),
                  mode:/** @type {'plain-text'} */('plain-text'),
                }))
              }
              return Object.freeze(result)
            },
            afterProjection(field){
              const view=activeNameView
              if(!view||field.key!=='person:'+view.personId+':name'||field.element!==view.name||field.mode!=='rich-text')return
              updateActiveLabel()
            },
            setReadOnly(value){
              syncControls()
              // Native input may have committed newer canonical data without
              // reprojecting this source instance to preserve its caret.
              data=cloneData(context.getData())
              readOnly=value
              if(readOnly)retireAllAvatarRequests()
              render()
            },
            focus(target){
              if(dead||readOnly)return
              const key=target?.fieldKey??''
              const requested=data.persons.find(person=>['name','role','bio'].some(field=>key===`person:${person.id}:${field}`)
                ||person.links.some(link=>key===linkFieldKey(person.id,link.id)))
              if(requested&&requested.id!==activeId){
                data=cloneData(context.getData())
                activeId=requested.id
                render()
              }
              const link=requested?.links.find(link=>key===linkFieldKey(requested.id,link.id))
              if(link){
                ;([...body.querySelectorAll('input[data-link-id]')].find(input=>input.dataset.linkId===link.id))?.focus()
                return
              }
              const selector=key.endsWith(':role')?'.oe-person__role':key.endsWith(':bio')?'.oe-person__bio':'.oe-person__name'
              ;(/** @type {HTMLElement|null} */(body.querySelector(selector)))?.focus()
            },
            destroy(){
              dead=true
              tabsController?.abort()
              bodyController?.abort()
              activeNameView=null
              activeTabView=null
              context.signal.removeEventListener('abort',retireAllAvatarRequests)
              retireAllAvatarRequests()
              cropperDialog?.destroy()
            },
          }
        },
        destroy(){destroyed=true},
      }
    },
  })
}
