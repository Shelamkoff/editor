import { setTrustedHtml } from '../../../shared/sanitize/sanitizeHtml.js'
// @ts-check
import { spoilerDataSchema } from '../../../shared/blockSchemas/spoiler.js'
import { localeText } from '../locale.js'
import { registerBundledRendererStyle } from '../../bundledStyles.js'

const styles = registerBundledRendererStyle(new URL('./styles.css', import.meta.url).href)

// Tabler icon: eye-off
const ICON = '<svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M10.585 10.587a2 2 0 0 0 2.829 2.828"/><path d="M16.681 16.673a8.717 8.717 0 0 1-4.681 1.327c-3.6 0-6.6-2-9-6 1.272-2.12 2.712-3.678 4.32-4.674m2.86-1.146a9.055 9.055 0 0 1 1.82-.18c3.6 0 6.6 2 9 6-.666 1.11-1.379 2.067-2.138 2.87"/><path d="M3 3l18 18"/></svg>'
let spoilerSequence = 0

/**
 * Spoiler (hidden text) block renderer.
 * Mirrors editor plugin layout: card with header (toggle + label) + content section.
 *
 * @param {string} classPrefix
 * @param {Record<string, import('../../../shared/localeTypes').LocaleValue>} locale
 * @returns {import('../../runtimeTypes.js').BlockRendererDefinition<import('../../../shared/blockDataTypes.js').SpoilerBlock>}
 */
export function createSpoilerRenderer(classPrefix, /** @type {Record<string, import('../../../shared/localeTypes').LocaleValue>} */ locale) {
    const t = (/** @type {string} */ key, /** @type {string} */ fallback) => localeText(locale, key, fallback)
    const p = `${classPrefix}-spoiler`
    /** @type {WeakMap<HTMLElement, () => void>} */
    const disposers = new WeakMap()

    return {
        type: 'spoiler',
    schema: spoilerDataSchema,
        styles: [styles],

        /**
         * @param {import('../../../shared/blockDataTypes.js').SpoilerBlock} block
         * @param {import('../../runtimeTypes.js').InlineParser} parseInline
         * @returns {HTMLElement}
         */
        render(block, parseInline, context = { ownerDocument: globalThis.document }) {
            const { label, content } = block.data

            const wrapper = context.ownerDocument.createElement('div')
            wrapper.className = p

            // Header: toggle button + label
            const header = context.ownerDocument.createElement('div')
            header.className = `${p}__header`

            const toggle = context.ownerDocument.createElement('button')
            toggle.type = 'button'
            toggle.className = `${p}__toggle`
            setTrustedHtml(toggle, ICON)
            toggle.setAttribute('aria-label', t('renderer.spoiler.toggle', 'Toggle spoiler'))
            toggle.setAttribute('aria-expanded', 'false')
            toggle.querySelector('svg')?.setAttribute('aria-hidden', 'true')
            /** @type {HTMLElement | null} */
            let body = null
            const onClick = () => {
                if (!disposers.has(wrapper)) return
                const open = wrapper.classList.toggle(`${p}--open`)
                if (classPrefix !== 'editor' && wrapper.classList.contains('editor-spoiler')) {
                    wrapper.classList.toggle('editor-spoiler--open', open)
                }
                toggle.setAttribute('aria-expanded', String(open))
                if (body) body.hidden = !open
            }

            const labelEl = context.ownerDocument.createElement('div')
            labelEl.className = `${p}__label`
            if (label) {
                labelEl.appendChild(parseInline(label))
            }

            header.append(toggle, labelEl)
            wrapper.appendChild(header)

            // Hidden content
            if (content) {
                body = context.ownerDocument.createElement('div')
                body.className = `${p}__content`
                body.id = `${p}-content-${++spoilerSequence}`
                body.hidden = true
                toggle.setAttribute('aria-controls', body.id)
                body.appendChild(parseInline(content))
                wrapper.appendChild(body)
            }

            // Install only after successful inline parsing and construction.
            disposers.set(wrapper, () => toggle.removeEventListener('click', onClick))
            try {
                toggle.addEventListener('click', onClick)
            } catch (error) {
                disposers.delete(wrapper)
                toggle.removeEventListener('click', onClick)
                throw error
            }
            return wrapper
        },

        destroy(element) {
            const dispose = disposers.get(element)
            disposers.delete(element)
            dispose?.()
        },
    }
}
