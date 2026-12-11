// @ts-check
import { delimiterDataSchema } from '../../../shared/blockSchemas/delimiter.js'
import { registerBundledRendererStyle } from '../../bundledStyles.js'

const styles = registerBundledRendererStyle(new URL('./styles.css', import.meta.url).href)

/**
 * Delimiter block renderer
 * @param {string} classPrefix
 * @param {Record<string, import('../../../shared/localeTypes').LocaleValue>} _locale
 * @returns {import('../../runtimeTypes.js').BlockRendererDefinition<import('../../../shared/blockDataTypes.js').DelimiterBlock>}
 */
export function createDelimiterRenderer(classPrefix, _locale) {
  return {
    type: 'delimiter',
    schema: delimiterDataSchema,
    styles: [styles],

    /**
     * @param {import('../../../shared/blockDataTypes.js').DelimiterBlock} _block
     * @param {import('../../runtimeTypes.js').InlineParser} _parseInline
     * @returns {HTMLElement}
     */
    render(_block, _parseInline, context = { ownerDocument: globalThis.document }) {
      const hr = context.ownerDocument.createElement('hr')
      hr.className = `${classPrefix}-delimiter`
      return hr
    },
  }
}
