// @ts-check
import { mediaLabel } from '../../../shared/mediaLabel.js'
import { imageDataSchema } from '../../../shared/blockSchemas/image.js'
import { setSafeUrlAttribute } from '../../../shared/sanitize/sanitizeUrl.js'
import { registerBundledRendererStyle } from '../../bundledStyles.js'

const styles = registerBundledRendererStyle(new URL('./styles.css', import.meta.url).href)

/**
 * Apply user-configured inline styles to the image and figure.
 * Width-related styles are skipped when expanded mode is active.
 * @param {HTMLImageElement} img
 * @param {HTMLElement} figure
 * @param {import('../../../shared/blockDataTypes.js').ImageStyles} styles
 * @param {boolean} [expanded]
 * @param {boolean} [withBackground]
 * @returns {void}
 */
function applyInlineStyles(img, figure, styles, expanded, withBackground) {
  if (styles.objectFit) img.style.objectFit = styles.objectFit
  if (styles.objectPosition) img.style.objectPosition = styles.objectPosition
  if (styles.height) img.style.height = styles.height
  if (styles.maxHeight) img.style.maxHeight = styles.maxHeight
  if (styles.minHeight) img.style.minHeight = styles.minHeight

  if (!expanded) {
    if (styles.width) img.style.width = styles.width
    if (styles.maxWidth) img.style.maxWidth = styles.maxWidth
    if (styles.minWidth) img.style.minWidth = styles.minWidth
  }

  if (styles.borderStyle && styles.borderStyle !== 'none') {
    img.style.borderStyle = styles.borderStyle
    img.style.borderWidth = styles.borderWidth || '1px'
    img.style.borderColor = styles.borderColor || '#2e2e35'
  }
  if (styles.borderRadius) img.style.borderRadius = styles.borderRadius

  if (styles.backgroundColor && withBackground) figure.style.backgroundColor = styles.backgroundColor
}

/**
 * Image block renderer
 * @param {string} classPrefix
 * @param {Record<string, import('../../../shared/localeTypes').LocaleValue>} _locale
 * @returns {import('../../runtimeTypes.js').BlockRendererDefinition<import('../../../shared/blockDataTypes.js').ImageBlock>}
 */
export function createImageRenderer(classPrefix, _locale) {
  return {
    type: 'image',
    schema: imageDataSchema,
    styles: [styles],

    /**
     * @param {import('../../../shared/blockDataTypes.js').ImageBlock} block
     * @param {import('../../runtimeTypes.js').InlineParser} parseInline
     * @returns {HTMLElement}
     */
    render(block, parseInline, context = { ownerDocument: globalThis.document }) {
      const { file, caption, withBorder, expanded, withBackground, styles } = block.data

      const figure = context.ownerDocument.createElement('figure')
      figure.className = `${classPrefix}-image`

      if (withBorder) figure.classList.add(`${classPrefix}-image--bordered`)
      if (expanded) figure.classList.add(`${classPrefix}-image--expanded`)
      if (withBackground) figure.classList.add(`${classPrefix}-image--background`)

      const img = context.ownerDocument.createElement('img')
      img.className = `${classPrefix}-image__picture`
      setSafeUrlAttribute(img, 'src', file.url, 'media')

      let figcaption = null
      if (caption) {
        figcaption = context.ownerDocument.createElement('figcaption')
        figcaption.className = `${classPrefix}-image__caption`
        figcaption.appendChild(parseInline(caption))
      }
      img.alt = figcaption ? mediaLabel(figcaption).trim() : ''

      if (file.width) img.width = file.width
      if (file.height) img.height = file.height

      img.loading = 'lazy'

      // Apply user-configured inline styles
      if (styles) applyInlineStyles(img, figure, styles, expanded, withBackground)

      figure.appendChild(img)

      if (figcaption) figure.appendChild(figcaption)

      return figure
    },
  }
}
