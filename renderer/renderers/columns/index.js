// @ts-check
import { columnsDataSchema } from '../../../shared/blockSchemas/columns.js'
import { registerBundledRendererStyle } from '../../bundledStyles.js'

const styles = registerBundledRendererStyle(new URL('./styles.css', import.meta.url).href)

/** @type {Record<string, string>} */
const LAYOUT_GRIDS = {
    '1-1': '1fr 1fr',
    '1-2': '1fr 2fr',
    '2-1': '2fr 1fr',
    '1-1-1': '1fr 1fr 1fr',
}

/**
 * Columns layout block renderer
 * @param {string} classPrefix
 * @param {Record<string, import('../../../shared/localeTypes').LocaleValue>} _locale
 * @returns {import('../../runtimeTypes.js').BlockRendererDefinition<import('../../../shared/blockDataTypes.js').ColumnsBlock>}
 */
export function createColumnsRenderer(classPrefix, _locale) {
    return {
        type: 'columns',
    schema: columnsDataSchema,
        styles: [styles],

        /**
         * @param {import('../../../shared/blockDataTypes.js').ColumnsBlock} block
         * @param {import('../../runtimeTypes.js').InlineParser} parseInline
         * @returns {HTMLElement}
         */
        render(block, parseInline, context = { ownerDocument: globalThis.document }) {
            const { columns, layout } = block.data

            const wrapper = context.ownerDocument.createElement('div')
            wrapper.className = `${classPrefix}-columns`
            wrapper.style.display = 'grid'
            wrapper.style.gridTemplateColumns = Object.hasOwn(LAYOUT_GRIDS, layout) ? LAYOUT_GRIDS[layout] : '1fr 1fr'
            wrapper.style.gap = '1rem'

            for (const col of columns) {
                const colEl = context.ownerDocument.createElement('div')
                colEl.className = `${classPrefix}-columns__col`
                if (col.content) {
                    colEl.appendChild(parseInline(col.content))
                }
                wrapper.appendChild(colEl)
            }

            return wrapper
        },
    }
}
