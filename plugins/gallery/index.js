// @ts-check
import { mediaLabel } from '../../shared/mediaLabel.js'
import { escapeHtml } from '../../shared/sanitize/escapeHtml.js'
import { snapshotConfigRecords } from '../shared/configRecords.js'
import { setSafeUrlAttribute, setSanitizedHtml } from '../../plugin-kit/index.js'
import { insertTrustedHtml } from '../../shared/sanitize/sanitizeHtml.js'
import { galleryDataSchema } from '../../shared/blockSchemas/gallery.js'
import { sanitizeMediaUrl } from '../../shared/sanitize/sanitizeUrl.js'
import { closeFileInputs, isSupportedImageFile, triggerFileInput } from '../shared/fileInput.js'
import { closeSourceEditor, openSourceEditor, preloadSourceEditor } from '../shared/sourceEditor.js'
import { createMediaDropzone } from '../shared/mediaDropzone.js'
import { CSS } from './css.js'
import { uploadGalleryFiles } from './remoteUpload.js'
import { ICON, ICON_SETTINGS, ICON_ADD_IMAGE, ICON_CHEVRON_RIGHT, ICON_BACK, ICON_UPLOAD, ICON_URL, ICON_TRASH } from './icons.js'
import { gallerySlotCount, autoGalleryLayout, galleryOrientation } from '../../shared/galleryLayout.js'
import { createTextSelectionSlice } from '../shared/textSelectionSlice.js'
import { createTextClipboardSlice } from '../shared/textClipboardSlice.js'
import { retainControlFocus } from '../shared/retainControlFocus.js'
import { beginMediaTask, cancelMediaTasks, finishMediaTask } from '../shared/cancelMediaTasks.js'
import { createSettingsDrawer } from '../shared/settingsDrawer.js'

/** @import { BlockPluginRuntime, BlockPluginRuntimeContext, ConversionCapability, DataTask, PasteCapability, SettingsPanelContext } from '../../plugin-kit/types.js' */
/** @import { GalleryData } from '../../shared/blockSchemas/gallery.js' */
/** @import { GalleryImage, GalleryData as GalleryInput } from '../../shared/blockDataTypes.js' */

const editorStyles=new URL('./gallery.css',import.meta.url).href
const sourceEditorStyles=new URL('../shared/sourceEditor.css',import.meta.url).href

/**
 * @typedef {(file:File,context:{signal:AbortSignal})=>Promise<{url:string,alt?:string}>} UploadFn
 * @typedef {{label:string,icon?:string,handler:(context:{signal:AbortSignal})=>Promise<Array<{url:string,alt?:string}>|null>}} SourceAction
 */


/** Resolve optional local-file code only after the existing task owns it.
 * @param {File[]} files
 * @param {(images: Omit<GalleryImage, 'id'>[]) => void} onAdded
 * @param {AbortSignal} signal
 * @param {Document} ownerDocument
 * @param {UploadFn | undefined} uploadFile
 */
async function resolveGalleryFiles(files,onAdded,signal,ownerDocument,uploadFile){
  if(signal.aborted||!files.length)return
  if(uploadFile)return uploadGalleryFiles(uploadFile,files,onAdded,signal,ownerDocument)
  const {GalleryUploader}=await import('./uploader.js')
  return new GalleryUploader({}).handle(files,onAdded,signal,ownerDocument)
}

/** @param {SettingsPanelContext<GalleryData>} context
 * @param {import('./settings.js').GallerySettingsOptions} [options] */
function loadGallerySettings(context,options={}){
  const shell=context.ownerDocument.createElement('div')
  shell.setAttribute('role','status')
  shell.setAttribute('aria-busy','true')
  shell.textContent=context.t({key:'loadingSettings',fallback:'Loading settings…'})
  const isCurrent=()=>!options.signal?.aborted&&shell.isConnected
  void import('./settings.js').then(({renderGallerySettings})=>{
    if(!isCurrent())return
    const form=renderGallerySettings(context,options)
    if(!isCurrent())return
    shell.removeAttribute('role')
    shell.replaceChildren(form)
    shell.removeAttribute('aria-busy')
  }).catch(()=>{
    if(!isCurrent())return
    shell.removeAttribute('aria-busy')
    shell.setAttribute('role','alert')
    shell.textContent=context.t({key:'settingsLoadError',fallback:'Could not load settings.'})
  })
  return shell
}

/**
 * Create an immutable Gallery block definition with stable image identities and optional upload/source actions.
 * @param {{uploadFile?:UploadFn,actions?:SourceAction[],injectStyles?:boolean,css?:string}} [config]
 * @returns {import('../../plugin-kit/types').BlockPluginDefinition<any>}
 */
export function createGalleryPlugin(config={}){
  if(!config||typeof config!=='object'||Array.isArray(config))throw new TypeError('Gallery configuration must be an object')
  const captured = { ...config }
  const snapshot = Object.freeze({...captured,actions:snapshotConfigRecords(captured.actions, 'actions')})
  const styles=[]
  if(snapshot.injectStyles!==false)styles.push(editorStyles,sourceEditorStyles)
  if(snapshot.css)styles.push(snapshot.css)

  const capabilities=Object.freeze({
    selectionSlice:createTextSelectionSlice(galleryDataSchema),
    clipboard:createTextClipboardSlice(galleryDataSchema),
    empty:Object.freeze({isEmpty:(/** @type {Readonly<GalleryData>} */ data)=>data.images.length===0}),
    conversion:Object.freeze(/** @satisfies {ConversionCapability<GalleryInput>} */ ({
      selectionMode:'single',
      export:data=>({kind:'rich-text',data:{text:data.images.map(image=>image.caption).filter(Boolean).join('<br>')}}),
      // Captions can be exported, but text cannot create media assets.
      canImport:()=>false,
      import(){return galleryDataSchema.createDefault()},
    })),
    paste:Object.freeze(/** @satisfies {PasteCapability<GalleryInput>} */ ({
      accepts(input){return input.kind==='file'&&isSupportedImageFile(input.file)},
      async resolve(input,context){
        if(input.kind!=='file'||!isSupportedImageFile(input.file))return null
        if(context.signal.aborted)return null
        const box={images:/** @type {Array<{url:string,caption:string}>} */([])}
        await resolveGalleryFiles([input.file],images=>{box.images=images},context.signal,context.ownerDocument,snapshot.uploadFile)
        if(context.signal.aborted||box.images.length===0)return null
        return {
          kind:/** @type {'block'} */('block'),
          data:{
            ...galleryDataSchema.createDefault(),
            images:box.images.map(image=>({
              id:context.createId('image'),
              url:image.url,
              caption:image.caption,
            })),
          },
        }
      },
    })),
  })

  return Object.freeze({
    type:'gallery',
    label:Object.freeze({key:'title',fallback:'Gallery'}),
    icon:ICON,
    styles:Object.freeze(styles),
    schema:galleryDataSchema,
    capabilities,
    /**
     * @param {BlockPluginRuntimeContext} runtimeContext
     * @returns {BlockPluginRuntime<GalleryData>}
     */
    setup(runtimeContext){
      let destroyed=false
      return {
        create(initial,context){
          if(destroyed)throw new Error('Gallery runtime is destroyed')
          const document=context.ownerDocument
          const wrapper=document.createElement('div')
          wrapper.className=CSS.wrapper
          wrapper.contentEditable='false'
          wrapper.tabIndex=-1

          let data=cloneData(initial)
          let readOnly=context.isReadOnly()
          let dead=false
          const actions=document.createElement('div')
          actions.className=CSS.actions+' oe-plugin-controls'
          const settings=document.createElement('button')
          settings.type='button'
          settings.className=CSS.actionBtn+' oe-plugin-action '+CSS.settingsTrigger
          settings.setAttribute('aria-haspopup','dialog')
          settings.setAttribute('aria-expanded','false')
          insertTrustedHtml(settings,'afterbegin',ICON_SETTINGS)
          settings.querySelector('svg')?.setAttribute('aria-hidden','true')
          settings.append(document.createTextNode(runtimeContext.t('settings','Settings')))
          actions.append(settings)
          /** @type {ReturnType<typeof createSettingsDrawer> | null} */
          let drawer=null
          let applyingSettings=false
          const preloadEditors=()=>{if(!readOnly)preloadSourceEditor(wrapper,context.signal,['url'])}
          /** @type {Set<DataTask<GalleryData>>} */
          const tasks=new Set()
          /** @typedef {{id:string,caption:HTMLDivElement,image:HTMLImageElement,slot:HTMLDivElement,parent:HTMLElement,signal:AbortSignal}} CaptionView */
          /** @type {Map<string, CaptionView>} */
          const captionFields=new Map()
          /** @type {AbortController} */
          let viewController
          /** @type {string | null} */
          let dragId=null
          const clearDrag=()=>{
            dragId=null
            wrapper.querySelectorAll('.'+CSS.itemDragging+',.'+CSS.slotOver+',.'+CSS.overflowItemOver)
              .forEach(element=>element.classList.remove(CSS.itemDragging,CSS.slotOver,CSS.overflowItemOver))
          }

          /** @param {CaptionView} view */
          const ownsCaptionImage=view=>{
            if(!view||captionFields.get(view.id)!==view||dead||context.signal.aborted||view.signal.aborted
              ||view.caption.parentNode!==view.slot||view.image.parentNode!==view.slot
              ||view.parent.parentNode!==wrapper)return false
            // Masonry may add ordinary layout wrappers. Keep the original
            // caption/image/slot/grid identities; neither a CSS class nor a
            // newly observed parent grants ownership. Core separately proves
            // the completed field's exact block and authoring-owner lease.
            for(let parent=view.slot.parentElement;parent!==view.parent;parent=parent.parentElement){
              if(!parent||parent.hasAttribute('contenteditable')||parent.hasAttribute('data-inline-plugin')
                ||parent.hasAttribute('data-block-id')||parent.matches(
                  'button,input,textarea,select,option,[role="button"],[role="menuitem"],[role="option"],'
                    +'[role="textbox"],[role="combobox"],[role="listbox"]',
                ))return false
            }
            return true
          }
          /** @param {CaptionView} view */
          const updateAlternativeText=view=>{
            if(!ownsCaptionImage(view))return
            const alt=mediaLabel(view.caption).trim()
            if(ownsCaptionImage(view))view.image.alt=alt
          }

          /** @type {typeof context.updateData} */
          const updateData=producer=>retainControlFocus(wrapper,()=>context.updateData(producer))
          const syncLoading=()=>wrapper.classList.toggle(CSS.loading,tasks.size>0)
          /**
           * @param {readonly {url:string, id?:string, caption?:string, alt?:string}[]} images
           * @param {DataTask<GalleryData> | null} [task]
           */
          const addImages=(images,task=null)=>{
            const active=()=>!destroyed&&!dead&&!readOnly&&!task?.signal.aborted
            if(!active())return false
            /** @type {{id:string | null, url:string, caption:string}[]} */
            const safe=[]
            // A library entry can close the editor while exposing its metadata.
            for(let index=0,length=images.length;index<length;index++){
              if(!active())return false
              const image=images[index]
              if(!active())return false
              const url=sanitizeMediaUrl(image?.url||'')
              if(!active())return false
              if(!url)continue
              const id=image.id
              if(!active())return false
              let caption=image.caption
              if(!active())return false
              if(typeof caption!=='string'){
                const alt=image.alt
                caption=typeof alt==='string'?escapeHtml(alt):''
              }
              safe.push({
                id:typeof id==='string'&&id?id:null,
                url,
                caption,
              })
            }
            if(!active()||!safe.length)return false
            /** @param {Readonly<GalleryData>} current */
            const producer=current=>({
              ...current,
              images:[
                ...current.images,
                ...safe.map(image=>({
                  ...image,
                  id:image.id??context.createId('image'),
                })),
              ],
            })
            if(task)return retainControlFocus(wrapper,()=>task.commit(producer))
            retainControlFocus(wrapper,()=>context.updateData(producer))
            return true
          }

          /** @param {File[]} files */
          const resolveFiles=async files=>{
            if(readOnly||dead)return
            const accepted=files.filter(isSupportedImageFile)
            if(!accepted.length)return
            const task=beginMediaTask(context,tasks,syncLoading)
            if(!task)return
            try{
              await resolveGalleryFiles(accepted,images=>{
                if(!task.signal.aborted)addImages(images,task)
              },task.signal,document,snapshot.uploadFile)
            }catch(error){
              if(!task.signal.aborted)console.warn('[Gallery] Upload failed',error)
            }finally{
              finishMediaTask(tasks,task,syncLoading)
            }
          }

          const chooseFiles=()=>{
            if(readOnly)return
            triggerFileInput({
              ownerDocument:document,
              accept:'image/*',
              multiple:true,
              signal:context.signal,
              onFiles:files=>void resolveFiles([...files]),
            })
          }

          const addUrl=()=>{
            if(readOnly)return
            openSourceEditor({
              wrapper,
              signal:context.signal,
              kind:'url',
              title:runtimeContext.t('urlEditorTitle','Insert image by URL'),
              label:runtimeContext.t('urlEditorLabel','Image URL'),
              placeholder:'https://',
              submitText:runtimeContext.t('sourceSubmit','Insert'),
              cancelText:runtimeContext.t('sourceCancel','Cancel'),
              invalidText:runtimeContext.t('invalidUrl','Enter a valid image URL.'),
              normalize:sanitizeMediaUrl,
              onSubmit:url=>addImages([{url,caption:''}]),
            })
          }

          /** @param {Readonly<SourceAction>} action */
          const runAction=async action=>{
            if(readOnly||dead)return
            const task=beginMediaTask(context,tasks,syncLoading)
            if(!task)return
            try{
              const result=await action.handler({signal:task.signal})
              if(!task.signal.aborted&&Array.isArray(result))addImages(result,task)
            }catch(error){
              if(!task.signal.aborted)console.warn('[Gallery] Source action failed',error)
            }finally{
              finishMediaTask(tasks,task,syncLoading)
            }
          }

          /** @param {number} from @param {number} to */
          const move=(from,to)=>{
            if(readOnly||to<0||to>=data.images.length||from===to)return
            retainControlFocus(wrapper,()=>context.updateData(current=>{
              const images=current.images.map(image=>({...image}))
              const [item]=images.splice(from,1)
              if(item)images.splice(to,0,item)
              return {...current,images}
            }))
          }

          // DOM controls are recreated by project(); bind their listeners to
          // the per-view controller, not to the whole block's lifetime.
          /**
           * @param {GalleryImage} image
           * @param {number} index
           * @param {HTMLElement} parent
           */
          const renderImage=(image,index,parent)=>{
            const slot=document.createElement('div')
            slot.className=CSS.slot+' '+CSS.slotFilled
            slot.dataset.imageId=image.id
            slot.draggable=!readOnly

            const img=document.createElement('img')
            img.className=CSS.slotImg
            setSafeUrlAttribute(img,'src',image.url,'media')
            img.draggable=false

            const caption=document.createElement('div')
            caption.className=CSS.slotCaption
            caption.contentEditable=readOnly?'false':'true'
            caption.dataset.imageId=image.id
            caption.setAttribute('data-oe-document-input','text')
            if(image.caption)setSanitizedHtml(caption,image.caption)
            caption.dataset.placeholder=runtimeContext.t('caption','Caption')
            caption.addEventListener('keydown',event=>{
              if(event.isComposing||event.keyCode===229)return
              if(event.key==='Enter'){
                event.preventDefault()
                event.stopPropagation()
                caption.blur()
                wrapper.focus()
              }else if(event.key==='Backspace'&&!caption.textContent?.trim()){
                event.preventDefault()
                event.stopPropagation()
              }
            },{signal:viewController.signal})
            const view={id:image.id,caption,image:img,slot,parent,signal:viewController.signal}
            captionFields.set(image.id,view)
            slot.append(img,caption)

            slot.addEventListener('dragstart',event=>{
              if(readOnly||document.activeElement===caption){event.preventDefault();return}
              dragId=image.id
              slot.classList.add(CSS.itemDragging)
              if(event.dataTransfer){
                event.dataTransfer.effectAllowed='move'
                event.dataTransfer.setData('text/plain',image.id)
              }
            },{signal:viewController.signal})
            slot.addEventListener('dragend',clearDrag,{signal:viewController.signal})
            slot.addEventListener('dragover',event=>{
              if(readOnly||!dragId||dragId===image.id||event.dataTransfer?.types.includes('Files'))return
              event.preventDefault()
              event.stopPropagation()
              slot.classList.add(slot.classList.contains(CSS.overflowItem)?CSS.overflowItemOver:CSS.slotOver)
            },{signal:viewController.signal})
            slot.addEventListener('dragleave',()=>slot.classList.remove(CSS.slotOver,CSS.overflowItemOver),{signal:viewController.signal})
            slot.addEventListener('drop',event=>{
              if(readOnly||!dragId||dragId===image.id||event.dataTransfer?.types.includes('Files'))return
              event.preventDefault()
              event.stopPropagation()
              const from=dragId
              dragId=null
              // Reordering replaces every caption. Keep native keyboard
              // ownership on the retained wrapper, so drop cannot strand
              // subsequent Undo/Redo on body when the old caption detaches.
              wrapper.focus({preventScroll:true})
              context.updateData(current=>{
                const images=[...current.images]
                const start=images.findIndex(item=>item.id===from)
                const end=images.findIndex(item=>item.id===image.id)
                if(start<0||end<0)return current
                ;[images[start],images[end]]=[images[end],images[start]]
                return {...current,images}
              })
            },{signal:viewController.signal})

            if(!readOnly){
              const remove=document.createElement('button')
              remove.type='button'
              remove.className=CSS.slotRemove
              remove.title=runtimeContext.t('delete','Delete')
              remove.setAttribute('aria-label',remove.title)
              insertTrustedHtml(remove,'afterbegin',ICON_TRASH)
              remove.addEventListener('click',()=>updateData(current=>({...current,images:current.images.filter(item=>item.id!==image.id)})),{signal:viewController.signal})

              const earlier=document.createElement('button')
              earlier.type='button'
              earlier.className='oe-gallery__slot-move oe-gallery__slot-move--backward'
              earlier.textContent='←'
              earlier.disabled=index===0
              earlier.addEventListener('click',()=>move(index,index-1),{signal:viewController.signal})
              const later=document.createElement('button')
              later.type='button'
              later.className='oe-gallery__slot-move oe-gallery__slot-move--forward'
              later.textContent='→'
              later.disabled=index===data.images.length-1
              later.addEventListener('click',()=>move(index,index+1),{signal:viewController.signal})
              slot.append(remove,earlier,later)
            }
            return slot
          }

          settings.addEventListener('mousedown',event=>{
            // On touch, moving focus can move the block toolbar before click arrives.
            if(event.button===0)event.preventDefault()
          },{signal:context.signal})
          settings.addEventListener('click',()=>{
            if(dead||readOnly||context.signal.aborted||settings.parentNode!==actions||actions.parentNode!==wrapper)return
            if(drawer){drawer.close();return}
            const surface=createSettingsDrawer({
              wrapper,trigger:settings,signal:context.signal,
              title:runtimeContext.t('settingsTitle','Gallery settings'),
              closeLabel:runtimeContext.t('closeSettings','Close settings'),
              onClose(){if(drawer===surface)drawer=null},
            })
            surface.element.classList.add(CSS.settingsDrawer)
            drawer=surface
            surface.content.appendChild(loadGallerySettings({
              ownerDocument:document,
              getData:()=>context.getData(),
              t:label=>runtimeContext.t(label.key,label.fallback),
              updateData:producer=>{
                if(surface.signal.aborted||drawer!==surface)return
                applyingSettings=true
                try { return context.updateData(producer) }
                finally { applyingSettings=false }
              },
            },{signal:surface.signal}))
            surface.open()
          },{signal:context.signal})

          /** @param {HTMLElement} element */
          const appendProjection=element=>wrapper.insertBefore(element,actions.parentNode===wrapper?actions:null)
          /** @param {Readonly<GalleryData>} next */
          const project=next=>{
            // A detached image slot cannot complete its old drag session.
            // The next view starts with no in-progress reorder.
            dragId=null
            viewController?.abort()
            const Ctor=document.defaultView?.AbortController??AbortController
            viewController=new Ctor()
            const viewSignal=viewController.signal
            data=cloneData(next)
            captionFields.clear()
            for(const child of [...wrapper.children]){
              if(child!==actions&&child!==drawer?.element)child.remove()
            }
            for(const child of [...actions.children]){
              if(child!==settings)child.remove()
            }
            if(readOnly)actions.remove()
            else if(actions.parentNode!==wrapper)wrapper.appendChild(actions)
            wrapper.className=CSS.wrapper+(data.images.length?' '+CSS.filled:'')
            syncLoading()
            wrapper.dataset.layout=data.layout
            wrapper.style.cssText=''
            for(const [key,value] of Object.entries(data.styles)){
              if(key in wrapper.style)Object.assign(wrapper.style,{[key]:value})
            }

            if(!data.images.length){
              const empty=createMediaDropzone({ownerDocument:document,prefix:'oe-gallery',icon:ICON,
                uploadText:runtimeContext.t('dropzoneUpload','Upload'),afterText:runtimeContext.t('dropzoneText','images from your device or drag and drop them here'),
                urlPrefix:runtimeContext.t('dropzoneUrlPrefix','or'),emptyText:runtimeContext.t('emptyReadonly','No images'),readOnly,signal:viewSignal,
                onUpload:chooseFiles,inlineActions:[{label:runtimeContext.t('dropzoneUrl','Insert URL'),onSelect:addUrl}],
                actions:snapshot.actions.map(action=>({...action,onSelect:()=>void runAction(action)})),
              })
              appendProjection(empty)
              preloadEditors()
              return
            }

            const grid=document.createElement('div')
            const count=data.layout==='auto'?Math.min(data.images.length,6):gallerySlotCount(data.layout)
            const layout=data.layout==='auto'?autoGalleryLayout(Math.min(data.images.length,6)):data.layout
            grid.className=CSS.grid+' eg--'+layout
            const visible=data.images.slice(0,count)
            const slots=visible.map((image,index)=>renderImage(image,index,grid))
            slots.forEach(slot=>grid.appendChild(slot))
            if(Number.isFinite(count)&&data.layout!=='auto'){
              for(let index=visible.length;index<count;index++){
                const empty=document.createElement('button')
                empty.type='button'
                empty.className=CSS.slot+' '+CSS.slotEmpty
                empty.textContent='+'
                empty.disabled=readOnly
                empty.setAttribute('aria-label',runtimeContext.t('add','Add images'))
                empty.addEventListener('click',chooseFiles,{signal:viewController.signal})
                grid.appendChild(empty)
              }
            }
            if(data.styles.gap)grid.style.gap=data.styles.gap
            if(data.styles.height)grid.style.height=data.styles.height
            for(const slot of slots)if(data.styles.borderRadius)slot.style.borderRadius=data.styles.borderRadius
            appendProjection(grid)
            if(data.layout==='masonry'){
              // Layout already waits for connected, measurable output. Load it
              // within this view's existing lease; a retired grid cannot start.
              void import('../../shared/galleryMasonry.js').then(({mountGalleryMasonry})=>{
                if(!viewSignal.aborted)mountGalleryMasonry(grid,slots,{signal:viewSignal})
              }).catch(()=>{
                if(!viewSignal.aborted)grid.classList.add('eg--masonry-fallback')
              })
            }
            if(data.layout==='auto'&&visible.length>2){
              /** @type {ReturnType<typeof galleryOrientation>[]} */
              const orientations=new Array(visible.length)
              let loaded=0
              slots.forEach((slot,index)=>{
                const image=slot.querySelector('img')
                if(!image)return
                let settled=false
                const ready=()=>{
                  if(settled||viewSignal.aborted)return
                  settled=true
                  orientations[index]=galleryOrientation(image)
                  if(++loaded===slots.length)grid.className=CSS.grid+' eg--'+autoGalleryLayout(slots.length,orientations)
                }
                image.addEventListener('load',ready,{once:true,signal:viewController.signal})
                image.addEventListener('error',ready,{once:true,signal:viewController.signal})
                if(image.complete)queueMicrotask(ready)
              })
            }
            if(data.images.length>visible.length){
              const overflow=document.createElement('div')
              overflow.className=CSS.overflow
              data.images.slice(visible.length).forEach((image,index)=>{
                const item=renderImage(image,visible.length+index,overflow)
                item.classList.add(CSS.overflowItem)
                overflow.appendChild(item)
              })
              appendProjection(overflow)
            }

            if(!readOnly){
              const mainView=document.createElement('div')
              mainView.className=CSS.actionsView
              const sourceView=document.createElement('div')
              sourceView.className=CSS.actionsView
              sourceView.hidden=true
              /** @param {boolean} open */
              const showSources=open=>{mainView.hidden=open;sourceView.hidden=!open}
              /** @param {string} label @param {string} icon @param {() => void} callback */
              const sourceButton=(label,icon,callback)=>{
                const button=document.createElement('button')
                button.type='button';button.className=CSS.actionBtn+' oe-plugin-action'
                insertTrustedHtml(button,'afterbegin',icon)
                button.append(document.createTextNode(label))
                button.addEventListener('click',()=>{showSources(false);callback()},{signal:viewSignal})
                return button
              }
              sourceView.append(
                sourceButton(runtimeContext.t('back','Back'),ICON_BACK,()=>{}),
                sourceButton(runtimeContext.t('upload','Upload'),ICON_UPLOAD,chooseFiles),
              )
              const add=document.createElement('button')
              add.type='button'
              add.className=CSS.actionBtn+' oe-plugin-action'
              insertTrustedHtml(add,'afterbegin',ICON_ADD_IMAGE)
              add.append(document.createTextNode(runtimeContext.t('addMore','Add')))
              insertTrustedHtml(add,'beforeend',ICON_CHEVRON_RIGHT)
              add.addEventListener('click',()=>showSources(true),{signal:viewSignal})
              mainView.appendChild(add)
              const url=document.createElement('button')
              url.type='button'
              url.className=CSS.actionBtn+' oe-plugin-action'
              insertTrustedHtml(url,'afterbegin',ICON_URL)
              url.append(document.createTextNode('URL'))
              url.addEventListener('click',()=>{showSources(false);addUrl()},{signal:viewSignal})
              const clear=document.createElement('button')
              clear.type='button'
              clear.className=CSS.actionBtn+' oe-plugin-action oe-plugin-action--danger '+CSS.actionBtnDanger
              clear.classList.add('oe-action-btn--icon')
              clear.title=runtimeContext.t('deleteAll','Delete all')
              clear.setAttribute('aria-label',clear.title)
              insertTrustedHtml(clear,'afterbegin',ICON_TRASH)
              clear.addEventListener('click',()=>{cancelMediaTasks(tasks,syncLoading);retainControlFocus(wrapper,()=>context.updateData(current=>({...current,images:[]})))},{signal:viewController.signal})
              mainView.appendChild(clear)
              for(const action of snapshot.actions){
                const button=document.createElement('button')
                button.type='button'
                button.className=CSS.actionBtn+' oe-plugin-action'
                if(action.icon)insertTrustedHtml(button,'afterbegin',action.icon)
                button.append(document.createTextNode(action.label))
                button.addEventListener('click',()=>{showSources(false);void runAction(action)},{signal:viewSignal})
                sourceView.appendChild(button)
              }
              sourceView.appendChild(url)
              actions.append(mainView,sourceView)
            }
            preloadEditors()
          }

          wrapper.addEventListener('dragover',event=>{
            if(readOnly||!event.dataTransfer?.types.includes('Files'))return
            // A foreign file drag supersedes any previous image reorder even
            // when caption projection retained its source and no dragend ran.
            if(dragId)clearDrag()
            event.preventDefault()
            if(event.dataTransfer)event.dataTransfer.dropEffect='copy'
          },{signal:context.signal})
          wrapper.addEventListener('drop',event=>{
            if(readOnly||!event.dataTransfer?.files.length)return
            if(dragId)clearDrag()
            event.preventDefault();event.stopPropagation()
            void resolveFiles([...event.dataTransfer.files])
          },{signal:context.signal})

          project(data)

          return {
            element:wrapper,
            read:()=>({
              ...cloneData(data),
              images:data.images.map(image=>({
                ...image,
                caption:captionFields.get(image.id)?.caption.innerHTML.trim()??image.caption,
              })),
            }),
            update(next){
              if(dead)return
              // Core projects changed canonical captions into these exact
              // rich fields. Preserve their hosts and the untouched siblings
              // while media identities and the surrounding view stay stable.
              const sameImages=next.images.length===data.images.length
                &&next.images.every((image,index)=>{
                  const projected=data.images[index]
                  return image.id===projected.id&&image.url===projected.url
                })
              const sameOptions=JSON.stringify(next.options)===JSON.stringify(data.options)
              const sameLayout=next.layout===data.layout
              if(!applyingSettings)drawer?.close()
              if(sameImages&&sameOptions&&sameLayout){
                data=cloneData(next)
                wrapper.style.cssText=''
                for(const [key,value] of Object.entries(data.styles)){
                  if(key in wrapper.style)Object.assign(wrapper.style,{[key]:value})
                }
                /** @type {HTMLDivElement | null} */
                const grid=wrapper.querySelector('.'+CSS.grid)
                if(grid){
                  grid.style.gap=data.styles.gap??''
                  grid.style.height=data.styles.height??''
                  for(const slot of grid.children){
                    if(slot.classList.contains(CSS.slotFilled)){
                      /** @type {HTMLDivElement} */ (slot).style.borderRadius=data.styles.borderRadius??''
                    }
                  }
                }
                return
              }
              project(next)
            },
            editableFields:()=>Object.freeze(data.images.flatMap(image=>{
              const element=captionFields.get(image.id)?.caption
              return element?[Object.freeze({
                key:'image:'+image.id+':caption',
                element,
                mode:/** @type {'rich-text'} */('rich-text'),
              })]:[]
            })),
            afterProjection(field){
              const id=field.key.slice('image:'.length,-':caption'.length)
              const view=captionFields.get(id)
              if(!view||field.key!=='image:'+view.id+':caption'||field.element!==view.caption||field.mode!=='rich-text')return
              updateAlternativeText(view)
            },
            setReadOnly(value){
              readOnly=value
              if(readOnly){
                drawer?.close()
                closeFileInputs(context.signal)
                closeSourceEditor(wrapper)
              }
              // A native source edit may have advanced canonical data without
              // updating this instance's cached model to preserve the caret.
              project(context.getData())
            },
            focus(target){
              if(dead||readOnly)return
              const id=target?.fieldKey?.match(/^image:(.+):caption$/)?.[1]??data.images[0]?.id
              ;(captionFields.get(id)?.caption??wrapper)?.focus()
            },
            destroy(){dead=true;drawer?.close();viewController?.abort();cancelMediaTasks(tasks,syncLoading);captionFields.clear()},
          }
        },
        destroy(){destroyed=true},
      }
    },
  })
}

/** @param {Readonly<GalleryData>} data */
function cloneData(data){
  return {
    images:data.images.map(image=>({...image})),
    layout:data.layout,
    styles:{...data.styles},
    options:{...data.options},
  }
}
