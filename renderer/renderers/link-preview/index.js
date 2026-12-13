import { setTrustedHtml } from '../../../shared/sanitize/sanitizeHtml.js'
// @ts-check
import { linkPreviewDataSchema } from '../../../shared/blockSchemas/linkPreview.js'
import { sanitizeUrl, setSafeUrlAttribute } from '../../../shared/sanitize/sanitizeUrl.js'
import { registerBundledRendererStyle } from '../../bundledStyles.js'

const styles = registerBundledRendererStyle(new URL('./styles.css', import.meta.url).href)

// Tabler icon: external-link
const ICON_EXTERNAL = `<svg xmlns="http://www.w3.org/2000/svg" width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 6h-6a2 2 0 0 0-2 2v10a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2v-6"/><path d="M11 13l9-9"/><path d="M15 4h5v5"/></svg>`

const TEMPLATES = ['horizontal', 'compact', 'large-top', 'minimal', 'twitter', 'notion', 'split']

/**
 * Link preview (bookmark) block renderer with 7 templates support.
 * Mirrors the editor plugin: horizontal, compact, large-top, minimal, twitter, notion, split.
 *
 * @param {string} classPrefix
 * @param {Record<string, import('../../../shared/localeTypes').LocaleValue>} _locale
 * @returns {import('../../runtimeTypes.js').BlockRendererDefinition<import('../../../shared/blockDataTypes.js').LinkPreviewBlock>}
 */
export function createLinkPreviewRenderer(classPrefix, _locale) {
    const p = `${classPrefix}-link-preview`

    return {
        type: 'linkPreview',
    schema: linkPreviewDataSchema,
        styles: [styles],

        /**
         * @param {import('../../../shared/blockDataTypes.js').LinkPreviewBlock} block
         * @param {import('../../runtimeTypes.js').InlineParser} _parseInline
         * @returns {HTMLElement}
         */
        render(block, _parseInline, context = { ownerDocument: globalThis.document }) {
            const { url, title, description, image, favicon, domain } = block.data
            const requestedTpl = block.data.template
            const tpl = (requestedTpl && TEMPLATES.includes(requestedTpl)) ? requestedTpl : 'notion'

            const card = context.ownerDocument.createElement('a')
            card.className = `${p} ${p}--${tpl}`
            const href = sanitizeUrl(url, {
                policy: 'external', allowRelative: false, fallback: '',
            })
            if (href) card.href = href
            card.target = '_blank'
            card.rel = 'noopener noreferrer'

            // Notion: large favicon before content
            if (tpl === 'notion' && favicon) {
                const bigFav = context.ownerDocument.createElement('img')
                bigFav.className = `${p}__favicon-large`
                setSafeUrlAttribute(bigFav, 'src', favicon || '', 'media')
                bigFav.width = 32
                bigFav.height = 32
                bigFav.alt = ''
                bigFav.loading = 'lazy'
                card.appendChild(bigFav)
            }

            // Content
            const content = context.ownerDocument.createElement('div')
            content.className = `${p}__content`

            const titleText = title || url
            const titleEl = context.ownerDocument.createElement('div')
            titleEl.className = `${p}__title`
            titleEl.textContent = titleText
            content.appendChild(titleEl)

            if (description) {
                const descEl = context.ownerDocument.createElement('div')
                descEl.className = `${p}__desc`
                descEl.textContent = description
                content.appendChild(descEl)
            }

            // Domain line
            const domainLine = context.ownerDocument.createElement('div')
            domainLine.className = `${p}__domain`

            // Favicon (not for notion — it has large favicon instead)
            if (favicon && tpl !== 'notion') {
                const fav = context.ownerDocument.createElement('img')
                fav.className = `${p}__favicon`
                setSafeUrlAttribute(fav, 'src', favicon, 'media')
                fav.width = 14
                fav.height = 14
                fav.alt = ''
                fav.loading = 'lazy'
                domainLine.appendChild(fav)
            }

            const domainText = context.ownerDocument.createElement('span')
            domainText.textContent = domain || (href ? new URL(href).hostname : '')
            domainLine.appendChild(domainText)

            const ext = context.ownerDocument.createElement('span')
            ext.className = `${p}__external`
            setTrustedHtml(ext, ICON_EXTERNAL)
            domainLine.appendChild(ext)

            content.appendChild(domainLine)
            card.appendChild(content)

            // Image (not for minimal/notion templates)
            if (image && tpl !== 'minimal' && tpl !== 'notion') {
                const imgWrap = context.ownerDocument.createElement('div')
                imgWrap.className = `${p}__image`
                const img = context.ownerDocument.createElement('img')
                setSafeUrlAttribute(img, 'src', image, 'media')
                img.alt = title || ''
                img.loading = 'lazy'
                imgWrap.appendChild(img)
                card.appendChild(imgWrap)
            }

            return card
        },
    }
}
