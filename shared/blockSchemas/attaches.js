// @ts-check
import { ATTACH_VARIANTS } from '../blockOptions.js'
import { createVersionedDataSchema } from '../versionedDataSchema.js'
import { canonicalUrl, isRecord } from './helpers.js'

/** @type {ReturnType<typeof createVersionedDataSchema<import('../blockDataTypes.js').AttachesData>>} */
export const attachesDataSchema = createVersionedDataSchema({
  currentVersion: 2,
  createDefault: /** @returns {import('../blockDataTypes.js').AttachesData} */ () => ({ files: [], variant: 'f' }),
  normalize(input) {
    if (!isRecord(input)) throw new TypeError('Attaches data must be an object')
    if (!Array.isArray(input.files)) throw new TypeError('Attaches files must be an array')
    const ids=new Set()
    const files = input.files.map(file => {
      if (!isRecord(file)) throw new TypeError('Attachment file must be an object')
      if(typeof file.id!=='string'||!file.id)throw new TypeError('Attachment file requires a stable id')
      if(ids.has(file.id))throw new Error('Duplicate attachment file id: '+file.id)
      ids.add(file.id)
      if (typeof file.name !== 'string') throw new TypeError('Attachment name must be a string')
      if (typeof file.extension !== 'string') throw new TypeError('Attachment extension must be a string')
      if (typeof file.size !== 'number' || !Number.isFinite(file.size) || file.size < 0) {
        throw new TypeError('Attachment size must be a finite non-negative number')
      }
      return {
        id:file.id,
        url: canonicalUrl(typeof file.url === 'string' ? file.url : '', 'download', { allowEmpty: false }),
        name: file.name,
        extension: file.extension,
        size: file.size,
      }
    })
    const variant = typeof input.variant === 'string' && ATTACH_VARIANTS.includes(input.variant) ? /** @type {import('../blockDataTypes.js').AttachesData['variant']} */ (input.variant) : 'f'
    return { files, variant }
  },
})
