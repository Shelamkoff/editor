// @ts-check
import { mediaLabel } from '../../shared/mediaLabel.js'
import { escapeHtml } from '../../shared/sanitize/escapeHtml.js'
import { snapshotConfigRecords } from '../shared/configRecords.js'
import { setSanitizedHtml, setSafeUrlAttribute } from '../../plugin-kit/index.js'
import { insertTrustedHtml, setTrustedHtml } from '../../shared/sanitize/sanitizeHtml.js'
import { imageDataSchema } from '../../shared/blockSchemas/image.js'
import { isRichTextEmpty } from '../../shared/richTextEmpty.js'
import { retainControlFocus } from '../shared/retainControlFocus.js'
import { acceptsTextPayload, richTextFromPayload } from '../shared/textConversion.js'
import { createTextSelectionSlice } from '../shared/textSelectionSlice.js'
import { createTextClipboardSlice } from '../shared/textClipboardSlice.js'
import { sanitizeMediaUrl } from '../../shared/sanitize/sanitizeUrl.js'
import { closeFileInputs, isSupportedImageFile, triggerFileInput } from '../shared/fileInput.js'
import { closeSourceEditor, openSourceEditor, preloadSourceEditor } from '../shared/sourceEditor.js'
import { uploadImageFile } from './remoteUpload.js'
import { CSS } from './css.js'
import { ICON, ICON_SELECT, ICON_SETTINGS, ICON_REPLACE, ICON_TRASH, ICON_UPLOAD, ICON_URL, ICON_BACK, ICON_CHEVRON_RIGHT } from './icons.js'
import { createMediaDropzone } from '../shared/mediaDropzone.js'
import { createPluginLayer } from '../shared/layer.js'
import { createPluginPanelPositioner } from '../shared/positionPluginPanel.js'

/** @import { BlockPluginRuntime, BlockPluginRuntimeContext, ConversionCapability, DataTask, EmptyCapability, PasteCapability, SettingsPanelContext } from '../../plugin-kit/types.js' */
/** @import { ImageData as ImageBlockData } from '../../shared/blockDataTypes.js' */

const editorStyles=new URL('./image.css',import.meta.url).href
const sourceEditorStyles=new URL('../shared/sourceEditor.css',import.meta.url).href

/** @typedef {{url:string,alt?:string}} ImageSourceResult */
/** @typedef {(file:File,context:{signal:AbortSignal})=>Promise<ImageSourceResult>} ImageUpload */
/** @typedef {(context:{signal:AbortSignal})=>Promise<ImageSourceResult|null>} ImageSourceHandler */

/** Resolve local-file code only when the existing source task requests it.
 * @param {ImageUpload | undefined} uploadFile
 * @param {File} file
 * @param {(result:ImageSourceResult)=>void} onResolve
 * @param {AbortSignal} signal
 * @param {Document} ownerDocument
 * @returns {Promise<void>}
 */
async function resolveImageFile(uploadFile,file,onResolve,signal,ownerDocument){
  if(signal.aborted)return
  if(uploadFile)return uploadImageFile(uploadFile,file,onResolve,signal,ownerDocument)
  let module
  try{module=await import('./uploader.js')}
  catch{return}
  return new module.ImageUploader({}).handle(file,onResolve,signal,ownerDocument)
}


/** @param {string} key @param {string} fallback */
function imageLabel(key,fallback){return Object.freeze({key,fallback})}

/** @param {SettingsPanelContext<Required<ImageBlockData>>} context
 * @param {AbortSignal} signal
 * @param {HTMLElement} focusOwner
 */
function renderImageSettings(context,signal,focusOwner){
  const document=context.ownerDocument
  const root=document.createElement('div')
  root.className='oe-image__style-form'
  // The same form is regenerated during both settings changes and block
  // projection. Old inputs may no longer authorize canonical mutations.
  const AbortControllerCtor=document.defaultView?.AbortController??AbortController
  /** @type {AbortController | null} */
  let fieldsController=null
  signal.addEventListener('abort',()=>fieldsController?.abort(),{once:true})
  /** @type {typeof context.updateData} */
  const commit=producer=>{
    if(signal.aborted)return
    context.updateData(producer)
    if(!signal.aborted)render()
  }
  /** @param {string} label @param {HTMLElement} control */
  const row=(label,control)=>{
    const wrapper=document.createElement('label')
    wrapper.className='oe-image__style-label'
    const text=document.createElement('span')
    text.textContent=label
    wrapper.append(text,control)
    return wrapper
  }
  /** @param {string} title @param {HTMLElement[][]} rows */
  const group=(title,rows)=>{
    const element=document.createElement('div')
    element.className='oe-image__style-group'
    const heading=document.createElement('div')
    heading.className='oe-image__style-group-title'
    heading.textContent=title
    element.appendChild(heading)
    for(const fields of rows){
      const line=document.createElement('div')
      line.className='oe-image__style-row'
      line.append(...fields)
      element.appendChild(line)
    }
    return element
  }
  /** @param {HTMLInputElement | HTMLSelectElement} element @param {() => void} onChange */
  const listenChange=(element,onChange)=>{
    element.addEventListener('change',()=>retainControlFocus(focusOwner,onChange,element),
      {signal:fieldsController?.signal})
  }
  /** @typedef {{type?:string, placeholder?:string, disabled?:boolean}} StyleInputOptions */
  /**
   * @param {string} value
   * @param {(value: string, element: HTMLInputElement) => void} onChange
   * @param {StyleInputOptions} [options]
   */
  const input=(value,onChange,{type='text',placeholder='',disabled=false}={})=>{
    const element=document.createElement('input')
    element.type=type
    element.disabled=disabled
    element.className=type==='color'?'oe-image__style-color':'oe-image__style-input'
    element.value=value??''
    if(placeholder)element.placeholder=placeholder
    listenChange(element,()=>onChange(element.value,element))
    return element
  }
  /**
   * @param {string} value
   * @param {readonly string[]} values
   * @param {(value: string) => void} onChange
   */
  const select=(value,values,onChange)=>{
    const element=document.createElement('select')
    element.className='oe-image__style-input'
    for(const item of values){
      const option=document.createElement('option')
      option.value=item
      option.textContent=context.t(imageLabel('value.'+(item||'none'),item||'None'))
      option.selected=item===value
      element.appendChild(option)
    }
    listenChange(element,()=>onChange(element.value))
    return element
  }
  /** @param {boolean} checked @param {(checked: boolean) => void} onChange */
  const checkbox=(checked,onChange)=>{
    const element=document.createElement('input')
    element.type='checkbox'
    element.checked=checked
    element.className='oe-switch oe-image__switch'+(checked?' oe-image__switch--active':'')
    listenChange(element,()=>onChange(element.checked))
    return element
  }
  /** @param {string} key @param {string} value */
  const updateStyle=(key,value)=>commit(current=>{
    const styles={...current.styles}
    if(String(value).trim())styles[key]=String(value).trim()
    else delete styles[key]
    return {...current,styles}
  })

  const render=()=>{
    fieldsController?.abort()
    if(signal.aborted)return
    fieldsController=new AbortControllerCtor()
    const data=context.getData()
    const styles=data.styles??{}
    root.replaceChildren()

    /** @param {string} key @param {string} fallback */
    const text=(key,fallback)=>context.t(imageLabel(key,fallback))
    /**
     * @param {'expanded' | 'withBackground' | 'withBorder'} key
     * @param {string} label
     * @param {string} fallback
     */
    const toggle=(key,label,fallback)=>row(text(label,fallback),checkbox(data[key]===true,
      value=>commit(current=>({...current,[key]:value}))))
    /**
     * @param {string} key
     * @param {string} label
     * @param {string} fallback
     * @param {StyleInputOptions} [options]
     */
    const styleInput=(key,label,fallback,options)=>{
      const current=styles[key]??''
      const value=options?.type==='color'?(current||'#000000'):current
      return row(text(label,fallback),input(value,next=>updateStyle(key,next),options))
    }
    /**
     * @param {string} key
     * @param {string} label
     * @param {string} fallback
     * @param {readonly string[]} values
     */
    const styleSelect=(key,label,fallback,values)=>row(text(label,fallback),
      select(styles[key]??'',values,value=>updateStyle(key,value)))
    const widthOptions={disabled:data.expanded===true}
    const colorOptions={type:'color'}

    const toggles=document.createElement('div')
    toggles.className='oe-image__switch-row'
    toggles.append(
      toggle('expanded','expand','Expanded'),
      toggle('withBackground','background','Background'),
      toggle('withBorder','border','Border'),
    )
    root.appendChild(toggles)

    root.appendChild(group(text('dimensions','Dimensions'),[
      [styleInput('width','width','Width',widthOptions),styleInput('height','height','Height')],
      [styleInput('minWidth','minWidth','Min width',widthOptions),styleInput('minHeight','minHeight','Min height')],
      [styleInput('maxWidth','maxWidth','Max width',widthOptions),styleInput('maxHeight','maxHeight','Max height')],
    ]))

    root.appendChild(group(text('display','Display'),[
      [styleSelect('objectFit','fit','Fit',['','none','cover','contain','fill','scale-down'])],
      [styleInput('objectPosition','position','Position')],
      [styleInput('backgroundColor','color','Background color',colorOptions)],
      [styleSelect('borderStyle','border','Border style',['','none','solid','dashed'])],
      [styleInput('borderColor','color','Border color',colorOptions)],
      [styleInput('borderWidth','width','Border width')],
      [styleInput('borderRadius','radius','Border radius')],
    ]))
  }

  render()
  return root
}

/**
 * Create an immutable Image block definition with optional upload/source actions and stylesheet configuration.
 * @param {{uploadFile?:ImageUpload,actions?:Array<{icon?:string,label:string,handler:ImageSourceHandler}>,injectStyles?:boolean,css?:string}} [config]
 * @returns {import('../../plugin-kit/types').BlockPluginDefinition<any>}
 */
export function createImagePlugin(config={}){
  if(!config||typeof config!=='object'||Array.isArray(config))throw new TypeError('Image configuration must be an object')
  const captured = { ...config }
  const snapshot = Object.freeze({
    ...captured,
    actions:snapshotConfigRecords(captured.actions, 'actions'),
  })
  const styles=[]
  if(snapshot.injectStyles!==false)styles.push(editorStyles,sourceEditorStyles)
  if(snapshot.css)styles.push(snapshot.css)

  const capabilities=Object.freeze({
    selectionSlice:createTextSelectionSlice(imageDataSchema),
    clipboard:createTextClipboardSlice(imageDataSchema),
    empty:Object.freeze(/** @satisfies {EmptyCapability<Required<ImageBlockData>>} */ ({
      isEmpty:(data,context)=>!data.file.url&&isRichTextEmpty(data.caption,context),
    })),
    conversion:Object.freeze(/** @satisfies {ConversionCapability<Required<ImageBlockData>>} */ ({
      selectionMode:'single',
      export:data=>({kind:'rich-text',data:{text:data.caption}}),
      canImport:acceptsTextPayload,
      import(payload){
        return {...imageDataSchema.createDefault(),caption:richTextFromPayload(payload)}
      },
    })),
    paste:Object.freeze(/** @satisfies {PasteCapability<Required<ImageBlockData>>} */ ({
      accepts(input){
        if(input.kind==='file')return isSupportedImageFile(input.file)
        return input.kind==='text'&&/^https?:\/\/\S+\.(?:gif|jpe?g|png|svg|webp)(?:\?\S*)?$/i.test(input.text)
      },
      async resolve(input,context){
        if(input.kind==='text'){
          const url=sanitizeMediaUrl(input.text)
          return url?{kind:/** @type {'block'} */('block'),data:{...imageDataSchema.createDefault(),file:{url}}}:null
        }
        if(input.kind!=='file'||!isSupportedImageFile(input.file))return null
        const box={value:/** @type {ImageSourceResult|null} */(null)}
        await resolveImageFile(snapshot.uploadFile,input.file,value=>{box.value=value},context.signal,context.ownerDocument)
        const result=box.value
        if(context.signal.aborted||!result||!result.url)return null
        const alt=result.alt
        return {
          kind:/** @type {'block'} */('block'),
          data:{
            ...imageDataSchema.createDefault(),
            file:{url:result.url},
            caption:typeof alt==='string'?escapeHtml(alt):'',
          },
        }
      },
    })),
  })

  return Object.freeze({
    type:'image',
    label:Object.freeze({key:'title',fallback:'Image'}),
    icon:ICON,
    styles:Object.freeze(styles),
    schema:imageDataSchema,
    capabilities,
    /**
     * @param {BlockPluginRuntimeContext} runtimeContext
     * @returns {BlockPluginRuntime<Required<ImageBlockData>>}
     */
    setup(runtimeContext){
      let destroyed=false
      return {
        create(initial,context){
          if(destroyed)throw new Error('Image runtime is destroyed')
          const document=context.ownerDocument
          const wrapper=document.createElement('div')
          wrapper.className=CSS.wrapper
          wrapper.contentEditable='false'
          wrapper.tabIndex=-1

          const image=document.createElement('img')
          image.className=CSS.image
          const caption=document.createElement('div')
          caption.className=CSS.caption
          caption.dataset.placeholder=runtimeContext.t('caption','Caption')

          const empty=createMediaDropzone({ownerDocument:document,prefix:'oe-image',icon:ICON_SELECT,
            uploadText:runtimeContext.t('dropzoneUpload','Upload'),afterText:runtimeContext.t('dropzoneText','an image from your device or drag and drop it here'),
            urlPrefix:runtimeContext.t('dropzoneUrlPrefix','or'),emptyText:runtimeContext.t('emptyReadonly','No image'),readOnly:false,signal:context.signal,
            onUpload:()=>chooseFile(),inlineActions:[{label:runtimeContext.t('dropzoneUrl','Insert by URL'),onSelect:()=>openUrl()}],
            actions:snapshot.actions.map(action=>({...action,onSelect:()=>void runCustomAction(action)})),
          })
          const emptyReadonly=document.createElement('div')
          emptyReadonly.className=CSS.select
          emptyReadonly.textContent=runtimeContext.t('emptyReadonly','No image')

          const controls=document.createElement('div')
          controls.className=CSS.actions
          const mainView=document.createElement('div')
          mainView.className=CSS.actionsView
          const sourceView=document.createElement('div')
          sourceView.className=CSS.actionsView
          sourceView.hidden=true
          /** @param {string} label @param {string} icon */
          const action=(label,icon)=>{
            const button=document.createElement('button')
            button.type='button';button.className=CSS.actionBtn
            setTrustedHtml(button,icon);button.append(document.createTextNode(label))
            button.addEventListener('mousedown',event=>event.preventDefault(),{signal:context.signal})
            return button
          }
          const dropdown=document.createElement('div')
          dropdown.className=CSS.dropdown
          const settings=action(runtimeContext.t('settings','Settings'),ICON_SETTINGS)
          settings.classList.add('oe-action-btn--quiet')
          settings.setAttribute('aria-haspopup','true');settings.setAttribute('aria-expanded','false')
          const panel=document.createElement('div')
          panel.className=CSS.dropdownPanel
          panel.setAttribute('role','group');panel.setAttribute('aria-label',runtimeContext.t('settings','Settings'))
          dropdown.append(settings,panel)
          const layer=createPluginLayer(wrapper,context.signal)
          const positioner=createPluginPanelPositioner(panel,dropdown,{signal:context.signal})
          const closeSettings=()=>{dropdown.classList.remove(CSS.dropdownOpen);settings.setAttribute('aria-expanded','false');layer.close();positioner.close()}
          settings.addEventListener('click',()=>{
            if(settings.getAttribute('aria-expanded')==='true'){closeSettings();return}
            layer.open();dropdown.classList.add(CSS.dropdownOpen);settings.setAttribute('aria-expanded','true')
            positioner.open()
            settings.focus({preventScroll:true})
          },{signal:context.signal})
          document.addEventListener('click',event=>{if(!dropdown.contains(/** @type {Node | null} */ (event.target)))closeSettings()},{signal:context.signal})
          dropdown.addEventListener('keydown',event=>{
            if(event.key!=='Escape'||event.isComposing||event.keyCode===229)return
            event.preventDefault();event.stopPropagation();closeSettings();settings.focus()
          },{signal:context.signal})
          const replace=document.createElement('button')
          replace.type='button'
          replace.className=CSS.actionBtn
          setTrustedHtml(replace,ICON_REPLACE)
          replace.append(document.createTextNode(runtimeContext.t('replace','Replace')))
          insertTrustedHtml(replace,'beforeend',ICON_CHEVRON_RIGHT)
          const back=action(runtimeContext.t('back','Back'),ICON_BACK)
          const upload=action(runtimeContext.t('upload','Upload'),ICON_UPLOAD)
          const urlButton=action(runtimeContext.t('url','URL'),ICON_URL)
          const remove=document.createElement('button')
          remove.type='button'
          remove.className=CSS.actionBtn+' '+CSS.actionBtnDanger
          remove.setAttribute('aria-label',runtimeContext.t('delete','Delete'))
          setTrustedHtml(remove,ICON_TRASH)
          mainView.append(dropdown,replace,remove)
          sourceView.append(back,upload)
          controls.append(mainView,sourceView)

          const customActionButtons=[]
          for(const action of snapshot.actions){
            const filledButton=document.createElement('button')
            filledButton.type='button'
            filledButton.className=CSS.actionBtn
            if(action.icon)insertTrustedHtml(filledButton,'afterbegin',action.icon)
            filledButton.append(document.createTextNode(action.label))
            sourceView.appendChild(filledButton)
            customActionButtons.push({action,filledButton})
          }
          sourceView.append(urlButton)

          const container=document.createElement('div')
          container.className=CSS.imageContainer
          container.append(image,caption)
          wrapper.append(empty,emptyReadonly,container,controls)

          let data={
            ...initial,
            file:{...initial.file},
            styles:{...initial.styles},
          }
          let readOnly=context.isReadOnly()
          let dead=false
          /** @typedef {DataTask<Required<ImageBlockData>>} ImageTask */
          /** @type {ImageTask | null} */
          let currentTask=null
          /** @type {AbortController | null} */
          let settingsController=null
          context.signal.addEventListener('abort',()=>settingsController?.abort(),{once:true})

          const ownsCaptionImage=()=>!dead&&!context.signal.aborted&&caption.parentNode===container
            &&image.parentNode===container&&container.parentNode===wrapper
          const updateAlternativeText=()=>{
            if(!ownsCaptionImage())return
            const alt=mediaLabel(caption).trim()
            if(ownsCaptionImage())image.alt=alt
          }
          const applyStyles=()=>{
            wrapper.classList.toggle(CSS.withBorder,data.withBorder)
            wrapper.classList.toggle(CSS.expanded,data.expanded)
            wrapper.classList.toggle(CSS.withBackground,data.withBackground)
            image.style.cssText=''
            container.style.cssText=''
            const styles=data.styles??{}
            for(const key of /** @type {const} */ (['objectFit','objectPosition','height','maxHeight','minHeight'])){
              if(styles[key])image.style[key]=styles[key]
            }
            if(!data.expanded){
              for(const key of /** @type {const} */ (['width','maxWidth','minWidth']))if(styles[key])image.style[key]=styles[key]
            }
            if(styles.borderStyle&&styles.borderStyle!=='none'){
              image.style.borderStyle=styles.borderStyle
              image.style.borderWidth=styles.borderWidth||'1px'
              image.style.borderColor=styles.borderColor||'#2e2e35'
            }
            if(styles.borderRadius)image.style.borderRadius=styles.borderRadius
            if(data.withBackground&&styles.backgroundColor)container.style.backgroundColor=styles.backgroundColor
          }
          /**
           * @param {Readonly<Required<ImageBlockData>>} next
           * @param {Readonly<Required<ImageBlockData>>} [previousCanonical]
           */
          const project=(next,previousCanonical)=>{
            if(currentTask&&data.file.url!==next.file.url)cancelSource()
            settingsController?.abort()
            const SettingsAbortController=document.defaultView?.AbortController??AbortController
            settingsController=new SettingsAbortController()
            data={...next,file:{...next.file},styles:{...next.styles}}
            const hasImage=!!data.file.url
            wrapper.classList.toggle(CSS.filled,hasImage)
            empty.hidden=hasImage||readOnly
            emptyReadonly.hidden=hasImage||!readOnly
            container.hidden=!hasImage
            controls.hidden=readOnly||!hasImage
            controls.inert=readOnly
            if(readOnly||!hasImage){closeSettings();mainView.hidden=false;sourceView.hidden=true}
            panel.replaceChildren(renderImageSettings({ownerDocument:document,getData:()=>data,
              t:label=>runtimeContext.t(label.key,label.fallback),
              updateData:producer=>context.updateData(producer),
            },settingsController.signal,wrapper))
            if(hasImage)setSafeUrlAttribute(image,'src',data.file.url,'media')
            else image.removeAttribute('src')
            if(previousCanonical?.caption!==data.caption&&caption.innerHTML!==data.caption){
              if(data.caption)setSanitizedHtml(caption,data.caption)
              else caption.textContent=''
            }
            caption.contentEditable=!readOnly&&hasImage?'true':'false'
            updateAlternativeText()
            applyStyles()
          }
          /** @type {typeof context.updateData} */
          const updateData=producer=>{
            retainControlFocus(wrapper,()=>context.updateData(producer))
          }
          const cancelSource=()=>{
            const task=currentTask
            // Retire presentation ownership before abort callbacks can start
            // a successor request. A retired promise may settle much later.
            currentTask=null
            wrapper.classList.remove(CSS.loading)
            task?.cancel()
          }
          const beginTask=()=>{
            if(context.isReadOnly())return null
            const previous=currentTask
            const task=context.beginTask()
            currentTask=task
            // Canceling the preceding request may synchronously start a newer
            // one through an application's abort listener.
            previous?.cancel()
            if(currentTask!==task||task.signal.aborted)return null
            wrapper.classList.add(CSS.loading)
            return task
          }
          /** @param {ImageTask} task */
          const finishTask=task=>{
            if(currentTask===task)cancelSource()
            else task.cancel()
          }
          /** @param {ImageTask} task @param {ImageSourceResult | null} result */
          const finishSource=(task,result)=>{
            if(dead||readOnly||task.signal.aborted||currentTask!==task)return false
            const url=sanitizeMediaUrl(result?.url??'')
            if(!url||task.signal.aborted||currentTask!==task)return false
            const alt=context.getData().caption?undefined:result?.alt
            const sourceCaption=typeof alt==='string'?escapeHtml(alt):''
            return retainControlFocus(wrapper,()=>{
              // The accepted file will project synchronously. Its own URL
              // change must not cancel this successful task.
              if(dead||readOnly||task.signal.aborted||currentTask!==task)return false
              currentTask=null
              wrapper.classList.remove(CSS.loading)
              return task.commit(current=>({
                ...current,
                file:{url},
                caption:current.caption||sourceCaption,
              }))
            })
          }
          /** @param {typeof snapshot.actions[number]} action */
          const runCustomAction=async action=>{
            if(readOnly||dead)return
            const task=beginTask()
            if(!task)return
            try{
              const result=await action.handler({signal:task.signal})
              finishSource(task,result)
            }catch(error){
              if(!task.signal.aborted)console.warn('[Image] Source action failed',error)
            }finally{
              finishTask(task)
            }
          }
          /** @param {File} file */
          const uploadFile=async file=>{
            if(readOnly||!isSupportedImageFile(file))return
            const task=beginTask()
            if(!task)return
            try{
              await resolveImageFile(snapshot.uploadFile,file,result=>finishSource(task,result),task.signal,document)
            }finally{
              finishTask(task)
            }
          }
          const chooseFile=()=>{
            if(readOnly)return
            triggerFileInput({
              ownerDocument:document,
              accept:'image/*',
              signal:context.signal,
              onFiles:files=>{if(files[0])void uploadFile(files[0])},
            })
          }
          const openUrl=()=>{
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
              invalidText:runtimeContext.t('invalidUrl','Invalid image URL'),
              normalize:sanitizeMediaUrl,
              onSubmit:url=>{
                cancelSource()
                updateData(current=>({...current,file:{url}}))
              },
            })
          }

          const restoreSource=()=>{sourceView.hidden=true;mainView.hidden=false}
          replace.addEventListener('mousedown',event=>event.preventDefault(),{signal:context.signal})
          replace.addEventListener('click',()=>{closeSettings();mainView.hidden=true;sourceView.hidden=false},{signal:context.signal})
          back.addEventListener('click',restoreSource,{signal:context.signal})
          upload.addEventListener('click',()=>{chooseFile();restoreSource()},{signal:context.signal})
          urlButton.addEventListener('click',()=>{openUrl();restoreSource()},{signal:context.signal})
          remove.addEventListener('click',()=>{
            if(readOnly)return
            cancelSource()
            updateData(()=>imageDataSchema.createDefault())
          },{signal:context.signal})
          for(const {action,filledButton} of customActionButtons){
            filledButton.addEventListener('click',()=>{void runCustomAction(action);restoreSource()},{signal:context.signal})
          }
          wrapper.addEventListener('dragover',event=>{
            if(readOnly||!event.dataTransfer?.types.includes('Files'))return
            event.preventDefault()
            event.dataTransfer.dropEffect='copy'
          },{signal:context.signal})
          wrapper.addEventListener('drop',event=>{
            const file=[...(event.dataTransfer?.files??[])].find(isSupportedImageFile)
            if(readOnly||!file)return
            event.preventDefault();event.stopPropagation()
            void uploadFile(file)
          },{signal:context.signal})
          preloadSourceEditor(wrapper,context.signal,['url'])
          project(data)

          return {
            element:wrapper,
            read:()=>({...data,file:{...data.file},styles:{...data.styles},caption:caption.innerHTML.trim()}),
            update(next,previousCanonical){if(!dead)project(next,previousCanonical)},
            editableFields:()=>data.file.url?Object.freeze([Object.freeze({key:'caption',element:caption,mode:/** @type {'rich-text'} */('rich-text')})]):Object.freeze([]),
            afterProjection(field){
              if(field.key!=='caption'||field.element!==caption||field.mode!=='rich-text')return
              updateAlternativeText()
            },
            setReadOnly(value){
              readOnly=value
              if(readOnly){
                closeFileInputs(context.signal)
                closeSourceEditor(wrapper)
                cancelSource()
              }
              // Native source input can commit a newer caption without an
              // instance.update() while the browser caret remains mounted.
              const canonical=context.getData()
              project(canonical,canonical)
            },
            focus(){if(!dead&&!readOnly)(data.file.url?caption:empty.querySelector('button'))?.focus()},
            destroy(){
              dead=true
              settingsController?.abort()
              cancelSource()
            },
          }
        },
        destroy(){destroyed=true},
      }
    },
  })
}
