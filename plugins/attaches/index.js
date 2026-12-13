// @ts-check
import { snapshotConfigRecords } from '../shared/configRecords.js'
import { setSafeUrlAttribute } from '../../plugin-kit/index.js'
import { insertTrustedHtml, setTrustedHtml } from '../../shared/sanitize/sanitizeHtml.js'
import { attachesDataSchema } from '../../shared/blockSchemas/attaches.js'
import { sanitizeDownloadUrl } from '../../shared/sanitize/sanitizeUrl.js'
import { retainControlFocus } from '../shared/retainControlFocus.js'
import { createObjectUrlLedger } from '../shared/objectUrlLedger.js'
import { beginMediaTask, cancelMediaTasks, finishMediaTask } from '../shared/cancelMediaTasks.js'
import { formatSize, getExtension, getFileIcon, EXT_COLORS } from '../../shared/fileUtils.js'
import { closeFileInputs, triggerFileInput } from '../shared/fileInput.js'
import { closeSourceEditor, openSourceEditor, preloadSourceEditor } from '../shared/sourceEditor.js'
import { createMediaDropzone } from '../shared/mediaDropzone.js'
import { MEDIA_ICON_SETTINGS, MEDIA_ICON_TRASH, MEDIA_ICON_UPLOAD, MEDIA_ICON_URL } from '../shared/mediaActionIcons.js'
import { createPluginLayer } from '../shared/layer.js'
import { createPluginPanelPositioner } from '../shared/positionPluginPanel.js'

/** @import { BlockInstanceContext, BlockPluginDefinition, ConversionCapability, DataTask, SettingsActionCapability } from '../../plugin-kit/types.js' */
/** @import { AttachesData } from '../../shared/blockDataTypes.js' */

const editorStyles=new URL('./attaches.css',import.meta.url).href
const sourceEditorStyles=new URL('../shared/sourceEditor.css',import.meta.url).href
const ICON='<svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M14 3v4a1 1 0 0 0 1 1h4"/><path d="M17 21h-10a2 2 0 0 1-2-2v-14a2 2 0 0 1 2-2h7l5 5v11a2 2 0 0 1-2 2"/><path d="M12 11v6"/><path d="M9.5 13.5l2.5-2.5l2.5 2.5"/></svg>'
/** @type {readonly AttachesData['variant'][]} */
const VARIANTS=Object.freeze(['a','b','f','g'])

/**
 * @typedef {{id:string,url:string,name:string,size:number,extension:string}} FileEntry
 * @typedef {(file:File,context:{signal:AbortSignal})=>Promise<{url:string,size?:number}>} UploadFn
 * @typedef {{label:string,icon?:string,handler:(context:{signal:AbortSignal})=>Promise<Array<{url:string,name:string,size?:number,extension?:string}>|null>}} SourceAction
 */

/**
 * Create an immutable file-attachment block definition with optional upload and custom source actions.
 * @param {{uploadFile?:UploadFn,actions?:SourceAction[],injectStyles?:boolean,css?:string}} [config]
 * @returns {import('../../plugin-kit/types').BlockPluginDefinition<{files:FileEntry[],variant:string}>}
 */
export function createAttachesPlugin(config={}){
  if(!config||typeof config!=='object'||Array.isArray(config))throw new TypeError('Attaches configuration must be an object')
  const captured = { ...config }
  const snapshot = Object.freeze({...captured,actions:snapshotConfigRecords(captured.actions, 'actions')})
  const styles=[]
  if(snapshot.injectStyles!==false)styles.push(editorStyles,sourceEditorStyles)
  if(snapshot.css)styles.push(snapshot.css)

  const capabilities=Object.freeze({
    empty:Object.freeze({isEmpty:(/** @type {Readonly<AttachesData>} */ data)=>data.files.length===0}),
    conversion:Object.freeze(/** @satisfies {ConversionCapability<AttachesData>} */ ({
      selectionMode:'single',
      export:data=>({kind:'plain-text',data:{text:data.files.map(file=>file.name).join(', ')}}),
      canImport:payload=>payload?.kind==='plain-text'&&typeof payload.data?.text==='string',
      import(){
        return attachesDataSchema.createDefault()
      },
    })),
    settings:Object.freeze(/** @satisfies {SettingsActionCapability<AttachesData> & {presentation:'plugin'}} */ ({
      presentation:/** @type {'plugin'} */('plugin'),
      kind:/** @type {'actions'} */('actions'),
      actions(data){
        return VARIANTS.map(variant=>Object.freeze({
          id:variant,
          label:Object.freeze({key:'variant'+variant.toUpperCase(),fallback:'Variant '+variant.toUpperCase()}),
          active:data.variant===variant,
        }))
      },
      apply(data,actionId){
        const variant=VARIANTS.find(value=>value===actionId)
        if(!variant)throw new RangeError('Unknown attachments variant: '+actionId)
        return {...data,variant}
      },
    })),
  })

  return Object.freeze(/** @satisfies {BlockPluginDefinition<AttachesData>} */ ({
    type:'attaches',
    label:Object.freeze({key:'title',fallback:'File'}),
    icon:ICON,
    styles:Object.freeze(styles),
    schema:attachesDataSchema,
    capabilities,
    setup(runtimeContext){
      let destroyed=false
      const objectUrls=createObjectUrlLedger(runtimeContext.adoptObjectURL)
      return {
        create(initial,context){
          if(destroyed)throw new Error('Attaches runtime is destroyed')
          const document=context.ownerDocument
          const wrapper=document.createElement('div')
          wrapper.className='oe-attaches'
          wrapper.contentEditable='false'
          wrapper.tabIndex=-1

          let data=cloneData(initial)
          let readOnly=context.isReadOnly()
          let dead=false
          const preloadEditors=()=>{if(!readOnly)preloadSourceEditor(wrapper,context.signal,['url'])}
          /** @type {Set<DataTask<AttachesData>>} */
          const tasks=new Set()
          /** @type {Map<string, HTMLDivElement>} */
          const nameFields=new Map()
          let expanded=false
          /** @type {HTMLDivElement | null} */
          let groupBody=null
          /** @type {HTMLButtonElement | null} */
          let groupChevron=null
          /** @type {AbortController | null} */
          let settingsController=null
          context.signal.addEventListener('abort',()=>settingsController?.abort(),{once:true})
          /** @param {boolean} value */
          const setExpanded=value=>{
            expanded=value
            groupBody?.classList.toggle('oe-attaches__group-body--open',value)
            groupChevron?.classList.toggle('oe-attaches__chevron--open',value)
            groupChevron?.setAttribute('aria-expanded',String(value))
          }

          /** @type {BlockInstanceContext<AttachesData>['updateData']} */
          const updateData=producer=>retainControlFocus(wrapper,()=>context.updateData(producer))
          const syncLoading=()=>wrapper.classList.toggle('oe-attaches--loading',tasks.size>0)

          /**
           * @param {readonly (Pick<FileEntry, 'url'> & Partial<FileEntry>)[]} entries
           * @param {DataTask<AttachesData> | null} [task]
           */
          const addResolved=(entries,task=null)=>{
            if(destroyed||dead||readOnly||entries.length===0)return false
            const safe=entries.flatMap(entry=>{
              const url=sanitizeDownloadUrl(entry.url)
              if(!url)return []
              const name=String(entry.name||urlName(url,document.baseURI)||'file')
              return [{
                id:typeof entry.id==='string'&&entry.id?entry.id:null,
                url,
                name,
                size:Number.isFinite(entry.size)?Math.max(0,Number(entry.size)):0,
                extension:String(entry.extension||getExtension(name)),
              }]
            })
            if(!safe.length)return false
            /** @param {Readonly<AttachesData>} current */
            const producer=current=>({
              ...current,
              files:[
                ...current.files,
                ...safe.map(entry=>({
                  ...entry,
                  id:entry.id??context.createId('file'),
                })),
              ],
            })
            if(task)return retainControlFocus(wrapper,()=>task.commit(producer))
            updateData(producer)
            return true
          }

          /** @param {readonly File[]} files */
          const resolveFiles=async files=>{
            if(destroyed||readOnly||dead||files.length===0)return
            const task=beginMediaTask(context,tasks,syncLoading)
            if(!task)return
            const createdObjectUrls=[]
            let committed=false
            try{
              /** @type {FileEntry[]} */
              const resolved=[]
              for(const file of files){
                if(destroyed||dead||task.signal.aborted)break
                if(snapshot.uploadFile){
                  try{
                    const result=await snapshot.uploadFile(file,{signal:task.signal})
                    if(destroyed||dead||task.signal.aborted)break
                    const url=sanitizeDownloadUrl(result?.url||'')
                    if(destroyed||dead||task.signal.aborted)break
                    if(!url)continue
                    const size=result?.size
                    if(destroyed||dead||task.signal.aborted)break
                    resolved.push({
                      id:'',
                      url,
                      name:file.name||urlName(url,document.baseURI)||'file',
                      size:typeof size==='number'&&Number.isFinite(size)?Math.max(0,size):file.size||0,
                      extension:getExtension(file.name||urlName(url,document.baseURI)),
                    })
                  }catch(error){
                    if(!task.signal.aborted)console.warn('[Attaches] Upload failed',error)
                  }
                }else{
                  const URLCtor=document.defaultView?.URL??URL
                  const url=objectUrls.create(URLCtor,file)
                  if(!url)break
                  createdObjectUrls.push(url)
                  if(destroyed||dead||task.signal.aborted)break
                  resolved.push({
                    id:'',
                    url,
                    name:file.name||'file',
                    size:file.size||0,
                    extension:getExtension(file.name||''),
                  })
                }
              }
              committed=!destroyed&&!dead&&!task.signal.aborted&&addResolved(resolved,task)
            }catch(error){
              // The asynchronous File drop cannot propagate a failed commit
              // as an unhandled rejection or retain its uncommitted blob URLs.
              if(!task.signal.aborted)console.warn('[Attaches] File batch failed',error)
            }finally{
              for(const url of createdObjectUrls){
                if(committed)objectUrls.commit(url)
                else objectUrls.release(url)
              }
              finishMediaTask(tasks,task,syncLoading)
            }
          }

          const chooseFiles=()=>{
            if(readOnly)return
            triggerFileInput({
              ownerDocument:document,
              multiple:true,
              signal:context.signal,
              onFiles:files=>void resolveFiles([...files]),
            })
          }

          const openUrl=()=>{
            if(readOnly)return
            openSourceEditor({
              wrapper,
              signal:context.signal,
              kind:'url',
              title:runtimeContext.t('urlEditorTitle','Insert file by URL'),
              label:runtimeContext.t('urlEditorLabel','File URL'),
              placeholder:'https://',
              submitText:runtimeContext.t('insert','Insert'),
              cancelText:runtimeContext.t('cancel','Cancel'),
              invalidText:runtimeContext.t('invalidUrl','Invalid file URL'),
              normalize:sanitizeDownloadUrl,
              onSubmit:url=>addResolved([{url}]),
            })
          }

          /** @param {Readonly<SourceAction>} action */
          const runAction=async action=>{
            if(destroyed||readOnly||dead)return
            const task=beginMediaTask(context,tasks,syncLoading)
            if(!task)return
            const active=()=>!destroyed&&!dead&&!readOnly&&!task.signal.aborted
            try{
              const result=await action.handler({signal:task.signal})
              if(!active()||!Array.isArray(result))return
              /** @type {FileEntry[]} */
              const entries=[]
              // Source metadata can invoke application code during capture.
              // Stop at the revoked boundary, including before later files.
              for(let index=0,length=result.length;index<length;index++){
                if(!active())return
                if(!(index in result))continue
                if(!active())return
                const entry=result[index]
                if(!active())return
                const url=String(entry?.url||'')
                if(!active())return
                const name=String(entry?.name||'')
                if(!active())return
                const size=Number(entry?.size)||0
                if(!active())return
                const extension=String(entry?.extension||'')
                if(!active())return
                entries.push({id:'',url,name,size,extension})
              }
              if(active())addResolved(entries,task)
            }catch(error){
              if(!task.signal.aborted)console.warn('[Attaches] Source action failed',error)
            }finally{
              finishMediaTask(tasks,task,syncLoading)
            }
          }

          /** @param {FileEntry} file @param {AbortSignal} viewSignal @param {boolean} [inGroup] */
          const renderFile=(file,viewSignal,inGroup=false)=>{
            const row=document.createElement('div')
            const variant=data.variant
            row.className=inGroup?'oe-attaches__row':({a:'oe-attaches__card',b:'oe-attaches__pill',f:'oe-attaches__notion-row',g:'oe-attaches__material-card'}[variant])
            const icon=document.createElement('span')
            icon.className=variant==='g'?'oe-attaches__material-icon':variant==='b'?'oe-attaches__pill-icon':'oe-attaches__icon'
            setTrustedHtml(icon,variant==='g'?getFileIcon(file.extension).svg||ICON:ICON)
            if(variant==='a'&&file.extension){
              const badge=document.createElement('span')
              badge.className='oe-attaches__ext'
              badge.textContent=file.extension.toUpperCase()
              if(EXT_COLORS[file.extension.toLowerCase()])badge.style.backgroundColor=EXT_COLORS[file.extension.toLowerCase()]
              icon.appendChild(badge)
            }

            const info=document.createElement('div')
            info.className='oe-attaches__info'
            const name=document.createElement('div')
            name.className='oe-attaches__name'
            name.contentEditable=readOnly?'false':'true'
            name.setAttribute('data-oe-document-input','text')
            name.textContent=file.name
            name.addEventListener('keydown',event=>{
              if(event.isComposing||event.keyCode===229)return
              if(event.key==='Enter'){
                event.preventDefault();event.stopPropagation();name.blur();wrapper.focus()
              }else if(!event.ctrlKey&&!event.metaKey)event.stopPropagation()
            },{signal:viewSignal})
            nameFields.set(file.id,name)
            const meta=document.createElement('div')
            meta.className=inGroup?'oe-attaches__row-size':variant==='b'?'oe-attaches__pill-size':variant==='f'?'oe-attaches__notion-size':'oe-attaches__meta'
            meta.textContent=file.size?formatSize(file.size):''
            info.append(name,meta)

            const open=document.createElement('a')
            open.className='oe-attaches__open'
            open.target='_blank'
            open.rel='noopener noreferrer'
            open.textContent=runtimeContext.t('open','Open')
            setSafeUrlAttribute(open,'href',file.url,'download')

            if(variant==='a'&&!inGroup||variant==='g')row.append(icon,info)
            else{
              if(variant==='b')row.appendChild(icon)
              row.appendChild(name)
              if(variant==='f'&&file.extension){
                const tag=document.createElement('span')
                tag.className='oe-attaches__notion-tag'
                tag.textContent=file.extension.toUpperCase()
                const color=EXT_COLORS[file.extension.toLowerCase()]
                if(color){tag.style.color=color;tag.style.backgroundColor=color+'20'}
                row.appendChild(tag)
              }
              row.appendChild(meta)
            }
            if(readOnly)row.appendChild(open)
            if(!readOnly){
              const remove=document.createElement('button')
              remove.type='button'
              remove.className='oe-attaches__remove'
              remove.title=runtimeContext.t('remove','Remove')
              remove.setAttribute('aria-label',remove.title)
              setTrustedHtml(remove,MEDIA_ICON_TRASH)
              remove.addEventListener('click',()=>{
                if(readOnly||dead)return
                updateData(current=>({...current,files:current.files.filter(entry=>entry.id!==file.id)}))
              },{signal:viewSignal})
              row.appendChild(remove)
            }
            return row
          }

          // Preserve a live native filename editing host when an unrelated
          // file name or a canonical snapshot update leaves the file structure
          // unchanged. A native input commit may retain its DOM without first
          // refreshing the plugin-local `data` snapshot.
          /** @param {Readonly<AttachesData>} next @param {Readonly<AttachesData>} previousCanonical */
          const reconcileNames=(next,previousCanonical)=>{
            if(data.variant!==next.variant||data.files.length!==next.files.length)return false
            for(let index=0;index<next.files.length;index++){
              const previous=data.files[index]
              const current=next.files[index]
              const field=nameFields.get(current.id)
              if(!previous||!field||!wrapper.contains(field)
                ||previous.id!==current.id||previous.url!==current.url
                ||previous.size!==current.size||previous.extension!==current.extension){
                return false
              }
            }
            for(let index=0;index<next.files.length;index++){
              const previous=data.files[index]
              const current=next.files[index]
              const field=nameFields.get(current.id)
              // The cached projection can be older than a retained native
              // input. Only a change from the actual prior canonical record
              // authorizes replacing a mounted field; Undo can explicitly
              // restore a value that happens to equal the stale cached name.
              const priorRecord=previousCanonical?.files?.[index]
              const priorName=priorRecord?.id===current.id
                ?priorRecord.name:previous.name
              if(field&&current.name!==priorName&&field.textContent!==current.name){
                field.textContent=current.name
              }
            }
            data=cloneData(next)
            return true
          }

          /** @param {Readonly<AttachesData>} next */
          const project=next=>{
            // Every regenerated control belongs to this view, not to the
            // whole block lifetime. Abort retired callbacks before repaint.
            settingsController?.abort()
            const AbortControllerCtor=document.defaultView?.AbortController??AbortController
            settingsController=new AbortControllerCtor()
            const viewSignal=settingsController.signal
            data=cloneData(next)
            nameFields.clear()
            groupBody=null
            groupChevron=null
            wrapper.className='oe-attaches'+(data.files.length?' oe-attaches--filled':'')
            syncLoading()
            wrapper.dataset.variant=data.variant
            wrapper.replaceChildren()

            if(data.files.length===0){
              const empty=createMediaDropzone({ownerDocument:document,prefix:'oe-attaches',icon:ICON,
                uploadText:runtimeContext.t('dropzoneUpload','Upload'),afterText:runtimeContext.t('dropzoneText','files from your device or drag and drop them here'),
                urlPrefix:runtimeContext.t('dropzoneUrlPrefix','or'),emptyText:runtimeContext.t('emptyReadonly','No files'),readOnly,signal:viewSignal,
                onUpload:chooseFiles,inlineActions:[{label:runtimeContext.t('dropzoneUrl','Insert a URL'),onSelect:openUrl}],
                actions:snapshot.actions.map(action=>({...action,onSelect:()=>void runAction(action)})),
              })
              wrapper.appendChild(empty)
            }else{
              const list=document.createElement('div')
              list.className=({a:data.files.length>1?'oe-attaches__group':'oe-attaches__list',b:'oe-attaches__pills',f:'oe-attaches__notion',g:'oe-attaches__material'}[data.variant])
              if(data.variant==='a'&&data.files.length>1){
                const header=document.createElement('div')
                header.className='oe-attaches__group-header'
                const count=document.createElement('div')
                count.className='oe-attaches__info'
                count.textContent=data.files.length+' '+runtimeContext.t('filesCount','files',{count:data.files.length})
                const totalSize=data.files.reduce((sum,file)=>sum+file.size,0)
                if(totalSize){
                  const size=document.createElement('div')
                  size.className='oe-attaches__meta'
                  size.textContent=formatSize(totalSize)
                  count.appendChild(size)
                }
                groupChevron=document.createElement('button')
                groupChevron.type='button'
                groupChevron.className='oe-attaches__chevron'
                groupChevron.textContent='⌄'
                groupChevron.setAttribute('aria-label',runtimeContext.t('toggleGroup','Show or hide files'))
                groupBody=document.createElement('div')
                groupBody.className='oe-attaches__group-body'
                groupBody.id='oe-attaches-group-'+context.createId('view')
                groupChevron.setAttribute('aria-controls',groupBody.id)
                groupChevron.addEventListener('click',event=>{event.stopPropagation();setExpanded(!expanded)},{signal:viewSignal})
                header.addEventListener('click',()=>setExpanded(!expanded),{signal:viewSignal})
                header.append(count,groupChevron)
                for(const file of data.files)groupBody.appendChild(renderFile(file,viewSignal,true))
                list.append(header,groupBody)
                setExpanded(expanded)
              }else data.files.forEach(file=>list.appendChild(renderFile(file,viewSignal)))
              wrapper.appendChild(list)
              if(!readOnly){
                const actions=document.createElement('div')
                actions.className='oe-attaches__actions oe-plugin-controls'
                const add=document.createElement('button')
                add.type='button'
                add.className='oe-attaches__action-btn oe-plugin-action'
                add.textContent=runtimeContext.t('add','Add file')
                insertTrustedHtml(add,'afterbegin',MEDIA_ICON_UPLOAD)
                add.addEventListener('click',chooseFiles,{signal:viewSignal})
                actions.appendChild(add)
                const byUrl=document.createElement('button')
                byUrl.type='button'
                byUrl.className='oe-attaches__action-btn oe-plugin-action'
                byUrl.textContent=runtimeContext.t('dropzoneUrl','Insert a URL')
                insertTrustedHtml(byUrl,'afterbegin',MEDIA_ICON_URL)
                byUrl.addEventListener('click',openUrl,{signal:viewSignal})
                actions.appendChild(byUrl)
                const menuSignal=viewSignal
                const dropdown=document.createElement('div')
                dropdown.className='oe-attaches__dropdown'
                const settings=document.createElement('button')
                settings.type='button'
                settings.className='oe-attaches__action-btn oe-plugin-action'
                settings.textContent=runtimeContext.t('settings','Settings')
                insertTrustedHtml(settings,'afterbegin',MEDIA_ICON_SETTINGS)
                settings.setAttribute('aria-haspopup','true')
                settings.setAttribute('aria-expanded','false')
                const panel=document.createElement('div')
                panel.className='oe-attaches__dropdown-panel'
                panel.setAttribute('role','group')
                panel.setAttribute('aria-label',runtimeContext.t('template','Template'))
                const grid=document.createElement('div')
                grid.className='oe-attaches__tpl-grid'
                const settingsLayer=createPluginLayer(wrapper,menuSignal)
                const positioner=createPluginPanelPositioner(panel,dropdown,{signal:menuSignal,preferAbove:true})
                /** @param {boolean} open */
                const setOpen=open=>{
                  dropdown.classList.toggle('oe-attaches__dropdown--open',open)
                  settings.setAttribute('aria-expanded',String(open))
                  if(open){settingsLayer.open();positioner.open();settings.focus({preventScroll:true})}
                  else{settingsLayer.close();positioner.close()}
                }
                settings.addEventListener('mousedown',event=>event.preventDefault(),{signal:menuSignal})
                settings.addEventListener('click',()=>setOpen(settings.getAttribute('aria-expanded')!=='true'),{signal:menuSignal})
                for(const variant of VARIANTS){
                  const button=document.createElement('button')
                  button.type='button'
                  button.className='oe-attaches__tpl-btn oe-plugin-action'
                  button.classList.toggle('oe-attaches__tpl-btn--active',variant===data.variant)
                  button.dataset.variant=variant
                  const variantKey='variant'+variant.toUpperCase()
                  button.title=runtimeContext.t(variantKey,'Variant '+variant.toUpperCase())
                  button.setAttribute('aria-label',button.title)
                  button.setAttribute('aria-pressed',String(variant===data.variant))
                  const shape=variant==='a'?'<rect x="1" y="1" width="26" height="18" rx="2"/>':variant==='b'?'<rect x="1" y="5" width="26" height="10" rx="5"/>':variant==='f'?'<path d="M1 5h26M1 10h26M1 15h26"/>':'<rect x="1" y="1" width="26" height="18" rx="3"/><path d="M1 13h26"/>'
                  setTrustedHtml(button,`<svg width="28" height="20" viewBox="0 0 28 20" fill="none" stroke="currentColor">${shape}</svg>`)
                  button.addEventListener('mousedown',event=>event.preventDefault(),{signal:menuSignal})
                  button.addEventListener('click',()=>{
                    if(dead||readOnly)return
                    updateData(current=>({...current,variant}))
                  },{signal:menuSignal})
                  grid.appendChild(button)
                }
                panel.appendChild(grid)
                dropdown.append(settings,panel)
                document.addEventListener('click',event=>{if(!dropdown.contains(/** @type {Node | null} */ (event.target)))setOpen(false)},{signal:menuSignal})
                dropdown.addEventListener('keydown',event=>{
                  if(event.key==='Escape'){event.preventDefault();event.stopPropagation();setOpen(false);settings.focus()}
                },{signal:menuSignal})
                actions.appendChild(dropdown)
                for(const action of snapshot.actions){
                  const button=document.createElement('button')
                  button.type='button'
                  button.className='oe-attaches__action-btn oe-plugin-action'
                  button.textContent=action.label
                  button.addEventListener('click',()=>void runAction(action),{signal:viewSignal})
                  actions.appendChild(button)
                }
                const removeAll=document.createElement('button')
                removeAll.type='button'
                removeAll.className='oe-attaches__action-btn oe-plugin-action oe-attaches__action-btn--danger oe-plugin-action--danger'
                removeAll.classList.add('oe-action-btn--icon')
                removeAll.title=runtimeContext.t('deleteAll','Delete all')
                removeAll.setAttribute('aria-label',removeAll.title)
                setTrustedHtml(removeAll,MEDIA_ICON_TRASH)
                removeAll.addEventListener('click',()=>{
                  cancelMediaTasks(tasks,syncLoading)
                  updateData(current=>({...current,files:[]}))
                },{signal:viewSignal})
                actions.appendChild(removeAll)
                wrapper.appendChild(actions)
              }
            }
            preloadEditors()
          }

          wrapper.addEventListener('dragover',event=>{
            if(readOnly||!event.dataTransfer?.types.includes('Files'))return
            event.preventDefault()
            event.dataTransfer.dropEffect='copy'
          },{signal:context.signal})
          wrapper.addEventListener('drop',event=>{
            if(readOnly||!event.dataTransfer?.files.length)return
            event.preventDefault();event.stopPropagation()
            void resolveFiles([...event.dataTransfer.files])
          },{signal:context.signal})

          project(data)

          return {
            element:wrapper,
            read:()=>{
              // V1 retains the last non-empty author name when the editing
              // field is cleared. With preserved native DOM the local `data`
              // snapshot can lag behind the canonical committed value.
              const current=context.getData()
              const committedNames=new Map(current.files.map(file=>[file.id,file.name]))
              return {
                variant:data.variant,
                files:data.files.map(file=>{
                  const name=nameFields.get(file.id)?.textContent
                  return {
                    ...file,
                    // Whitespace decides emptiness, not the stored spelling.
                    // A trailing space can be an in-progress word separator.
                    name:name?.trim()?name
                      :(committedNames.get(file.id)??file.name),
                  }
                }),
              }
            },
            update(next,previousCanonical){if(!dead&&!reconcileNames(next,previousCanonical))project(next)},
            editableFields:()=>Object.freeze(data.files.flatMap(file=>{
              const element=nameFields.get(file.id)
              return element?[Object.freeze({
                key:'file:'+file.id+':name',
                element,
                mode:/** @type {'plain-text'} */('plain-text'),
              })]:[]
            })),
            setReadOnly(value){
              settingsController?.abort()
              readOnly=value
              if(readOnly){
                closeFileInputs(context.signal)
                closeSourceEditor(wrapper)
              }
              // The source file-name field may have committed a native edit
              // without refreshing this detached local data snapshot.
              project(context.getData())
            },
            focus(target){
              if(dead||readOnly)return
              if(groupBody)setExpanded(true)
              const id=target?.fieldKey?.match(/^file:(.+):name$/)?.[1]??data.files[0]?.id
              ;(nameFields.get(id)??wrapper)?.focus()
            },
            destroy(){dead=true;settingsController?.abort();cancelMediaTasks(tasks,syncLoading)},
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

/** @param {Readonly<AttachesData>} data */
function cloneData(data){
  return {variant:data.variant,files:data.files.map(file=>({...file}))}
}

/** @param {string} url @param {string} baseURI */
function urlName(url,baseURI){
  try{
    const part=new URL(url,baseURI).pathname.split('/').filter(Boolean).at(-1)||''
    try{return decodeURIComponent(part)}catch{return part}
  }catch{return ''}
}
