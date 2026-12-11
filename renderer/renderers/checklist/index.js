// @ts-check
import { checklistDataSchema } from '../../../shared/blockSchemas/checklist.js'
import { localeText } from '../locale.js'
import { registerBundledRendererStyle } from '../../bundledStyles.js'

const styles = registerBundledRendererStyle(new URL('./styles.css', import.meta.url).href)
const SHOW_ELEMENT_AND_TEXT = 5
const TEXT_NODE = 3

/** @param {HTMLElement} content */
function itemLabel(content) {
  const walker = content.ownerDocument.createTreeWalker(content, SHOW_ELEMENT_AND_TEXT)
  let text = ''
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    if (node.nodeName === 'BR') text += ' '
    else if (node.nodeType === TEXT_NODE) text += node.textContent ?? ''
  }
  return text.replace(/\s+/g, ' ').trim()
}

/**
 * Checklist block renderer
 * @param {string} classPrefix
 * @param {Record<string, import('../../../shared/localeTypes').LocaleValue>} locale
 * @returns {import('../../runtimeTypes.js').BlockRendererDefinition<import('../../../shared/blockDataTypes.js').ChecklistBlock>}
 */
export function createChecklistRenderer(classPrefix, locale) {
  const fallback = 'Checklist item'
  const emptyLabel = localeText(locale, 'renderer.checklist.item', fallback).trim() || fallback
  return {
    type: 'checklist',
    schema: checklistDataSchema,
    styles: [styles],

    /**
     * @param {import('../../../shared/blockDataTypes.js').ChecklistBlock} block
     * @param {import('../../runtimeTypes.js').InlineParser} parseInline
     * @returns {HTMLElement}
     */
    render(block, parseInline, context = { ownerDocument: globalThis.document }) {
      const { items } = block.data

      const ul = context.ownerDocument.createElement('ul')
      ul.className = `${classPrefix}-checklist`

      for (const item of items) {
        const li = context.ownerDocument.createElement('li')
        li.className = `${classPrefix}-checklist__item`

        if (item.checked) {
          li.classList.add(`${classPrefix}-checklist__item--checked`)
        }

        const checkbox = context.ownerDocument.createElement('span')
        checkbox.className = `${classPrefix}-checklist__checkbox`
        checkbox.setAttribute('role', 'checkbox')
        checkbox.setAttribute('aria-checked', String(item.checked))
        checkbox.setAttribute('aria-disabled', 'true')

        const content = context.ownerDocument.createElement('span')
        content.className = `${classPrefix}-checklist__text`
        content.appendChild(parseInline(item.text))
        checkbox.setAttribute('aria-label', itemLabel(content) || emptyLabel)

        li.appendChild(checkbox)
        li.appendChild(content)
        ul.appendChild(li)
      }

      return ul
    },
  }
}
