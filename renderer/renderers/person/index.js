import { setTrustedHtml } from '../../../shared/sanitize/sanitizeHtml.js'
// @ts-check
import { personDataSchema } from '../../../shared/blockSchemas/person.js'
import { Carousel, createSwipe, carouselStylesUrl } from '@shelamkoff/carousel'
import { setSafeUrlAttribute } from '../../../shared/sanitize/sanitizeUrl.js'
import { requiresTrustedHtml } from '../../../shared/sanitize/trustedHtml.js'
import { localeText } from '../locale.js'
import { createDerivedRendererClassName, registerBundledRendererStyle } from '../../bundledStyles.js'

const styles = registerBundledRendererStyle(new URL('./styles.css', import.meta.url).href)
const carouselStyles = carouselStylesUrl

const ICON_LEFT = '<svg xmlns="http://www.w3.org/2000/svg" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><path d="M15 6l-6 6l6 6"/></svg>'
const ICON_RIGHT = '<svg xmlns="http://www.w3.org/2000/svg" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><path d="M9 6l6 6l-6 6"/></svg>'

/** @type {Record<string, string>} */
const SOCIAL_ICONS = Object.assign(Object.create(null), {
    website: `<svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="10"/><path d="M2 12h20"/><path d="M12 2a15.3 15.3 0 0 1 4 10 15.3 15.3 0 0 1-4 10 15.3 15.3 0 0 1-4-10 15.3 15.3 0 0 1 4-10z"/></svg>`,
    twitter: `<svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M4 4l11.733 16h4.267l-11.733-16z"/><path d="M4 20l6.768-6.768m2.46-2.46l6.772-6.772"/></svg>`,
    github: `<svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M9 19c-4.3 1.4-4.3-2.5-6-3m12 5v-3.5c0-1 .1-1.4-.5-2 2.8-.3 5.5-1.4 5.5-6a4.6 4.6 0 0 0-1.3-3.2 4.2 4.2 0 0 0-.1-3.2s-1.1-.3-3.5 1.3a12.3 12.3 0 0 0-6.2 0C6.5 2.8 5.4 3.1 5.4 3.1a4.2 4.2 0 0 0-.1 3.2A4.6 4.6 0 0 0 4 9.5c0 4.6 2.7 5.7 5.5 6-.6.6-.6 1.2-.5 2V21"/></svg>`,
    telegram: `<svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M15 10l-4 4l6 6l4-16l-18 7l4 2l2 6l3-4"/></svg>`,
    linkedin: `<svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="4" y="4" width="16" height="16" rx="2"/><path d="M8 11v5"/><path d="M8 8v.01"/><path d="M12 16v-5"/><path d="M16 16v-3a2 2 0 1 0-4 0"/></svg>`,
})

/**
 * Person/author card block renderer — supports multi-person with carousel
 * @param {string} classPrefix
 * @param {Record<string, import('../../../shared/localeTypes').LocaleValue>} locale
 * @returns {import('../../types').BlockRendererDefinition<import('../../../shared/blockDataTypes.js').PersonBlock>}
 */
export function createPersonRenderer(classPrefix, /** @type {Record<string, import('../../../shared/localeTypes').LocaleValue>} */ locale) {
    const t = (/** @type {string} */ key, /** @type {string} */ fallback) => localeText(locale, key, fallback)
    const p = `${classPrefix}-person`
    const mounted = new WeakMap()

    return {
        type: 'person',
    schema: personDataSchema,
        styles: [styles, carouselStyles],

        /**
         * @param {import('../../../shared/blockDataTypes.js').PersonBlock} block
         * @param {import('../../types').InlineParser} parseInline
         * @param {import('../../types').RendererContext} context
         * @returns {HTMLElement}
         */
        render(block, parseInline, context = { ownerDocument: globalThis.document }) {
            const persons = /** @type {any[]} */ (block.data.persons || [])
            const ownerDocument = context.ownerDocument

            const wrapper = ownerDocument.createElement('div')
            wrapper.className = p
            /** @type {{ observer: ResizeObserver | null, carousel: Carousel | null }} */
            const resources = { observer: null, carousel: null }
            mounted.set(wrapper, resources)

            if (persons.length <= 1) {
                const person = persons[0] || block.data
                wrapper.appendChild(renderCard(person, parseInline, p, t, ownerDocument))
            } else {
                const carouselContainer = ownerDocument.createElement('div')
                carouselContainer.className = `${p}__carousel`
                wrapper.appendChild(carouselContainer)

                // Detached render output must already contain every profile.
                // Measurement only upgrades this readable list to a carousel.
                const list = ownerDocument.createElement('div')
                list.className = `${p}__list`
                const cards = persons.map(person => renderCard(person, parseInline, p, t, ownerDocument))
                list.append(...cards)
                carouselContainer.appendChild(list)

                // @shelamkoff/carousel 1.x is not safe to initialize in a
                // foreign realm and writes plain strings to HTML sinks. Under
                // require-trusted-types-for that third-party runtime would
                // throw. Preserve every person through the native flex-list
                // fallback in either environment; the ordinary same-realm
                // non-enforced path keeps the responsive interactive carousel.
                if (ownerDocument !== globalThis.document || requiresTrustedHtml(ownerDocument)) {
                    return wrapper
                }

                const slides = cards.map(card => ({
                    content: () => {
                        if (mounted.get(wrapper) !== resources || list.parentNode !== carouselContainer || card.parentNode !== list) {
                            throw new Error('Person card left its renderer before carousel mounting')
                        }
                        return card
                    },
                }))

                const CARD_W = 300
                const GAP = 16
                const ResizeObserverCtor = ownerDocument.defaultView?.ResizeObserver ?? globalThis.ResizeObserver
                if (!ResizeObserverCtor) return wrapper
                const ro = new ResizeObserverCtor(() => {
                    if (mounted.get(wrapper) !== resources) return
                    if (carouselContainer.parentNode !== wrapper || list.parentNode !== carouselContainer || cards.some(card => card.parentNode !== list)) return
                    if (!carouselContainer.offsetWidth) return
                    ro.disconnect()

                    const totalW = persons.length * CARD_W + (persons.length - 1) * GAP

                    if (totalW <= carouselContainer.offsetWidth) {
                        return
                    }

                    const slidesPerView = Math.max(1, Math.floor(carouselContainer.offsetWidth / (CARD_W + GAP)))
                    const carousel = new Carousel(carouselContainer, slides, {
                        slidesPerView,
                        gap: GAP,
                        loop: persons.length > slidesPerView,
                        plugins: [createSwipe()],
                    })
                    if (mounted.get(wrapper) !== resources || carouselContainer.parentNode !== wrapper || list.parentNode !== carouselContainer) {
                        carousel.destroy()
                        return
                    }
                    resources.carousel = carousel
                    list.remove()

                    const className = createDerivedRendererClassName(wrapper, classPrefix, 'person')
                    const nav = ownerDocument.createElement('div')
                    nav.className = className('__nav')
                    const prevBtn = ownerDocument.createElement('button')
                    prevBtn.type = 'button'
                    prevBtn.className = className('__nav-btn')
                    setTrustedHtml(prevBtn, ICON_LEFT)
                    prevBtn.setAttribute('aria-label', t('renderer.person.previous', 'Previous person'))
                    prevBtn.querySelector('svg')?.setAttribute('aria-hidden', 'true')
                    prevBtn.addEventListener('click', () => carousel.prev())
                    const nextBtn = ownerDocument.createElement('button')
                    nextBtn.type = 'button'
                    nextBtn.className = className('__nav-btn')
                    setTrustedHtml(nextBtn, ICON_RIGHT)
                    nextBtn.setAttribute('aria-label', t('renderer.person.next', 'Next person'))
                    nextBtn.querySelector('svg')?.setAttribute('aria-hidden', 'true')
                    nextBtn.addEventListener('click', () => carousel.next())
                    nav.appendChild(prevBtn)
                    nav.appendChild(nextBtn)
                    wrapper.appendChild(nav)
                })
                resources.observer = ro
                ro.observe(carouselContainer)
            }

            return wrapper
        },
        destroy(element) {
            const resources = mounted.get(element)
            if (!resources) return
            resources.observer?.disconnect()
            resources.carousel?.destroy()
            mounted.delete(element)
        },
    }
}

/**
 * @param {any} person
 * @param {import('../../types').InlineParser} parseInline
 * @param {string} p
 * @param {(key: string, fallback: string) => string} t
 * @returns {HTMLElement}
 */
function renderCard(person, parseInline, p, t, ownerDocument) {
    const { avatar, name, role, bio, links } = person
    const parsedName = name ? parseInline(name) : null

    const card = ownerDocument.createElement('div')
    card.className = `${p}__card`

    if (avatar) {
        const avatarWrap = ownerDocument.createElement('div')
        avatarWrap.className = `${p}__avatar-wrap`
        const img = ownerDocument.createElement('img')
        img.className = `${p}__avatar-img`
        setSafeUrlAttribute(img, 'src', avatar, 'media')
        img.alt = parsedName?.textContent ?? ''
        img.loading = 'lazy'
        avatarWrap.appendChild(img)
        card.appendChild(avatarWrap)
    }

    const info = ownerDocument.createElement('div')
    info.className = `${p}__info`

    if (name) {
        const nameEl = ownerDocument.createElement('div')
        nameEl.className = `${p}__name`
        nameEl.appendChild(parsedName)
        info.appendChild(nameEl)
    }

    if (role) {
        const roleEl = ownerDocument.createElement('div')
        roleEl.className = `${p}__role`
        roleEl.appendChild(parseInline(role))
        info.appendChild(roleEl)
    }

    if (bio) {
        const bioEl = ownerDocument.createElement('div')
        bioEl.className = `${p}__bio`
        bioEl.appendChild(parseInline(bio))
        info.appendChild(bioEl)
    }

    const validLinks = (links || []).filter(/** @type {(l: import('../../../shared/blockDataTypes.js').PersonLink) => boolean} */ (l => !!l.url))
    if (validLinks.length > 0) {
        const linksEl = ownerDocument.createElement('div')
        linksEl.className = `${p}__links`
        for (const link of validLinks) {
            const a = ownerDocument.createElement('a')
            a.className = `${p}__link`
            setSafeUrlAttribute(a, 'href', link.url, 'external')
            a.target = '_blank'
            a.rel = 'noopener noreferrer'
            a.title = link.type || t('renderer.person.link', 'Link')

            const iconSpan = ownerDocument.createElement('span')
            iconSpan.className = `${p}__link-icon`
            setTrustedHtml(iconSpan, (link.type && SOCIAL_ICONS[link.type]) || SOCIAL_ICONS.website)
            a.appendChild(iconSpan)

            const urlSpan = ownerDocument.createElement('span')
            urlSpan.className = `${p}__link-url`
            urlSpan.textContent = link.url.replace(/^https?:\/\//, '')
            a.appendChild(urlSpan)

            linksEl.appendChild(a)
        }
        info.appendChild(linksEl)
    }

    card.appendChild(info)
    return card
}
