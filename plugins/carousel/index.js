// @ts-check
import { snapshotConfigRecords } from '../shared/configRecords.js'
import {
  READ_ONLY_INTERACTIVE_ATTRIBUTE,
  setSafeUrlAttribute,
  setSanitizedHtml,
} from '../../plugin-kit/index.js'
import { insertTrustedHtml } from '../../shared/sanitize/sanitizeHtml.js'
import { carouselDataSchema } from '../../shared/blockSchemas/carousel.js'
import { snapshotCarouselRuntimePresets } from '../../shared/carouselRuntimePresets.js'
import { cloneEditorData } from '../../shared/cloneEditorData.js'
import { createTextSelectionSlice } from '../shared/textSelectionSlice.js'
import { createTextClipboardSlice } from '../shared/textClipboardSlice.js'
import { retainControlFocus } from '../shared/retainControlFocus.js'
import { createObjectUrlLedger } from '../shared/objectUrlLedger.js'
import { beginMediaTask, cancelMediaTasks, finishMediaTask } from '../shared/cancelMediaTasks.js'
import { sanitizeMediaUrl } from '../../shared/sanitize/sanitizeUrl.js'
import { escapeHtml, sanitizeRawHtml } from '../../shared/sanitize/index.js'
import { mountEmbeddedHtml } from '../../shared/embeddedHtml.js'
import { closeFileInputs, triggerFileInput } from '../shared/fileInput.js'
import { closeSourceEditor, openSourceEditor, preloadSourceEditor } from '../shared/sourceEditor.js'
import { createMediaDropzone } from '../shared/mediaDropzone.js'
import { createSettingsDrawer } from '../shared/settingsDrawer.js'
import { ICON, ICON_SETTINGS, ICON_REPLACE, ICON_CHEVRON, ICON_BACK, ICON_UPLOAD, ICON_URL, ICON_CODE, ICON_TRASH, ICON_PREVIOUS, ICON_NEXT } from './icons.js'

/** @import { BlockPluginDefinition, ConversionCapability, DataTask, PasteCapability, SettingsPanelContext } from '../../plugin-kit/types.js' */
/** @import { CarouselData } from '../../shared/blockDataTypes.js' */

const settingsStyles=new URL('./calyth-settings.css',import.meta.url).href
const editorStyles=new URL('./carousel.css',import.meta.url).href
const sourceEditorStyles=new URL('../shared/sourceEditor.css',import.meta.url).href

/**
 * @typedef {import('../../shared/blockDataTypes.js').CarouselSlide} Slide
 * @typedef {(file:File,context:{signal:AbortSignal})=>Promise<{url:string,poster?:string}>} UploadFn
 * @typedef {{label:string,icon?:string,handler:(context:{signal:AbortSignal})=>Promise<Slide[]|null>}} SourceAction
 */

/** @param {File} file */
function carouselFileType(file){
  const type=String(file?.type||'').toLowerCase()
  if(type.startsWith('image/'))return 'image'
  if(type.startsWith('video/'))return 'video'
  const name=String(file?.name||'')
  if(!type&&/\.(?:avif|bmp|gif|jpe?g|png|svg|webp)$/i.test(name))return 'image'
  if(!type&&/\.(?:m4v|mov|mp4|ogg|ogv|webm)$/i.test(name))return 'video'
  return null
}

/** @param {File} file @param {AbortSignal} signal @param {Document} ownerDocument */
async function readCarouselDataUrl(file,signal,ownerDocument){
  if(signal.aborted)throw signal.reason??new Error('Aborted')
  const {readDataUrl}=await import('./readDataUrl.js')
  return readDataUrl(file,signal,ownerDocument)
}

/** @param {string} key @param {string} fallback */
function carouselLabel(key,fallback){
  return Object.freeze({key,fallback})
}

/** @param {SettingsPanelContext<CarouselData>} context
 * @param {import('./settings.js').CarouselSettingsOptions} options */
function loadCarouselSettings(context,options){
  const pending=context.ownerDocument.createElement('div')
  pending.setAttribute('aria-busy','true')
  pending.textContent=context.t({key:'loadingSettings',fallback:'Loading settings…'})
  const isCurrent=()=>!options.signal?.aborted&&pending.isConnected
  void import('./settings.js').then(({renderCarouselSettings})=>{
    if(!isCurrent())return
    const form=renderCarouselSettings(context,options)
    if(!isCurrent())return
    pending.replaceWith(form)
  }).catch(()=>{
    if(!isCurrent())return
    pending.removeAttribute('aria-busy')
    pending.setAttribute('role','alert')
    pending.textContent=context.t({key:'settingsLoadError',fallback:'Could not load settings.'})
  })
  return pending
}

/**
 * Create an immutable mixed-media Carousel block definition with optional upload and custom source actions.
 * @param {{uploadFile?:UploadFn,actions?:SourceAction[],injectStyles?:boolean,css?:string,
 *   runtimePresets?:import('../../renderer/carouselTypes.js').CarouselRendererConfig['runtimePresets']}} [config]
 * @returns {import('../../plugin-kit/types').BlockPluginDefinition<any>}
 */
export function createCarouselPlugin(config={}){
  if(!config||typeof config!=='object'||Array.isArray(config))throw new TypeError('Carousel configuration must be an object')
  const captured = { ...config }
  const runtimePresets=snapshotCarouselRuntimePresets(captured.runtimePresets)
  const snapshot = Object.freeze({...captured,actions:snapshotConfigRecords(captured.actions, 'actions'),runtimePresets})
  const styles=[]
  if(snapshot.injectStyles!==false)styles.push(settingsStyles,editorStyles,sourceEditorStyles)
  if(snapshot.css)styles.push(snapshot.css)

  const capabilities=Object.freeze({
    selectionSlice:createTextSelectionSlice(carouselDataSchema),
    clipboard:createTextClipboardSlice(carouselDataSchema),
    empty:Object.freeze({isEmpty:(/** @type {Readonly<CarouselData>} */ data)=>data.slides.length===0}),
    conversion:Object.freeze(/** @satisfies {ConversionCapability<CarouselData>} */ ({
      selectionMode:'single',
      export:data=>({kind:'rich-text',data:{text:data.slides.map(slide=>slide.caption||escapeHtml(slide.alt||'')).filter(Boolean).join('<br>')}}),
      // Captions can be exported, but text cannot create media assets.
      canImport:()=>false,
      import(){return carouselDataSchema.createDefault()},
    })),
    paste:Object.freeze(/** @satisfies {PasteCapability<CarouselData>} */ ({
      accepts(input){
        return input.kind==='file'&&carouselFileType(input.file)!==null
      },
      async resolve(input,context){
        if(input.kind!=='file')return null
        const type=carouselFileType(input.file)
        if(!type)return null
        if(context.signal.aborted)throw context.signal.reason??new Error('Aborted')
        let src=''
        let poster=''
        if(snapshot.uploadFile){
          const result=await snapshot.uploadFile(input.file,{signal:context.signal})
          if(context.signal.aborted)return null
          src=sanitizeMediaUrl(result?.url||'')
          if(context.signal.aborted)return null
          poster=sanitizeMediaUrl(result?.poster||'')
        }else if(type==='image'){
          src=sanitizeMediaUrl(String(await readCarouselDataUrl(input.file,context.signal,context.ownerDocument)))
        }else{
          // Local video data: URLs are deliberately forbidden by the media
          // policy. Use a host-owned blob resource so canceled/failed Paste
          // revokes it, while committed Undo/Redo can still display the file.
          src=sanitizeMediaUrl(context.createObjectURL(input.file))
        }
        if(context.signal.aborted||!src)return null
        return {
          kind:/** @type {'block'} */('block'),
          data:{
            ...carouselDataSchema.createDefault(),
            slides:[{
              id:context.createId('slide'),
              type,
              src,
              ...(type==='video'&&poster?{poster}:{}),
              alt:input.file.name||'',
              caption:'',
            }],
          },
        }
      },
    })),
  })

  return Object.freeze(/** @satisfies {BlockPluginDefinition<CarouselData>} */ ({
    type:'carousel',
    label:Object.freeze({key:'title',fallback:'Carousel'}),
    icon:ICON,
    styles:Object.freeze(styles),
    schema:carouselDataSchema,
    capabilities,
    setup(runtimeContext){
      let destroyed=false
      const objectUrls=createObjectUrlLedger(runtimeContext.adoptObjectURL)
      return {
        create(initial,context){
          if(destroyed)throw new Error('Carousel runtime is destroyed')
          const document=context.ownerDocument
          const wrapper=document.createElement('div')
          wrapper.className='oe-carousel-block'
          wrapper.contentEditable='false'
          wrapper.tabIndex=-1

          let data=cloneEditorData(initial)
          let readOnly=context.isReadOnly()
          let dead=false
          const preloadEditors=()=>{if(!readOnly)preloadSourceEditor(wrapper,context.signal,['url','html'])}
          let activeIndex=0
          /** @type {string | null} */
          let pendingAddedSlideId=null
          /** @type {string | null} */
          let settingsSlideId=null
          /** @type {Set<DataTask<CarouselData>>} */
          const tasks=new Set()
          /** @type {ReturnType<typeof setTimeout> | null} */
          let autoplayTimer=null
          let autoplayGeneration=0
          /** @type {AbortController | null} */
          let viewController=null
          /** @type {HTMLDivElement | null} */
          let actions=null
          /** @type {AbortController | null} */
          let actionsController=null
          /** @type {ReturnType<typeof createSettingsDrawer> | null} */
          let settingsDrawer=null
          /** @type {AbortSignal | null} */
          let basicSettingsSignal=null
          /** @type {Map<string, HTMLDivElement>} */
          const captionFields=new Map()

          const activeElement=()=> /** @type {Document|ShadowRoot} */ (wrapper.getRootNode()).activeElement??document.activeElement
          const hasProtectedFocus=()=>{
            const focused=activeElement()
            return wrapper.contains(focused)&&Boolean(focused?.closest?.(
              'input,textarea,select,[contenteditable="true"],video,audio,iframe,.oe-source-editor'
            ))
          }
          const canAutoplay=()=>!dead&&!context.signal.aborted&&data.slides.length>1
            &&data.options.autoplay&&!settingsDrawer
            &&(data.options.loop||activeIndex<data.slides.length-1)
            &&!hasProtectedFocus()
          const clearAutoplay=()=>{
            autoplayGeneration++
            const timer=autoplayTimer
            autoplayTimer=null
            if(timer!==null)(document.defaultView??globalThis).clearTimeout(timer)
          }
          const scheduleAutoplay=()=>{
            clearAutoplay()
            if(!canAutoplay())return
            const generation=autoplayGeneration
            const delay=Math.max(250,Number(data.options.autoplayDelay)||3000)
            autoplayTimer=(document.defaultView??globalThis).setTimeout(()=>{
              if(generation!==autoplayGeneration)return
              autoplayTimer=null
              // Focus can change after the timer is scheduled. Never replace
              // the focused caption, media control or authoring interface.
              if(!canAutoplay())return
              try{context.getData()}catch{return}
              activate(activeIndex+1)
            },delay)
          }
          /** @param {number} index */
          const activate=index=>{
            if(data.slides.length===0){activeIndex=0;return}
            const nextIndex=data.options.loop
              ?(index+data.slides.length)%data.slides.length
              :Math.max(0,Math.min(index,data.slides.length-1))
            // A non-looping last slide or a click on the active dot must not
            // recreate media, captions and settings for the same slide.
            if(nextIndex===activeIndex){scheduleAutoplay();return}
            settingsSlideId=null
            const focused=activeElement()
            const chromeFocused=wrapper.contains(focused)&&!focused?.closest?.('input,textarea,select,[contenteditable="true"]')
            activeIndex=nextIndex
            project()
            if(chromeFocused)wrapper.focus({preventScroll:true})
          }
          /** @param {CarouselData} next */
          const updateData=next=>context.updateData(()=>next)

          /** @param {Slide} slide */
          const normalizeSlide=slide=>{
            try{
              const {id,...fields}=slide
              const withId={
                ...fields,
                id:typeof id==='string'&&id?id:context.createId('slide'),
              }
              const candidate=withId.type==='html'
                ? {...withId,html:sanitizeRawHtml(String(withId.html??''),document).trim()}
                : withId
              if(candidate.type==='html'&&!candidate.html)return null
              const encoded=carouselDataSchema.encode({...carouselDataSchema.createDefault(),slides:[candidate]}).data.slides[0]
              return encoded??null
            }catch{return null}
          }

          /** @param {readonly Slide[]} slides @param {DataTask<CarouselData> | null} [task] */
          const addSlides=(slides,task=null)=>{
            if(destroyed||dead||readOnly||slides.length===0)return false
            /** @param {Readonly<CarouselData>} current */
            const producer=current=>{
              const valid=slides.flatMap(slide=>{
                const normalized=normalizeSlide(slide)
                return normalized?[normalized]:[]
              })
              if(!valid.length)return current
              pendingAddedSlideId=valid[0].id
              return {...current,slides:[...current.slides,...valid]}
            }
            return retainControlFocus(wrapper,()=>{
              try{
                if(task)return task.commit(producer)
                context.updateData(producer)
                return true
              }finally{pendingAddedSlideId=null}
            })
          }


          /** @param {readonly File[]} files */
          const resolveFiles=async files=>{
            if(destroyed||readOnly||dead)return
            const task=beginMediaTask(context,tasks)
            if(!task)return
            /** @type {Slide[]} */
            const slides=[]
            const createdObjectUrls=[]
            let committed=false
            try{
              for(const file of files){
                if(destroyed||dead||task.signal.aborted)break
                const type=carouselFileType(file)
                if(!type)continue
                try{
                  let src=''
                  let poster=''
                  if(snapshot.uploadFile){
                    const result=await snapshot.uploadFile(file,{signal:task.signal})
                    if(destroyed||dead||task.signal.aborted)break
                    src=sanitizeMediaUrl(result?.url||'')
                    if(destroyed||dead||task.signal.aborted)break
                    poster=sanitizeMediaUrl(result?.poster||'')
                  }else if(type==='image'){
                    src=sanitizeMediaUrl(String(await readCarouselDataUrl(file,task.signal,document)))
                  }else{
                    const URLCtor=document.defaultView?.URL??URL
                    src=objectUrls.create(URLCtor,file)
                    if(!src)break
                    createdObjectUrls.push(src)
                    if(destroyed||dead||task.signal.aborted)break
                  }
                  if(src)slides.push({
                    id:'',
                    type,
                    src,
                    ...(poster?{poster}:{}),
                    alt:file.name||'',
                    caption:'',
                  })
                }catch(error){
                  if(!task.signal.aborted)console.warn('[Carousel] File resolution failed',error)
                }
              }
              committed=!destroyed&&!dead&&!task.signal.aborted&&addSlides(slides,task)
            }catch(error){
              // A failed canonical commit is not an owned media resource.
              // Catch here: drop handlers intentionally invoke this async
              // operation without awaiting its Promise.
              if(!task.signal.aborted)console.warn('[Carousel] File batch failed',error)
            }finally{
              for(const url of createdObjectUrls){
                if(committed)objectUrls.commit(url)
                else objectUrls.release(url)
              }
              finishMediaTask(tasks,task)
            }
          }

          const chooseFiles=()=>{
            if(readOnly)return
            triggerFileInput({
              ownerDocument:document,
              accept:'image/*,video/*',
              multiple:true,
              signal:context.signal,
              onFiles:files=>void resolveFiles([...files]),
            })
          }

          /** @param {'url' | 'html'} kind */
          const addSource=kind=>{
            if(readOnly)return
            const html=kind==='html'
            openSourceEditor({
              wrapper,
              signal:context.signal,
              kind,
              title:html?runtimeContext.t('htmlEditorTitle','Insert HTML slide'):runtimeContext.t('urlEditorTitle','Insert media by URL'),
              label:html?runtimeContext.t('htmlEditorLabel','HTML'):runtimeContext.t('urlEditorLabel','Media URL'),
              placeholder:html?'<div>...</div>':'https://',
              submitText:runtimeContext.t('insert','Insert'),
              cancelText:runtimeContext.t('cancel','Cancel'),
              invalidText:html?runtimeContext.t('invalidHtml','Invalid HTML'):runtimeContext.t('invalidUrl','Invalid media URL'),
              normalize:html?value=>sanitizeRawHtml(value,document):sanitizeMediaUrl,
              onSubmit(value){
                const mediaType=/\.(?:m4v|mov|mp4|ogg|ogv|webm)(?:[?#]|$)/i.test(value)?'video':'image'
                return addSlides([html
                  ? {id:'',type:'html',html:value,caption:''}
                  : {id:'',type:mediaType,src:value,alt:'',caption:''}])
              },
            })
          }
          const addUrl=()=>addSource('url')
          const addHtml=()=>addSource('html')

          /** @param {Readonly<SourceAction>} action */
          const runAction=async action=>{
            if(readOnly||dead)return
            const task=beginMediaTask(context,tasks)
            if(!task)return
            try{
              const result=await action.handler({signal:task.signal})
              if(!task.signal.aborted&&Array.isArray(result))addSlides(result,task)
            }catch(error){
              if(!task.signal.aborted)console.warn('[Carousel] Source action failed',error)
            }finally{
              finishMediaTask(tasks,task)
            }
          }

          /** @param {Slide} slide @param {HTMLElement} stage @param {AbortSignal} signal */
          const renderMedia=(slide,stage,signal)=>{
            const media=document.createElement('div')
            media.className='oe-carousel-block__media'
            if(slide.type==='image'){
              const image=document.createElement('img')
              setSafeUrlAttribute(image,'src',slide.src||'','media')
              image.alt=slide.alt||''
              media.appendChild(image)
            }else if(slide.type==='video'){
              const video=document.createElement('video')
              video.controls=true
              video.preload='metadata'
              setSafeUrlAttribute(video,'src',slide.src||'','media')
              if(slide.poster)setSafeUrlAttribute(video,'poster',slide.poster,'media')
              media.appendChild(video)
            }else{
              const html=document.createElement('div')
              html.className='oe-carousel-block__html'
              mountEmbeddedHtml(html,slide.html||'',{
                contentStyles:runtimeContext.contentStyles,
                title:runtimeContext.t('htmlContent','HTML slide'),
                signal,
              })
              media.appendChild(html)
            }
            stage.appendChild(media)
          }

          const project=(keepActions=false)=>{
            viewController?.abort()
            const Ctor=document.defaultView?.AbortController??AbortController
            viewController=new Ctor()
            const viewSignal=viewController.signal
            clearAutoplay()
            captionFields.clear()
            if(keepActions&&actions?.parentNode===wrapper){
              for(const child of [...wrapper.childNodes]){
                if(child!==actions&&child!==settingsDrawer?.element)child.remove()
              }
            }else{
              actionsController?.abort()
              actionsController=null
              actions=null
              wrapper.replaceChildren()
            }
            wrapper.classList.toggle('oe-carousel-block--filled',data.slides.length>0)

            const actionSignal=()=>{
              actionsController??=new Ctor()
              return actionsController.signal
            }
            /** @param {string} label @param {() => void} [onClick] @param {string} [icon] */
            const actionButton=(label,onClick,icon)=>{
              const button=document.createElement('button')
              button.type='button'
              button.className='oe-carousel-block__action-btn'
              if(icon)insertTrustedHtml(button,'afterbegin',icon)
              button.append(document.createTextNode(label))
              if(onClick)button.addEventListener('click',onClick,{signal:actionSignal()})
              return button
            }
            /** @param {HTMLElement} actions */
            const appendSettings=actions=>{
              const signal=actionSignal()
              const settings=actionButton(runtimeContext.t('settings','Settings'),undefined,ICON_SETTINGS)
              settings.classList.add('oe-carousel-block__settings-toggle','oe-action-btn--quiet')
              settings.setAttribute('aria-haspopup','dialog')
              settings.setAttribute('aria-expanded','false')
              settings.addEventListener('mousedown',event=>event.preventDefault(),{signal})
              settings.addEventListener('click',()=>{
                if(settingsDrawer&&!settingsDrawer.signal.aborted){settingsDrawer.close();return}
                const drawer=createSettingsDrawer({
                  wrapper,trigger:settings,signal,
                  title:runtimeContext.t('settingsTitle','Carousel settings'),
                  closeLabel:runtimeContext.t('closeSettings','Close settings'),
                  onClose(){
                    if(settingsDrawer!==drawer)return
                    settingsDrawer=null
                    if(!signal.aborted)scheduleAutoplay()
                  },
                })
                settingsDrawer=drawer
                /** @type {SettingsPanelContext<CarouselData>['updateData']} */
                const updateBasicData=producer=>{
                  try{
                    context.updateData(current=>{
                      const next=producer(current)
                      if(next!==current&&!drawer.signal.aborted)basicSettingsSignal=drawer.signal
                      return next
                    })
                  }finally{
                    if(basicSettingsSignal===drawer.signal)basicSettingsSignal=null
                  }
                }
                drawer.content.appendChild(loadCarouselSettings({
                  ownerDocument:document,
                  getData:()=>context.getData(),
                  t:label=>runtimeContext.t(label.key,label.fallback),
                  updateData:producer=>context.updateData(producer),
                },{
                  initialSlideId:settingsSlideId??data.slides[activeIndex]?.id,onSlideSelected:id=>{settingsSlideId=id},
                  runtimePresets,signal:drawer.signal,focusOwner:wrapper,basicFocusOwner:drawer.dialog,updateBasicData,
                  preview:{
                    contentStyles:runtimeContext.contentStyles,t:runtimeContext.t,
                    injectStyles:runtimeContext.injectStyles!==false&&snapshot.injectStyles!==false,
                  },
                }))
                clearAutoplay()
                drawer.open()
              },{signal})
              actions.appendChild(settings)
            }

            if(data.slides.length===0){
              const empty=createMediaDropzone({ownerDocument:document,prefix:'oe-carousel-block',icon:ICON,
                uploadText:runtimeContext.t('upload','Upload'),afterText:runtimeContext.t('dropzoneText','images or videos from your device or drag and drop them here'),
                urlPrefix:runtimeContext.t('dropzoneUrlPrefix','or'),emptyText:runtimeContext.t('emptyReadonly','No slides'),readOnly,signal:viewSignal,
                onUpload:chooseFiles,inlineActions:[
                  {label:runtimeContext.t('dropzoneUrl','insert by URL'),onSelect:addUrl},
                  {label:runtimeContext.t('dropzoneHtml','insert HTML'),onSelect:addHtml},
                ],
                actions:snapshot.actions.map(action=>({...action,onSelect:()=>void runAction(action)})),
              })
              empty.classList.add('oe-carousel-block__empty')
              wrapper.insertBefore(empty,actions)
              if(!readOnly&&!actions){
                actions=document.createElement('div')
                actions.className='oe-carousel-block__actions'
                appendSettings(actions)
                wrapper.appendChild(actions)
              }
              preloadEditors()
              return
            }

            activeIndex=Math.max(0,Math.min(activeIndex,data.slides.length-1))
            const slide=data.slides[activeIndex]
            const stage=document.createElement('div')
            stage.className='oe-carousel-block__stage'
            if(data.options.aspectRatio&&data.options.aspectRatio!=='auto')stage.style.aspectRatio=data.options.aspectRatio
            renderMedia(slide,stage,viewSignal)
            const counter=document.createElement('span')
            counter.className='oe-carousel-block__counter'
            counter.setAttribute('aria-live','polite')
            counter.textContent=`${activeIndex+1} / ${data.slides.length}`
            stage.appendChild(counter)

            const caption=document.createElement('div')
            caption.className='oe-carousel-block__caption'
            caption.contentEditable=readOnly?'false':'true'
            caption.dataset.slideId=slide.id
            caption.setAttribute('data-oe-document-input','text')
            if(slide.caption)setSanitizedHtml(caption,slide.caption)
            captionFields.set(slide.id,caption)
            stage.appendChild(caption)

            if(data.options.navigation&&data.slides.length>1){
              for(const step of [-1,1]){
                const previous=step<0
                const button=document.createElement('button')
                button.type='button'
                button.className=previous
                  ? 'oe-carousel-block__nav oe-carousel-block__nav--prev oe-carousel-block__nav--previous'
                  : 'oe-carousel-block__nav oe-carousel-block__nav--next'
                button.setAttribute(READ_ONLY_INTERACTIVE_ATTRIBUTE,'')
                button.setAttribute('aria-label',previous?runtimeContext.t('previous','Previous slide'):runtimeContext.t('next','Next slide'))
                button.disabled=!data.options.loop&&activeIndex===(previous?0:data.slides.length-1)
                insertTrustedHtml(button,'afterbegin',previous?ICON_PREVIOUS:ICON_NEXT)
                button.querySelector('svg')?.setAttribute('aria-hidden','true')
                button.addEventListener('click',()=>activate(activeIndex+step),{signal:viewSignal})
                stage.appendChild(button)
              }
            }

            if(data.options.pagination&&data.slides.length>1){
              const dots=document.createElement('div')
              dots.className='oe-carousel-block__dots'
              data.slides.forEach((item,index)=>{
                const dot=document.createElement('button')
                dot.type='button'
                dot.setAttribute(READ_ONLY_INTERACTIVE_ATTRIBUTE,'')
                dot.className='oe-carousel-block__dot'
                dot.classList.toggle('oe-carousel-block__dot--active',index===activeIndex)
                dot.setAttribute('aria-label',runtimeContext.t('goToSlide','Go to slide {index}').replace('{index}',String(index+1)))
                dot.setAttribute('aria-current',String(index===activeIndex))
                dot.addEventListener('click',()=>activate(index),{signal:viewSignal})
                dots.appendChild(dot)
              })
              stage.appendChild(dots)
            }
            wrapper.insertBefore(stage,actions)

            if(!readOnly&&!actions){
              actions=document.createElement('div')
              actions.className='oe-carousel-block__actions'
              const mainView=document.createElement('div')
              mainView.className='oe-carousel-block__actions-view'
              const sourceView=document.createElement('div')
              sourceView.className='oe-carousel-block__actions-view'
              sourceView.hidden=true
              /** @param {boolean} open */
              const showSources=open=>{mainView.hidden=open;sourceView.hidden=!open}
              /** @param {string} label @param {string | undefined} icon @param {(() => void) | null} callback */
              const sourceButton=(label,icon,callback)=>actionButton(label,()=>{
                showSources(false)
                add.focus({preventScroll:true})
                callback?.()
              },icon)
              sourceView.append(
                sourceButton(runtimeContext.t('back','Back'),ICON_BACK,null),
                sourceButton(runtimeContext.t('upload','Upload'),ICON_UPLOAD,chooseFiles),
              )
              appendSettings(mainView)
              const add=actionButton(runtimeContext.t('add','Add'),()=>{
                settingsDrawer?.close(false)
                showSources(true)
                sourceView.querySelector('button')?.focus({preventScroll:true})
              },ICON_REPLACE)
              insertTrustedHtml(add,'beforeend',ICON_CHEVRON)
              const remove=actionButton(runtimeContext.t('remove','Delete'),()=>{
                const id=slide.id
                if(data.slides.length===1)cancelMediaTasks(tasks)
                if(context.isReadOnly())return
                retainControlFocus(wrapper,()=>context.updateData(current=>({...current,slides:current.slides.filter(item=>item.id!==id)})))
              },ICON_TRASH)
              remove.setAttribute('aria-label',runtimeContext.t('removeSlide','Delete slide'))
              remove.classList.add('oe-carousel-block__action-btn--danger')
              for(const action of snapshot.actions){
                sourceView.appendChild(sourceButton(action.label,action.icon,()=>void runAction(action)))
              }
              sourceView.append(sourceButton('URL',ICON_URL,addUrl),sourceButton('HTML',ICON_CODE,addHtml))
              mainView.append(add,remove)
              actions.append(mainView,sourceView)
              wrapper.appendChild(actions)
            }

            if(data.options.thumbnails&&data.slides.length>1){
              const thumbs=document.createElement('div')
              thumbs.className='oe-carousel-block__thumbnails'
              data.slides.forEach((item,index)=>{
                const button=document.createElement('button')
                button.type='button'
                button.setAttribute(READ_ONLY_INTERACTIVE_ATTRIBUTE,'')
                button.className='oe-carousel-block__thumbnail'
                button.classList.toggle('oe-carousel-block__thumbnail--active',index===activeIndex)
                button.setAttribute('aria-label',runtimeContext.t('goToSlide','Go to slide {index}').replace('{index}',String(index+1)))
                button.setAttribute('aria-current',String(index===activeIndex))
                const imageUrl=item.thumb||(item.type==='image'?item.src:item.type==='video'?item.poster:'')
                if(imageUrl){
                  const image=document.createElement('img')
                  image.alt=item.alt||''
                  image.draggable=false
                  setSafeUrlAttribute(image,'src',imageUrl,'media')
                  button.appendChild(image)
                }else button.textContent=item.type==='html'?runtimeContext.t('html','HTML'):runtimeContext.t('video','Video slide')
                button.addEventListener('click',()=>activate(index),{signal:viewSignal})
                thumbs.appendChild(button)
              })
              stage.appendChild(thumbs)
            }
            scheduleAutoplay()
            preloadEditors()
          }

          // Moving from a caption to a navigation or settings button may resume
          // playback; the Settings drawer independently suspends it while open.
          wrapper.addEventListener('focusin',scheduleAutoplay,{signal:context.signal})
          wrapper.addEventListener('focusout',()=>{
            // Focusout precedes the final activeElement in some browsers.
            queueMicrotask(()=>{if(!dead&&!context.signal.aborted)scheduleAutoplay()})
          },{signal:context.signal})
          context.signal.addEventListener('abort',clearAutoplay,{once:true})

          wrapper.addEventListener('dragover',event=>{
            // The browser exposes file types during dragover and the files only at drop.
            if(readOnly||!event.dataTransfer?.types.includes('Files'))return
            event.preventDefault()
            event.dataTransfer.dropEffect='copy'
          },{signal:context.signal})
          wrapper.addEventListener('drop',event=>{
            if(readOnly||!event.dataTransfer?.files.length)return
            event.preventDefault()
            const files=[...event.dataTransfer.files].filter(file=>carouselFileType(file))
            if(files.length)void resolveFiles(files)
          },{signal:context.signal})

          project()

          return {
            element:wrapper,
            read(){
              const snapshot=cloneEditorData(data)
              for(const slide of snapshot.slides){
                const field=captionFields.get(slide.id)
                if(field)slide.caption=field.innerHTML.trim()
              }
              return snapshot
            },
            update(next, previousCanonical){
              // Select an added slide in its canonical projection, before
              // committed listeners can make a newer navigation choice.
              const activeId=pendingAddedSlideId??data.slides[activeIndex]?.id
              const keepActions=basicSettingsSignal!==null&&!basicSettingsSignal.aborted
                &&next.slides.length===data.slides.length
                &&(!activeId||next.slides.some(slide=>slide.id===activeId))
              // Only the projection of this basic settings update may retain its actions.
              basicSettingsSignal=null
              if(pendingAddedSlideId!==null)settingsSlideId=null
              pendingAddedSlideId=null
              // The locally projected active caption can be older than the
              // canonical text retained by a native editing transaction.
              // A real Undo/host reversion must not be mistaken for a no-op
              // merely because it equals that stale local text.
              const priorSlides=previousCanonical?.slides
              const unchangedActiveView=next.slides.length===data.slides.length
                &&JSON.stringify(next.options)===JSON.stringify(data.options)
                &&next.slides.every((slide,index)=>{
                  const projected=data.slides[index]
                  const canonical=priorSlides?.[index]
                  const priorCaption=canonical?.id===slide.id
                    ?canonical.caption:projected.caption
                  return slide.id===projected.id
                    &&slide.type===projected.type
                    &&slide.src===projected.src
                    &&slide.alt===projected.alt
                    &&slide.poster===projected.poster
                    &&slide.thumb===projected.thumb
                    &&slide.html===projected.html
                    &&(index!==activeIndex||slide.caption===priorCaption
                      ||slide.caption===captionFields.get(slide.id)?.innerHTML.trim())
                })
              data=cloneEditorData(next)
              if(unchangedActiveView){
                const picker=wrapper.querySelector('.oe-carousel-block__slide-select')
                if(picker){
                  for(const [index,option] of [...picker.querySelectorAll('option')].entries()){
                    const slide=data.slides[index]
                    option.textContent=`${index+1} · ${slide.caption||slide.alt||slide.type}`
                  }
                }
                return
              }
              const nextIndex=activeId?data.slides.findIndex(slide=>slide.id===activeId):-1
              activeIndex=nextIndex>=0?nextIndex:Math.min(activeIndex,Math.max(0,data.slides.length-1))
              project(keepActions)
            },
            editableFields:()=>Object.freeze([...captionFields].map(([id,element])=>Object.freeze({
              key:'slide:'+id+':caption',
              element,
              mode:/** @type {'rich-text'} */('rich-text'),
            }))),
            setReadOnly(value){
              readOnly=value
              if(value){
                closeFileInputs(context.signal)
                closeSourceEditor(wrapper)
              }
              // Do not repaint from the stale pre-native-input slide snapshot.
              data=cloneEditorData(context.getData())
              project()
            },
            focus(target){
              if(dead||readOnly)return
              const index=data.slides.findIndex(slide=>target?.fieldKey===`slide:${slide.id}:caption`)
              if(index>=0&&index!==activeIndex)activate(index)
              ;(captionFields.get(data.slides[activeIndex]?.id)??wrapper.querySelector('button'))?.focus()
            },
            destroy(){dead=true;viewController?.abort();actionsController?.abort();context.signal.removeEventListener('abort',clearAutoplay);clearAutoplay();cancelMediaTasks(tasks);captionFields.clear()},
          }
        },
        destroy(){
          destroyed=true
          objectUrls.destroy()
        },
      }
    },
  }))
}
