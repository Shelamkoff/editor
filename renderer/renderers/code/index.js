import { setTrustedHtml } from '../../../shared/sanitize/sanitizeHtml.js'
// @ts-check
import { CODE_DEFAULT_FONT_SIZE, codeDataSchema } from '../../../shared/blockSchemas/code.js'
import {
    getHighlightRuntime,
    highlightCode as highlightWithRuntime,
    loadHighlightRuntime,
} from '../../../shared/highlightRuntime.js'
import { escapeHtml } from '../../../shared/sanitize/escapeHtml.js'
import { localeText } from '../locale.js'
import { registerBundledRendererStyle } from '../../bundledStyles.js'
import { createCopyFeedback } from '../../../shared/copyFeedback.js'

const styles = registerBundledRendererStyle(new URL('./styles.css', import.meta.url).href)


/**
 * Highlight code with syntax highlighting
 * @param {string} code
 * @param {string} [language]
 * @returns {{ value: string; language: string }}
 */
function highlightCode(code, language) {
    const highlighted = highlightWithRuntime(code, language)
    if (highlighted) return highlighted
    return {
        value: escapeHtml(code),
        language: language && language !== 'auto' ? language : 'plaintext',
    }
}
// Tabler icons for copy button
const ICON_CLIPBOARD = `<svg xmlns="http://www.w3.org/2000/svg" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M9 5h-2a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2v-12a2 2 0 0 0-2-2h-2"/><path d="M9 3m0 2a2 2 0 0 1 2-2h2a2 2 0 0 1 2 2v0a2 2 0 0 1-2 2h-2a2 2 0 0 1-2-2z"/></svg>`
const ICON_CHECK = `<svg xmlns="http://www.w3.org/2000/svg" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M5 12l5 5l10-10"/></svg>`

/**
 * Code block renderer with syntax highlighting
 * Uses highlight.js for syntax highlighting with auto-detection
 * @see https://highlightjs.org/
 * @param {string} classPrefix
 * @param {Record<string, import('../../../shared/localeTypes').LocaleValue>} locale
 * @returns {import('../../runtimeTypes.js').BlockRendererDefinition<import('../../../shared/blockDataTypes.js').CodeBlock>}
 */
export function createCodeRenderer(classPrefix, /** @type {Record<string, import('../../../shared/localeTypes').LocaleValue>} */ locale) {
    /** @type {WeakMap<HTMLElement, ReturnType<typeof createCopyFeedback>>} */
    const copyFeedbacks = new WeakMap()
    /** @type {WeakSet<HTMLElement>} */
    const liveElements = new WeakSet()
    const t = (/** @type {string} */ key, /** @type {string} */ fallback) => localeText(locale, key, fallback)
    return {
        type: 'code',
    schema: codeDataSchema,
        styles: [styles],

        /**
         * @param {import('../../../shared/blockDataTypes.js').CodeBlock} block
         * @param {import('../../runtimeTypes.js').InlineParser} _parseInline
         * @param {import('../../runtimeTypes.js').RendererContext} context
         * @returns {HTMLElement}
         */
        render(block, _parseInline, context = { ownerDocument: globalThis.document }) {
            const { code, language, fontSize = CODE_DEFAULT_FONT_SIZE } = block.data
            const ownerDocument = context.ownerDocument
            const view = ownerDocument.defaultView
            const timerHost = view ?? globalThis

            const wrapper = ownerDocument.createElement('div')
            wrapper.className = `${classPrefix}-code`
            wrapper.style.setProperty('--er-code-font-size', fontSize + 'px')
            liveElements.add(wrapper)

            const highlighted = highlightCode(code, language)

            // Top bar: language label + copy button
            const bar = ownerDocument.createElement('div')
            bar.className = `${classPrefix}-code__bar`

            const langLabel = ownerDocument.createElement('span')
            langLabel.className = `${classPrefix}-code__lang`
            langLabel.textContent = (highlighted.language && highlighted.language !== 'plaintext') ? highlighted.language : ''
            bar.appendChild(langLabel)

            const copyBtn = ownerDocument.createElement('button')
            copyBtn.type = 'button'
            copyBtn.className = `${classPrefix}-code__copy`
            setTrustedHtml(copyBtn, ICON_CLIPBOARD)
            copyBtn.title = t('renderer.code.copy', 'Copy code')
            const setCopyFeedback = active => {
                copyBtn.classList.toggle(`${classPrefix}-code__copy--success`, active)
                if (classPrefix !== 'editor' && copyBtn.classList.contains('editor-code__copy')) {
                    copyBtn.classList.toggle('editor-code__copy--success', active)
                }
            }

            const ownsCopyButton = () => liveElements.has(wrapper)
                && copyBtn.parentNode === bar && bar.parentNode === wrapper
            const feedback = createCopyFeedback(timerHost, ownsCopyButton, active => {
                setTrustedHtml(copyBtn, active ? ICON_CHECK : ICON_CLIPBOARD)
                if (ownsCopyButton()) setCopyFeedback(active)
            }, 2000)
            if (liveElements.has(wrapper)) copyFeedbacks.set(wrapper, feedback)

            copyBtn.addEventListener('click', async () => {
                if (!ownsCopyButton()) return
                try {
                    const clipboard = (view?.navigator ?? navigator).clipboard
                    const write = clipboard?.writeText
                    if (typeof write !== 'function' || !ownsCopyButton()) return
                    await Reflect.apply(write, clipboard, [code])
                    feedback.show()
                } catch {
                    // Clipboard API unavailable (HTTP without localhost)
                }
            })

            bar.appendChild(copyBtn)
            wrapper.appendChild(bar)

            // Code content
            const pre = ownerDocument.createElement('pre')
            pre.className = `${classPrefix}-code__pre`

            const codeElement = ownerDocument.createElement('code')
            codeElement.className = `${classPrefix}-code__content hljs language-${highlighted.language}`
            setTrustedHtml(codeElement, highlighted.value)

            if (!getHighlightRuntime()) {
                const ownsCode = () => liveElements.has(wrapper) && wrapper.ownerDocument === ownerDocument
                    && pre.parentNode === wrapper && codeElement.parentNode === pre
                void loadHighlightRuntime().then(() => {
                    if (!ownsCode()) return
                    const loaded = highlightCode(code, language)
                    // Provider hooks can dispose the output or move its nodes.
                    if (!ownsCode()) return
                    if (langLabel.parentNode === bar && bar.parentNode === wrapper) {
                        langLabel.textContent = (loaded.language && loaded.language !== 'plaintext') ? loaded.language : ''
                    }
                    const bundledAlias = classPrefix !== 'editor' && codeElement.classList.contains('editor-code__content')
                    codeElement.className = `${classPrefix}-code__content hljs language-${loaded.language}${bundledAlias ? ' editor-code__content' : ''}`
                    setTrustedHtml(codeElement, loaded.value)
                }).catch(() => {
                    // Safe escaped fallback is already rendered.
                })
            }

            pre.appendChild(codeElement)
            wrapper.appendChild(pre)

            return wrapper
        },
        destroy(element) {
            liveElements.delete(element)
            const feedback = copyFeedbacks.get(element)
            copyFeedbacks.delete(element)
            feedback?.destroy()
        },
    }
}
