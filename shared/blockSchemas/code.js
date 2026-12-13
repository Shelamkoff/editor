// @ts-check
import { createVersionedDataSchema } from '../versionedDataSchema.js'

export const CODE_DEFAULT_FONT_SIZE = 13
export const CODE_FONT_SIZES = Object.freeze([12, 13, 14, 16, 18, 20, 24])

/** @import { CodeData } from '../blockDataTypes.js' */
/** @type {ReturnType<typeof createVersionedDataSchema<CodeData & { language: string }>>
 *   & ReturnType<typeof createVersionedDataSchema<CodeData>>} */
export const codeDataSchema=createVersionedDataSchema({
  currentVersion:1,
  createDefault:()=>({code:'',language:'auto'}),
  normalize(input){
    if(typeof input?.code!=='string')throw new TypeError('Code value must be a string')
    if(input?.language!==undefined&&typeof input.language!=='string')throw new TypeError('Code language must be a string')
    const data={code:input.code,language:input.language||'auto'}
    const fontSize=input.fontSize
    return fontSize!==CODE_DEFAULT_FONT_SIZE&&CODE_FONT_SIZES.includes(fontSize) ? {...data,fontSize} : data
  },
})
