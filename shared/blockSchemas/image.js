// @ts-check
import { createVersionedDataSchema } from '../versionedDataSchema.js'
import { canonicalUrl, isRecord, positiveNumber, stringMap, text } from './helpers.js'

/** @import { ImageData, ImageStyles } from '../blockDataTypes.js' */
/** @type {ReturnType<typeof createVersionedDataSchema<Required<ImageData>>>
 *   & ReturnType<typeof createVersionedDataSchema<Omit<ImageData, 'styles'> & { styles?: ImageStyles | Record<string, string> }>>} */
export const imageDataSchema = createVersionedDataSchema({
  currentVersion: 1,
  createDefault: /** @returns {Required<ImageData>} */ () => ({
    file: { url: '' },
    caption: '',
    withBorder: false,
    expanded: false,
    withBackground: false,
    styles: {},
  }),
  normalize(input) {
    if (!isRecord(input)) throw new TypeError('Image data must be an object')
    const file = input.file
    if (!isRecord(file)) throw new TypeError('Image file must be an object')
    const url = canonicalUrl(file.url, 'media')
    /** @type {ImageData['file']} */
    const normalizedFile = { url }
    const width = positiveNumber(file.width)
    const height = positiveNumber(file.height)
    if (width) normalizedFile.width = width
    if (height) normalizedFile.height = height
    return {
      file: normalizedFile,
      caption: text(input.caption),
      withBorder: input.withBorder === true,
      expanded: input.expanded === true,
      withBackground: input.withBackground === true,
      styles: stringMap(input.styles),
    }
  },
  mapRichText(data, transform) {
    data.caption = transform(data.caption, 'caption')
  },
})
