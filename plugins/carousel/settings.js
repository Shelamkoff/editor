// @ts-check
import { normalizeCarouselAspectRatio } from '../../shared/carouselData.js'
import { carouselDataSchema } from '../../shared/blockSchemas/carousel.js'
import { sanitizeMediaUrl } from '../../shared/sanitize/sanitizeUrl.js'
import { sanitizeRawHtml } from '../../shared/sanitize/index.js'
import { retainControlFocus } from '../shared/retainControlFocus.js'
import { appendAdvancedSettings } from './advancedSettings.js'
import { carouselLabel } from './settingsFields.js'

/** @typedef {import('../../shared/blockDataTypes.js').CarouselData} CarouselData */
/** @typedef {import('../../shared/blockDataTypes.js').CarouselSlide} CarouselSlide */
/** @typedef {import('../../plugin-kit/types').SettingsPanelContext<CarouselData>} SettingsContext */
/** @typedef {HTMLInputElement | HTMLTextAreaElement} TextControl */

/** @typedef {{
 * initialSlideId?:string,
 * onSlideSelected?:(id:string)=>void,
 * signal?:AbortSignal,
 * focusOwner?:HTMLElement,
 * basicFocusOwner?:HTMLElement,
 * updateBasicData?:SettingsContext['updateData'],
 * runtimePresets?:import('../../renderer/carouselTypes.js').CarouselRendererConfig['runtimePresets'],
 * preview?:{contentStyles?:readonly string[],t?:(key:string,fallback?:string)=>string,injectStyles?:boolean},
 * }} CarouselSettingsOptions */

/**
 * Render model-first Carousel settings. The panel reads and writes canonical
 * CarouselData only; it never treats the mounted block DOM as persistence.
 * @param {SettingsContext} context
 * @param {CarouselSettingsOptions} [options]
 * @returns {HTMLDivElement}
 */
export function renderCarouselSettings(context, options = {}){
  const {initialSlideId,onSlideSelected,signal}=options
  const document=context.ownerDocument
  const root=document.createElement('div')
  root.className='oe-carousel-block__settings-panel'
  let selectedId=initialSlideId??context.getData().slides[0]?.id??''
  const AbortControllerCtor=document.defaultView?.AbortController??AbortController
  /** @type {AbortController | null} */
  let controls=null

  /** @param {(current: Readonly<CarouselData>) => CarouselData} producer @param {HTMLElement} source */
  const commit=(producer, source)=>{
    if(signal?.aborted)return
    let rejected=false
    const update=()=>{
      const persist=options.updateBasicData??(change=>context.updateData(change))
      persist(current=>{
        const next=producer(current)
        try{return carouselDataSchema.encode(next).data}
        catch{rejected=true;return current}
      })
      render()
    }
    const focusOwner=options.basicFocusOwner??options.focusOwner
    if(focusOwner)retainControlFocus(focusOwner,update,source)
    else update()
    if(rejected&&!signal?.aborted){
      const status=document.createElement('div')
      status.className='oe-carousel-block__settings-message locus-field__error'
      status.setAttribute('role','alert')
      status.textContent=context.t(carouselLabel('invalidSettings','Check the carousel settings.'))
      root.appendChild(status)
    }
  }

  /**
   * @param {string} label
   * @param {string} value
   * @param {(value: string, input: TextControl) => void} onChange
   * @param {{multiline?: boolean, type?: string, placeholder?: string}} [options]
   */
  const field=(label,value,onChange,{multiline=false,type='text',placeholder=''}={})=>{
    const wrapper=document.createElement('label')
    wrapper.className='oe-carousel-block__field locus-field'+(multiline?' oe-carousel-block__field--multiline':'')
    const text=document.createElement('span')
    text.className='locus-field__label'
    text.textContent=label
    let input
    if(multiline){
      input=document.createElement('textarea')
    }else{
      input=document.createElement('input')
      input.type=type
    }
    input.className=multiline?'locus-textarea':'locus-input'
    input.value=value
    if(placeholder)input.placeholder=placeholder
    input.addEventListener('change',()=>onChange(input.value,input),{signal:controls?.signal})
    wrapper.append(text,input)
    return {wrapper,input}
  }

  /** @param {import('./settingsFields.js').Label} label @param {HTMLSelectElement} select */
  const picker=(label,select)=>{
    const wrapper=document.createElement('label')
    wrapper.className='oe-carousel-block__field locus-field'
    const text=document.createElement('span')
    text.className='locus-field__label'
    text.textContent=context.t(label)
    wrapper.append(text,select)
    return wrapper
  }

  const render=()=>{
    // A regenerated settings form must revoke obsolete input callbacks.
    controls?.abort()
    if(signal?.aborted)return
    controls=new AbortControllerCtor()
    const data=context.getData()
    root.replaceChildren()
    if(!data.slides.length){
      const empty=document.createElement('div')
      empty.className='oe-carousel-block__settings-title'
      empty.textContent=context.t(carouselLabel('emptyReadonly','No slides'))
      root.appendChild(empty)
    }else{
      if(!data.slides.some(slide=>slide.id===selectedId))selectedId=data.slides[0].id
      const slide=data.slides.find(item=>item.id===selectedId)??data.slides[0]

      const slideTitle=document.createElement('div')
      slideTitle.className='oe-carousel-block__settings-title'
      slideTitle.textContent=context.t(carouselLabel('currentSlide','Slide'))
      root.appendChild(slideTitle)

      const select=document.createElement('select')
      select.className='oe-carousel-block__slide-select locus-select'
      data.slides.forEach((item,index)=>{
        const option=document.createElement('option')
        option.value=item.id
        option.textContent=String(index+1)+' · '+(item.caption||item.alt||item.type)
        option.selected=item.id===slide.id
        select.appendChild(option)
      })
      select.addEventListener('change',()=>{
        const wasFocused=document.activeElement===select
        selectedId=select.value
        onSlideSelected?.(selectedId)
        render()
        if(wasFocused&&document.activeElement===document.body){
          const current=/** @type {HTMLSelectElement | null} */ (root.querySelector('.oe-carousel-block__slide-select'))
          current?.focus({preventScroll:true})
        }
      },{signal:controls.signal})
      root.appendChild(picker(carouselLabel('selectedSlide','Selected slide'),select))

      if(data.slides.length>1){
        const position=document.createElement('select')
        position.className='locus-select'
        position.name='slidePosition'
        data.slides.forEach((item,index)=>{
          const option=document.createElement('option')
          option.value=option.textContent=String(index+1)
          option.selected=item.id===slide.id
          position.appendChild(option)
        })
        position.addEventListener('change',()=>commit(current=>{
          const from=current.slides.findIndex(item=>item.id===slide.id)
          const to=Number(position.value)-1
          if(!Number.isInteger(to)||from<0||from===to||to<0||to>=current.slides.length)return current
          const slides=current.slides.slice()
          const [moved]=slides.splice(from,1)
          slides.splice(to,0,moved)
          return {...current,slides}
        },position),{signal:controls.signal})
        root.appendChild(picker(carouselLabel('slidePosition','Slide position'),position))
      }

      /** @param {(slide: CarouselSlide) => CarouselSlide} update @param {TextControl} source */
      const updateSlide=(update, source)=>commit(current=>({
        ...current,
        slides:current.slides.map(item=>item.id===slide.id?update(item):item),
      }),source)
      if(slide.type==='html'){
        const html=field(
          context.t(carouselLabel('htmlEditorLabel','HTML')),
          slide.html||'',
          (value,input)=>{
            const safe=sanitizeRawHtml(value,document)
            updateSlide(item=>({...item,html:safe}),input)
          },
          {multiline:true},
        )
        root.appendChild(html.wrapper)
      }else{
        const embedded=/^(?:data|blob):/i.test(slide.src||'')
        const source=field(
          context.t(carouselLabel('source','Source URL')),
          embedded?'':(slide.src||''),
          (value,input)=>{
            const url=sanitizeMediaUrl(value)
            if(!url){
              input.value=embedded?'':(slide.src||'')
              return
            }
            updateSlide(item=>({...item,src:url}),input)
          },
          {placeholder:embedded?context.t(carouselLabel('embeddedSource','Local file — enter URL to replace')):'https://'},
        )
        if(embedded)source.input.dataset.oeEmbeddedSource='true'
        root.appendChild(source.wrapper)

        const alt=field(
          context.t(carouselLabel('alt','Alternative text')),
          slide.alt||'',
          (value,input)=>updateSlide(item=>({...item,alt:String(value)}),input),
        )
        root.appendChild(alt.wrapper)

        if(slide.type==='video'){
          const poster=field(
            context.t(carouselLabel('poster','Poster URL')),
            slide.poster||'',
            (value,input)=>{
              const url=sanitizeMediaUrl(value)
              if(!url&&String(value).trim())return
              updateSlide(item=>{
                const next={...item}
                if(url)next.poster=url
                else delete next.poster
                return next
              },input)
            },
            {placeholder:'https://'},
          )
          root.appendChild(poster.wrapper)
        }
      }
    }

    const behavior=document.createElement('div')
    behavior.className='oe-carousel-block__settings-title'
    behavior.textContent=context.t(carouselLabel('behavior','Behavior'))
    root.appendChild(behavior)

    const switches=document.createElement('div')
    switches.className='oe-carousel-block__switches'
    for(const key of /** @type {const} */ (['loop','autoplay','navigation','pagination','thumbnails'])){
      const line=document.createElement('label')
      line.className='oe-carousel-block__switch locus-switch'
      const text=document.createElement('span')
      text.textContent=context.t(carouselLabel(key,key[0].toUpperCase()+key.slice(1)))
      const input=document.createElement('input')
      input.type='checkbox'
      input.className='locus-switch__input oe-switch'
      input.checked=data.options[key]===true
      if(key==='autoplay'&&data.options.plugins?.autoScroll){
        input.disabled=true
        input.title=context.t(carouselLabel('autoplayUnavailable','Turn off continuous scroll to enable autoplay.'))
      }
      input.addEventListener('change',()=>commit(current=>({
        ...current,
        options:{...current.options,[key]:input.checked},
      }),input),{signal:controls.signal})
      line.append(text,input)
      switches.appendChild(line)
    }
    root.appendChild(switches)

    const delay=field(
      context.t(carouselLabel('autoplayDelay','Autoplay delay, ms')),
      String(data.options.autoplayDelay??3000),
      (value,input)=>{
        const next=Number(value)
        if(!Number.isFinite(next)||next<=0){
          input.value=String(data.options.autoplayDelay??3000)
          return
        }
        commit(current=>({...current,options:{...current.options,autoplayDelay:next}}),input)
      },
      {type:'number'},
    )
    root.appendChild(delay.wrapper)

    const aspect=field(
      context.t(carouselLabel('aspectRatio','Aspect ratio')),
      data.options.aspectRatio||'',
      (value,input)=>{
        const normalized=normalizeCarouselAspectRatio(value)
        if(!normalized&&String(value).trim()){
          input.value=data.options.aspectRatio||''
          return
        }
        commit(current=>{
          const options={...current.options}
          if(normalized)options.aspectRatio=normalized
          else delete options.aspectRatio
          return {...current,options}
        },input)
      },
      {placeholder:'16 / 9'},
    )
    root.appendChild(aspect.wrapper)
    appendAdvancedSettings(root,context,options,controls.signal,selectedId,render)
  }

  render()
  if(signal&&!signal.aborted)signal.addEventListener('abort',()=>controls?.abort(),{once:true})
  return root
}
