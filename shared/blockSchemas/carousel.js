// @ts-check
import { normalizeCarouselSettings } from '../carouselSettings.js'
import { createVersionedDataSchema } from '../versionedDataSchema.js'
import { canonicalUrl, isRecord, text } from './helpers.js'

export const carouselDataSchema=createVersionedDataSchema({
  currentVersion:1,
  createDefault: /** @returns {import('../blockDataTypes.js').CarouselData} */ ()=>({
    slides:[],
    options:{
      loop:false,
      autoplay:false,
      autoplayDelay:3000,
      navigation:true,
      pagination:true,
      thumbnails:false,
    },
  }),
  normalize(input){
    if(!isRecord(input))throw new TypeError('Carousel data must be an object')
    if(!Array.isArray(input.slides))throw new TypeError('Carousel slides must be an array')
    const ids=new Set()
    const slides=input.slides.map(slide=>{
      if(!isRecord(slide)||typeof slide.id!=='string'||!slide.id)throw new TypeError('Carousel slide requires a stable id')
      if(ids.has(slide.id))throw new Error('Duplicate carousel slide id: '+slide.id)
      ids.add(slide.id)
      const type=slide.type
      if(type!=='image'&&type!=='video'&&type!=='html')throw new TypeError('Carousel slide type must be image, video or html')
      /** @type {import('../blockDataTypes.js').CarouselSlide} */
      const result={id:slide.id,type}
      if(type==='html'){
        if(typeof slide.html!=='string')throw new TypeError('Carousel HTML slide requires html')
        result.html=slide.html
      }else{
        result.src=canonicalUrl(typeof slide.src==='string'?slide.src:'','media',{allowEmpty:false})
        result.alt=text(slide.alt)
        if(type==='video')result.poster=canonicalUrl(typeof slide.poster==='string'?slide.poster:'','media')
      }
      result.caption=text(slide.caption)
      if(Object.hasOwn(slide,'thumb'))result.thumb=canonicalUrl(slide.thumb,'media',{allowEmpty:false})
      if(Object.hasOwn(slide,'lazy')){
        if(typeof slide.lazy!=='boolean')throw new TypeError('Carousel slide lazy must be a boolean')
        result.lazy=slide.lazy
      }
      if(Object.hasOwn(slide,'meta')){
        if(!isRecord(slide.meta))throw new TypeError('Carousel slide meta must be an object')
        result.meta=slide.meta
      }
      return result
    })
    return {slides,options:normalizeCarouselSettings(input.options,slides.length)}
  },
  mapRichText(data,transform){
    data.slides=data.slides.map(slide=>({
      ...slide,
      caption:transform(slide.caption ?? '','slide:'+slide.id+':caption'),
    }))
  },
})
