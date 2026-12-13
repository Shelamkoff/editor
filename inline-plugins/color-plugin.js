// @ts-check
/** @import { InlinePluginDefinition, InlinePopupHandle } from '../plugin-kit/types' */
/** @typedef {{value: string}} SwatchData */
import { colorPickerStylesUrl, hsvToHex, parseColorInput } from '@shelamkoff/color-picker'
import { createOwnedColorPicker } from '../shared/colorPickerRealm.js'
import { colorWidgetSchema } from '../shared/inlineSchemas/color.js'

const ICON='<svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M12 21a9 9 0 1 1 9-9c0 2-1 3-3 3h-4a2 2 0 1 0-1 3.7A1.3 1.3 0 0 1 12 21"/><circle cx="7.5" cy="10.5" r=".5" fill="currentColor"/><circle cx="12" cy="7.5" r=".5" fill="currentColor"/><circle cx="16.5" cy="10.5" r=".5" fill="currentColor"/></svg>'

const PATTERNS=Object.freeze([
  /^#[0-9a-fA-F]{3}$/,
  /^#[0-9a-fA-F]{6}$/,
  /^#[0-9a-fA-F]{8}$/,
  /^rgb\(\s*\d{1,3}\s*,\s*\d{1,3}\s*,\s*\d{1,3}\s*\)$/,
  /^rgba\(\s*\d{1,3}\s*,\s*\d{1,3}\s*,\s*\d{1,3}\s*,\s*[\d.]+\s*\)$/,
  /^hsl\(\s*\d{1,3}\s*,\s*\d{1,3}%\s*,\s*\d{1,3}%\s*\)$/,
  /^hsla\(\s*\d{1,3}\s*,\s*\d{1,3}%\s*,\s*\d{1,3}%\s*,\s*[\d.]+\s*\)$/,
])

/** @param {string} value */
function displayValue(value){
  const parsed=parseColorInput(value)
  if(!parsed)return '#000000'
  const {h,s,v,a}=parsed
  return a<1?value:hsvToHex(h,s,v)
}

/** Create the immutable inline color-swatch widget definition.\n * @returns {InlinePluginDefinition<SwatchData>}\n */
export function createColorSwatchPlugin(){
  return Object.freeze(/** @satisfies {InlinePluginDefinition<SwatchData>} */ ({
    type:'color',
    label:Object.freeze({key:'title',fallback:'Color'}),
    icon:ICON,
    styles:Object.freeze([colorPickerStylesUrl]),
    schema:colorWidgetSchema,
    toText:data=>data.value,
    paste:Object.freeze(/** @satisfies {InlinePluginDefinition<SwatchData>['paste']} */ ({
      patterns:PATTERNS,
      fromMatch(match){
        try{return colorWidgetSchema.encode({value:match}).data}catch{return null}
      },
    })),
    insertion:Object.freeze({
      createInitial(){
        return {kind:/** @type {'widget'} */('widget'),data:colorWidgetSchema.createDefault()}
      },
    }),
    setup(runtimeContext){
      let destroyed=false
      return {
        create(id,initial,context){
          if(destroyed)throw new Error('Color inline runtime is destroyed')
          const document=runtimeContext.ownerDocument
          const span=document.createElement('span')
          span.contentEditable='false'
          span.className='oe-ip oe-ip--color'

          const dot=document.createElement('span')
          dot.className='oe-ip__dot'
          const label=document.createElement('span')
          label.className='oe-ip__label'
          span.append(dot,label)

          let data={...initial}
          let readOnly=context.isReadOnly()
          let dead=false
          /** @type {InlinePopupHandle | null} */
          let popupHandle=null

          /** @param {Readonly<SwatchData>} next */
          const project=next=>{
            data={...next}
            dot.style.backgroundColor=data.value
            label.textContent=data.value
            span.dataset.value=data.value
            span.setAttribute('aria-label',data.value)
            span.tabIndex=readOnly?-1:0
            if(readOnly){
              span.removeAttribute('role')
              span.removeAttribute('aria-haspopup')
            }else{
              span.setAttribute('role','button')
              span.setAttribute('aria-haspopup','dialog')
            }
          }

          const readCanonical=()=>{
            try{
              return context.getData()
            }catch(error){
              // Scope retirement can precede DOM listener and popup cleanup.
              if(!error||typeof error!=='object'||!('name' in error)||error.name!=='AbortError')throw error
              return null
            }
          }

          const open=()=>{
            if(readOnly||dead)return
            popupHandle?.close()
            const canonical=readCanonical()
            if(!canonical)return
            let committed=false
            /** @type {InlinePopupHandle | null} */
            let handle=null
            const picker=createOwnedColorPicker(document,{
              onApply(cssColor){
                const next=displayValue(cssColor)
                let focusAcquired=false
                const noteFocus=()=>{focusAcquired=true}
                document.addEventListener('focusin',noteFocus,true)
                try{
                  context.updateData(()=>({value:next}))
                  committed=true
                  handle?.close()
                }finally{
                  document.removeEventListener('focusin',noteFocus,true)
                }
                // A commit observer can acquire and release focus during Apply.
                // Only uninterrupted completion returns focus to the swatch.
                if(!focusAcquired&&!popupHandle&&!dead&&!readOnly&&span.isConnected&&span.ownerDocument===document)span.focus()
              },
              // Preview the value only. A formatter toggle must not resize
              // the anchor and flip the popup to the opposite side of it.
              onChange(cssColor){
                const next=displayValue(cssColor)
                dot.style.backgroundColor=next
                label.textContent=next
              },
              showRemove:false,
            })
            const surface=picker.element
            surface.style.display=''
            surface.style.position='static'
            surface.style.transform='none'
            picker.open(canonical.value)
            /** @param {KeyboardEvent} event */
            const onKeyDown=event=>{
              if(event.key!=='Escape')return
              event.preventDefault()
              event.stopPropagation()
              handle?.close()
              if(!dead&&!readOnly&&span.isConnected)span.focus()
            }
            /** @param {FocusEvent} event */
            const onFocusOut=event=>{
              const target=event.relatedTarget
              const NodeCtor=document.defaultView?.Node
              if(target&&(!NodeCtor||!(target instanceof NodeCtor)||!surface.contains(target)))handle?.close()
            }
            surface.addEventListener('focusout',onFocusOut)
            surface.addEventListener('keydown',onKeyDown,true)
            handle=runtimeContext.showPopup(span,surface,()=>{
              if(popupHandle===handle)popupHandle=null
              surface.removeEventListener('focusout',onFocusOut)
              surface.removeEventListener('keydown',onKeyDown,true)
              try{
                if(!committed&&!dead&&!context.signal.aborted){
                  const current=readCanonical()
                  if(current)project(current)
                }
              }finally{picker.destroy()}
            })
            popupHandle=handle
            // The popup is mounted after the editor's last block. Start Tab
            // navigation inside it, including the native picker in an iframe.
            const first=/** @type {HTMLElement|null} */ (surface.querySelector('[role="slider"],input'))
            if(surface.isConnected)first?.focus({preventScroll:true})
          }

          span.addEventListener('click',event=>{
            if(readOnly)return
            event.preventDefault()
            event.stopPropagation()
            open()
          },{signal:context.signal})
          span.addEventListener('keydown',event=>{
            if(readOnly)return
            if(event.key==='Escape'&&popupHandle){
              event.preventDefault()
              event.stopPropagation()
              popupHandle.close()
              return
            }
            if(event.key==='Enter'||event.key===' '){
              event.preventDefault()
              event.stopPropagation()
              open()
            }
          },{signal:context.signal})

          project(data)

          return {
            element:span,
            update(next){if(!dead)project(next)},
            setReadOnly(value){readOnly=value;if(value)popupHandle?.close();project(data)},
            focus(){if(!dead&&!readOnly)span.focus()},
            destroy(){dead=true;popupHandle?.close();popupHandle=null},
          }
        },
        destroy(){destroyed=true},
      }
    },
  }))
}
