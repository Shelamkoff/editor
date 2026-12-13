// @ts-check
import { insertTrustedHtml } from '../../shared/sanitize/sanitizeHtml.js'
import { GALLERY_LAYOUTS } from '../../shared/blockOptions.js'
import { CSS } from './css.js'

/** @import { GalleryData } from '../../shared/blockSchemas/gallery.js' */
/** @import { SettingsPanelContext } from '../../plugin-kit/types.js' */
/** @typedef {{signal?:AbortSignal}} GallerySettingsOptions */

/** @param {string} key @param {string} fallback */
function galleryLabel(key,fallback){return Object.freeze({key,fallback})}

/**
 * Create the settings form for the Gallery drawer.
 * @param {SettingsPanelContext<GalleryData>} context
 * @param {GallerySettingsOptions} [options]
 * @returns {HTMLDivElement} The detached settings form ready to mount.
 */
export function renderGallerySettings(context, { signal } = {}){
  const document=context.ownerDocument
  const root=document.createElement('div')
  root.className='oe-gallery__style-form'
  const optionKeys=/** @type {const} */ (['loop','zoom','navigation','captions','fullscreen','thumbnails'])
  const AbortControllerCtor=document.defaultView?.AbortController??AbortController
  /** @type {AbortController | null} */
  let fieldsController=null
  signal?.addEventListener('abort',()=>fieldsController?.abort(),{once:true})
  /** @type {SettingsPanelContext<GalleryData>['updateData']} */
  const commit=producer=>{
    if(signal?.aborted)return
    const controls=[...root.querySelectorAll('button,input')]
    const active=document.activeElement
    const focusIndex=active ? controls.indexOf(active) : -1
    context.updateData(producer)
    if(signal?.aborted)return
    render()
    if(focusIndex>=0&&document.activeElement===document.body){
      const control=/** @type {HTMLElement|undefined} */ (root.querySelectorAll('button,input')[focusIndex])
      control?.focus({preventScroll:true})
    }
  }
  /** @param {string} label @param {HTMLElement} control */
  const line=(label,control)=>{
    const wrapper=document.createElement('label')
    wrapper.className='oe-gallery__style-label'
    const text=document.createElement('span')
    text.textContent=label
    wrapper.append(text,control)
    return wrapper
  }
  /**
   * @param {string} value
   * @param {(value: string, element: HTMLInputElement) => void} onChange
   * @param {{ type?: string, placeholder?: string }} [options]
   */
  const input=(value,onChange,{type='text',placeholder=''}={})=>{
    const element=document.createElement('input')
    element.type=type
    element.className='oe-gallery__style-input'
    element.value=value??''
    if(placeholder)element.placeholder=placeholder
    element.addEventListener('change',()=>onChange(element.value,element),{signal:fieldsController?.signal})
    return element
  }
  /** @param {boolean} checked @param {(checked: boolean) => void} onChange */
  const checkbox=(checked,onChange)=>{
    const element=document.createElement('input')
    element.type='checkbox'
    element.checked=checked
    element.className='oe-switch '+CSS.switch+(checked?' '+CSS.switchActive:'')
    element.addEventListener('change',()=>onChange(element.checked),{signal:fieldsController?.signal})
    return element
  }

  const render=()=>{
    fieldsController?.abort()
    if(signal?.aborted)return
    fieldsController=new AbortControllerCtor()
    const data=context.getData()
    root.replaceChildren()

    const grid=document.createElement('div')
    grid.className=CSS.layoutGrid
    for(const layout of GALLERY_LAYOUTS){
      const button=document.createElement('button')
      button.type='button'
      button.className=CSS.layoutBtn+' oe-plugin-action'
      button.classList.toggle(CSS.layoutBtnActive,layout===data.layout)
      button.dataset.layout=layout
      const labelKey=layout==='auto'?'layoutAuto':layout==='masonry'?'layoutMasonry':layout==='triptych'?'layoutTriptych':'layoutTemplate'
      button.title=context.t(galleryLabel(labelKey,'Layout'))+(labelKey==='layoutTemplate'?' '+layout:'')
      button.setAttribute('aria-label',button.title)
      button.setAttribute('aria-pressed',String(layout===data.layout))
      insertTrustedHtml(button,'afterbegin',LAYOUT_ICONS[layout]??'')
      button.addEventListener('click',()=>commit(current=>({...current,layout})),{signal:fieldsController.signal})
      grid.appendChild(button)
    }
    root.appendChild(grid)

    const switches=document.createElement('div')
    switches.className='oe-gallery__switches'
    for(const key of optionKeys){
      const option=line(
        context.t(galleryLabel('opt'+key[0].toUpperCase()+key.slice(1),key[0].toUpperCase()+key.slice(1))),
        checkbox(data.options[key]===true,value=>commit(current=>({
          ...current,
          options:{...current.options,[key]:value},
        }))),
      )
      option.className=CSS.switchRow
      const label=option.querySelector('span')
      if(label)label.className=CSS.switchLabel
      switches.appendChild(option)
    }
    root.appendChild(switches)

    root.appendChild(line(context.t(galleryLabel('optAutoplay','Autoplay interval, ms')),input(
      data.options.autoplayInterval?String(data.options.autoplayInterval):'',
      (value,element)=>{
        const numeric=Number(value)
        if(String(value).trim()&&(!Number.isFinite(numeric)||numeric<=0)){
          element.value=data.options.autoplayInterval?String(data.options.autoplayInterval):''
          return
        }
        commit(current=>{
          const options={...current.options}
          if(String(value).trim())options.autoplayInterval=Math.floor(numeric)
          else delete options.autoplayInterval
          return {...current,options}
        })
      },
      {type:'number',placeholder:'3000'},
    )))

    for(const [key,labelKey,label] of [['gap','styleGap','Gap'],['borderRadius','styleRadius','Border radius'],['height','styleHeight','Height']]){
      const control=input(data.styles[key]??'',value=>commit(current=>{
        const styles={...current.styles}
        if(String(value).trim())styles[key]=String(value).trim()
        else delete styles[key]
        return {...current,styles}
      }))
      control.dataset.galleryStyle=key
      root.appendChild(line(context.t(galleryLabel(labelKey,label)),control))
    }
  }

  render()
  return root
}

// Layout thumbnails (24×24 fill-based) — used in the layout picker grid.
const S = 'xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24"'
const F = 'fill="currentColor"'

/** @type {Record<string, string>} */
const LAYOUT_ICONS = {
  auto:     `<svg ${S}><rect x="3" y="3" width="8.5" height="8.5" rx="1" ${F}/><rect x="12.5" y="3" width="8.5" height="12" rx="1" ${F}/><rect x="3" y="12.5" width="8.5" height="8.5" rx="1" ${F}/></svg>`,
  '1':      `<svg ${S}><rect x="3" y="3" width="18" height="18" rx="2" ${F}/></svg>`,
  '2':      `<svg ${S}><rect x="3" y="3" width="8.5" height="18" rx="1" ${F}/><rect x="12.5" y="3" width="8.5" height="18" rx="1" ${F}/></svg>`,
  '3a':     `<svg ${S}><rect x="3" y="3" width="11" height="18" rx="1" ${F}/><rect x="15" y="3" width="6" height="8.5" rx="1" ${F}/><rect x="15" y="12.5" width="6" height="8.5" rx="1" ${F}/></svg>`,
  '3b':     `<svg ${S}><rect x="3" y="3" width="6" height="8.5" rx="1" ${F}/><rect x="3" y="12.5" width="6" height="8.5" rx="1" ${F}/><rect x="10" y="3" width="11" height="18" rx="1" ${F}/></svg>`,
  '3c':     `<svg ${S}><rect x="3" y="3" width="18" height="11" rx="1" ${F}/><rect x="3" y="15" width="8.5" height="6" rx="1" ${F}/><rect x="12.5" y="15" width="8.5" height="6" rx="1" ${F}/></svg>`,
  '4a':     `<svg ${S}><rect x="3" y="3" width="8.5" height="8.5" rx="1" ${F}/><rect x="12.5" y="3" width="8.5" height="8.5" rx="1" ${F}/><rect x="3" y="12.5" width="8.5" height="8.5" rx="1" ${F}/><rect x="12.5" y="12.5" width="8.5" height="8.5" rx="1" ${F}/></svg>`,
  '4b':     `<svg ${S}><rect x="3" y="3" width="11" height="18" rx="1" ${F}/><rect x="15" y="3" width="6" height="5.3" rx="1" ${F}/><rect x="15" y="9.3" width="6" height="5.3" rx="1" ${F}/><rect x="15" y="15.7" width="6" height="5.3" rx="1" ${F}/></svg>`,
  '4c':     `<svg ${S}><rect x="3" y="3" width="18" height="11" rx="1" ${F}/><rect x="3" y="15" width="5.3" height="6" rx="1" ${F}/><rect x="9.3" y="15" width="5.3" height="6" rx="1" ${F}/><rect x="15.7" y="15" width="5.3" height="6" rx="1" ${F}/></svg>`,
  '5a':     `<svg ${S}><rect x="3" y="3" width="8.5" height="10" rx="1" ${F}/><rect x="12.5" y="3" width="8.5" height="10" rx="1" ${F}/><rect x="3" y="14" width="5.3" height="7" rx="1" ${F}/><rect x="9.3" y="14" width="5.3" height="7" rx="1" ${F}/><rect x="15.7" y="14" width="5.3" height="7" rx="1" ${F}/></svg>`,
  '5b':     `<svg ${S}><rect x="3" y="3" width="10" height="18" rx="1" ${F}/><rect x="14" y="3" width="3" height="8.5" rx="1" ${F}/><rect x="18" y="3" width="3" height="8.5" rx="1" ${F}/><rect x="14" y="12.5" width="3" height="8.5" rx="1" ${F}/><rect x="18" y="12.5" width="3" height="8.5" rx="1" ${F}/></svg>`,
  '5c':     `<svg ${S}><rect x="3" y="3" width="18" height="11" rx="1" ${F}/><rect x="3" y="15" width="3.75" height="6" rx="1" ${F}/><rect x="7.75" y="15" width="3.75" height="6" rx="1" ${F}/><rect x="12.5" y="15" width="3.75" height="6" rx="1" ${F}/><rect x="17.25" y="15" width="3.75" height="6" rx="1" ${F}/></svg>`,
  '6a':     `<svg ${S}><rect x="3" y="3" width="5.3" height="10" rx="1" ${F}/><rect x="9.3" y="3" width="5.3" height="10" rx="1" ${F}/><rect x="15.7" y="3" width="5.3" height="10" rx="1" ${F}/><rect x="3" y="14" width="5.3" height="7" rx="1" ${F}/><rect x="9.3" y="14" width="5.3" height="7" rx="1" ${F}/><rect x="15.7" y="14" width="5.3" height="7" rx="1" ${F}/></svg>`,
  '6b':     `<svg ${S}><rect x="3" y="3" width="8.5" height="18" rx="1" ${F}/><rect x="12.5" y="3" width="8.5" height="5.3" rx="1" ${F}/><rect x="12.5" y="9.3" width="8.5" height="5.3" rx="1" ${F}/><rect x="12.5" y="15.7" width="2.5" height="5.3" rx="1" ${F}/><rect x="15.5" y="15.7" width="2.5" height="5.3" rx="1" ${F}/><rect x="18.5" y="15.7" width="2.5" height="5.3" rx="1" ${F}/></svg>`,
  '6c':     `<svg ${S}><rect x="3" y="3" width="8.5" height="10" rx="1" ${F}/><rect x="12.5" y="3" width="8.5" height="10" rx="1" ${F}/><rect x="3" y="14" width="3.75" height="7" rx="1" ${F}/><rect x="7.75" y="14" width="3.75" height="7" rx="1" ${F}/><rect x="12.5" y="14" width="3.75" height="7" rx="1" ${F}/><rect x="17.25" y="14" width="3.75" height="7" rx="1" ${F}/></svg>`,
  triptych: `<svg ${S}><rect x="3" y="3" width="5.3" height="18" rx="1" ${F}/><rect x="9.3" y="3" width="5.3" height="18" rx="1" ${F}/><rect x="15.7" y="3" width="5.3" height="18" rx="1" ${F}/></svg>`,
  masonry:  `<svg ${S}><rect x="3" y="3" width="5.3" height="9" rx="1" ${F}/><rect x="3" y="13" width="5.3" height="8" rx="1" ${F}/><rect x="9.3" y="3" width="5.3" height="6" rx="1" ${F}/><rect x="9.3" y="10" width="5.3" height="11" rx="1" ${F}/><rect x="15.7" y="3" width="5.3" height="11" rx="1" ${F}/><rect x="15.7" y="15" width="5.3" height="6" rx="1" ${F}/></svg>`,
  'poly-5':      `<svg ${S}><rect x="3" y="7.5" width="2.8" height="9" rx=".7" ${F}/><rect x="6.3" y="5.5" width="3.3" height="13" rx=".7" ${F}/><rect x="10.1" y="3" width="3.8" height="18" rx=".7" ${F}/><rect x="14.4" y="5.5" width="3.3" height="13" rx=".7" ${F}/><rect x="18.2" y="7.5" width="2.8" height="9" rx=".7" ${F}/></svg>`,
  'poly-3arch':  `<svg ${S}><rect x="3" y="5.5" width="5.4" height="13" rx=".7" ${F}/><rect x="8.9" y="3" width="6.2" height="18" rx=".7" ${F}/><rect x="15.6" y="5.5" width="5.4" height="13" rx=".7" ${F}/></svg>`,
  'poly-5flat':  `<svg ${S}><rect x="3" y="3" width="2.8" height="10" rx=".7" ${F}/><rect x="6.3" y="3" width="3.3" height="13.5" rx=".7" ${F}/><rect x="10.1" y="3" width="3.8" height="18" rx=".7" ${F}/><rect x="14.4" y="3" width="3.3" height="13.5" rx=".7" ${F}/><rect x="18.2" y="3" width="2.8" height="10" rx=".7" ${F}/></svg>`,
  'poly-3steps': `<svg ${S}><rect x="3" y="3" width="5.3" height="12" rx=".7" ${F}/><rect x="9.3" y="5" width="5.3" height="12" rx=".7" ${F}/><rect x="15.7" y="7" width="5.3" height="12" rx=".7" ${F}/></svg>`,
}
