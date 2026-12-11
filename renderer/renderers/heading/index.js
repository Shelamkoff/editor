// @ts-check
import { headingDataSchema } from '../../../shared/blockSchemas/heading.js'
import { registerBundledRendererStyle } from '../../bundledStyles.js'

const styles = registerBundledRendererStyle(new URL('./styles.css', import.meta.url).href)

/**
 * Heading block renderer for the Rector document format.
 * Block type: 'heading' (not 'header')
 * @param {string} classPrefix
 * @param {Record<string, import('../../../shared/localeTypes').LocaleValue>} _locale
 * @returns {import('../../runtimeTypes.js').BlockRendererDefinition<import('../../../shared/blockDataTypes.js').HeadingBlock>}
 */
export function createHeaderRenderer(classPrefix, _locale) {
  return {
    type: 'heading',
    schema: headingDataSchema,
    styles: [styles],

    /**
     * @param {import('../../../shared/blockDataTypes.js').HeadingBlock} block
     * @param {import('../../runtimeTypes.js').InlineParser} parseInline
     * @returns {HTMLElement}
     */
    render(block, parseInline, context = { ownerDocument: globalThis.document }) {
      const { level, text } = block.data

      const heading = context.ownerDocument.createElement(`h${level}`)
      heading.className = `${classPrefix}-header ${classPrefix}-header--level-${level}`
      heading.appendChild(parseInline(text))

      return heading
    },
  }
}
