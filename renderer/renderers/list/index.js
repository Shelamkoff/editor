// @ts-check
import { listDataSchema } from '../../../shared/blockSchemas/list.js'
import { registerBundledRendererStyle } from '../../bundledStyles.js'

const styles = registerBundledRendererStyle(new URL('./styles.css', import.meta.url).href)

/**
 * List block renderer for the Rector document format.
 * Data: { style: 'ordered' | 'unordered', items: Array<{ id: string, text: string }> }
 * @param {string} classPrefix
 * @param {Record<string, import('../../../shared/localeTypes').LocaleValue>} _locale
 * @returns {import('../../runtimeTypes.js').BlockRendererDefinition<import('../../../shared/blockDataTypes.js').ListBlock>}
 */
export function createListRenderer(classPrefix, _locale) {
  return {
    type: 'list',
    schema: listDataSchema,
    styles: [styles],

    /**
     * @param {import('../../../shared/blockDataTypes.js').ListBlock} block
     * @param {import('../../runtimeTypes.js').InlineParser} parseInline
     * @returns {HTMLElement}
     */
    render(block, parseInline, context = { ownerDocument: globalThis.document }) {
      const { style, items } = block.data

      const tag = style === 'ordered' ? 'ol' : 'ul'
      const list = context.ownerDocument.createElement(tag)
      list.className = `${classPrefix}-list ${classPrefix}-list--${style}`

      for (const item of items) {
        const li = context.ownerDocument.createElement('li')
        li.className = `${classPrefix}-list__item`
        li.appendChild(parseInline(item.text))
        list.appendChild(li)
      }

      return list
    },
  }
}
