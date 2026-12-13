// @ts-check
import { LINK_PREVIEW_TEMPLATES } from '../blockOptions.js'
import { createVersionedDataSchema } from '../versionedDataSchema.js'
import { canonicalUrl, isRecord, text } from './helpers.js'

/** @import { LinkPreviewData } from '../blockDataTypes.js' */
/** @type {ReturnType<typeof createVersionedDataSchema<Required<LinkPreviewData>>>
 *   & ReturnType<typeof createVersionedDataSchema<LinkPreviewData>>} */
export const linkPreviewDataSchema = createVersionedDataSchema({
  currentVersion: 1,
  createDefault: /** @returns {Required<LinkPreviewData>} */ () => ({
    url: '',
    title: '',
    description: '',
    image: '',
    favicon: '',
    domain: '',
    template: 'notion',
  }),
  normalize(input) {
    if (!isRecord(input)) throw new TypeError('Link preview data must be an object')
    const requested = input.template
    const template = LINK_PREVIEW_TEMPLATES.find(option => option === requested) ?? 'notion'
    return {
      url: canonicalUrl(input.url, 'external'),
      title: text(input.title),
      description: text(input.description),
      image: canonicalUrl(typeof input.image === 'string' ? input.image : '', 'media'),
      favicon: canonicalUrl(typeof input.favicon === 'string' ? input.favicon : '', 'media'),
      domain: text(input.domain),
      template,
    }
  },
})
