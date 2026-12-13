import { setTrustedHtml } from '../../../shared/sanitize/sanitizeHtml.js'
// @ts-check
import { mediaLabel } from '../../../shared/mediaLabel.js'
import { personDataSchema } from '../../../shared/blockSchemas/person.js'
import { Carousel, createSwipe, carouselStylesUrl } from '@shelamkoff/carousel'
import { setSafeUrlAttribute } from '../../../shared/sanitize/sanitizeUrl.js'
import { localeText } from '../locale.js'
import { createDerivedRendererClassName, registerBundledRendererStyle } from '../../bundledStyles.js'

const styles = registerBundledRendererStyle(new URL('./styles.css', import.meta.url).href)
const carouselStyles = carouselStylesUrl
const CARD_WIDTH = 300
const CARD_GAP = 16

/** @typedef {{ instance: Carousel, slidesPerView: number, destroy: () => void }} PersonCarousel */
/** @typedef {{ stopObserving: (() => void) | null, carousel: PersonCarousel | null }} PersonResources */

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
 * @returns {import('../../runtimeTypes.js').BlockRendererDefinition<import('../../../shared/blockDataTypes.js').PersonBlock>}
 */
export function createPersonRenderer(classPrefix, /** @type {Record<string, import('../../../shared/localeTypes').LocaleValue>} */ locale) {
    const t = (/** @type {string} */ key, /** @type {string} */ fallback) => localeText(locale, key, fallback)
    const p = `${classPrefix}-person`
    /** @type {WeakMap<HTMLElement, PersonResources>} */
    const mounted = new WeakMap()

    return {
        type: 'person',
        schema: personDataSchema,
        styles: [styles, carouselStyles],

        /**
         * @param {import('../../../shared/blockDataTypes.js').PersonBlock} block
         * @param {import('../../runtimeTypes.js').InlineParser} parseInline
         * @param {import('../../runtimeTypes.js').RendererContext} context
         * @returns {HTMLElement}
         */
        render(block, parseInline, context = { ownerDocument: globalThis.document }) {
            const persons = /** @type {any[]} */ (block.data.persons || [])
            const ownerDocument = context.ownerDocument

            const wrapper = ownerDocument.createElement('div')
            wrapper.className = p
            /** @type {PersonResources} */
            const resources = { stopObserving: null, carousel: null }
            mounted.set(wrapper, resources)

            if (persons.length <= 1) {
                const person = persons[0] || block.data
                wrapper.appendChild(renderCard(person, parseInline, p, t, ownerDocument))
            } else {
                const carouselContainer = ownerDocument.createElement('div')
                carouselContainer.className = `${p}__carousel`
                wrapper.appendChild(carouselContainer)

                // Render complete profiles before measuring their container.
                const list = ownerDocument.createElement('div')
                list.className = `${p}__list`
                const cards = persons.map(person => renderCard(person, parseInline, p, t, ownerDocument))
                list.append(...cards)
                carouselContainer.appendChild(list)

                // Carousel 2 owns its target realm. Person supplies existing
                // DOM cards and its own Trusted Types-compatible controls.
                const view = ownerDocument.defaultView
                if (view === null) return wrapper

                const ownsContainer = () => mounted.get(wrapper) === resources
                    && wrapper.ownerDocument === ownerDocument && carouselContainer.parentNode === wrapper
                const ownsList = () => list.parentNode === carouselContainer
                /** @param {HTMLElement | null} focus */
                const restoreCardFocus = focus => {
                    if (ownsContainer() && focus?.isConnected && wrapper.contains(focus)
                        && ownerDocument.activeElement === ownerDocument.body) focus.focus({ preventScroll: true })
                }
                const slides = cards.map(card => ({
                    content: () => {
                        if (!ownsContainer() || !ownsList() || card.parentNode !== list) {
                            throw new Error('Person card left its renderer before carousel mounting')
                        }
                        return card
                    },
                }))

                const totalWidth = cards.length * CARD_WIDTH + (cards.length - 1) * CARD_GAP
                const ResizeObserverCtor = view?.ResizeObserver ?? globalThis.ResizeObserver
                if (!ResizeObserverCtor) return wrapper
                const updateLayout = () => {
                    if (!ownsContainer()) return
                    const width = carouselContainer.offsetWidth
                    if (!width) return
                    const slidesPerView = width >= totalWidth ? 0
                        : Math.max(1, Math.floor((width + CARD_GAP) / (CARD_WIDTH + CARD_GAP)))
                    const current = resources.carousel
                    if (slidesPerView === (current?.slidesPerView ?? 0)) return

                    if (current && slidesPerView) {
                        current.slidesPerView = slidesPerView
                        current.instance.update({ slidesPerView })
                        return
                    }
                    const activeElement = ownerDocument.activeElement
                    const focusedIndex = cards.findIndex(card => card.contains(activeElement))
                    const focused = /** @type {HTMLElement | null} */ (focusedIndex >= 0 ? activeElement : null)
                    if (current) {
                        const slides = cards.map((_, index) => current.instance.getSlideElement(index))
                        if (cards.some((card, index) => card.parentNode !== slides[index])) return

                        resources.carousel = null
                        current.destroy()
                        if (!ownsContainer()) return
                        cards.forEach((card, index) => {
                            if (card.parentNode === slides[index]) list.appendChild(card)
                        })
                        if (ownsContainer()) carouselContainer.appendChild(list)
                        restoreCardFocus(focused)
                        return
                    }

                    if (!ownsList() || cards.some(card => card.parentNode !== list)) return
                    const carousel = new Carousel(carouselContainer, slides, {
                        slidesPerView,
                        gap: CARD_GAP,
                        loop: true,
                        startIndex: Math.max(focusedIndex, 0),
                        plugins: [createSwipe()],
                    })
                    if (!ownsContainer() || !ownsList()) {
                        carousel.destroy()
                        return
                    }

                    const className = createDerivedRendererClassName(wrapper, classPrefix, 'person')
                    const nav = ownerDocument.createElement('div')
                    nav.className = className('__nav')
                    /** @param {'prev' | 'next'} direction @param {string} icon @param {string} label */
                    const button = (direction, icon, label) => {
                        const element = ownerDocument.createElement('button')
                        element.type = 'button'
                        element.className = className('__nav-btn')
                        setTrustedHtml(element, icon)
                        element.setAttribute('aria-label', label)
                        element.querySelector('svg')?.setAttribute('aria-hidden', 'true')
                        element.onclick = () => {
                            if (ownsContainer() && resources.carousel?.instance === carousel) carousel[direction]()
                        }
                        return element
                    }
                    const prev = button('prev', ICON_LEFT, t('renderer.person.previous', 'Previous person'))
                    const next = button('next', ICON_RIGHT, t('renderer.person.next', 'Next person'))
                    resources.carousel = {
                        instance: carousel,
                        slidesPerView,
                        destroy() {
                            prev.onclick = next.onclick = null
                            nav.remove()
                            carousel.destroy()
                        },
                    }
                    nav.append(prev, next)
                    list.remove()
                    if (ownsContainer()) wrapper.appendChild(nav)
                    restoreCardFocus(focused)
                }

                /** @type {number | null} */
                let frame = null
                const observer = new ResizeObserverCtor(() => {
                    if (!ownsContainer() || frame !== null) return
                    // Layout changes can change the observed container's height.
                    frame = view.requestAnimationFrame(() => {
                        frame = null
                        updateLayout()
                    })
                })
                resources.stopObserving = () => {
                    const pendingFrame = frame
                    frame = null
                    try { observer.disconnect() }
                    finally {
                        if (pendingFrame !== null) view.cancelAnimationFrame(pendingFrame)
                    }
                }
                try { observer.observe(carouselContainer) }
                catch (error) {
                    // A host observer may acquire its target before failing.
                    // Retire layout authority before cleanup and preserve the original error.
                    mounted.delete(wrapper)
                    try { resources.stopObserving() } catch {}
                    throw error
                }
            }

            return wrapper
        },
        destroy(element) {
            const resources = mounted.get(element)
            if (!resources) return
            mounted.delete(element)
            try { resources.stopObserving?.() }
            finally { resources.carousel?.destroy() }
        },
    }
}

/**
 * @param {any} person
 * @param {import('../../runtimeTypes.js').InlineParser} parseInline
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
        img.alt = parsedName ? mediaLabel(parsedName) : ''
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
            const url = setSafeUrlAttribute(a, 'href', link.url, 'link')
            if (!url) continue
            if (!/^(mailto|tel):/i.test(url)) {
                a.target = '_blank'
                a.rel = 'noopener noreferrer'
            }
            a.title = link.type || t('renderer.person.link', 'Link')

            const iconSpan = ownerDocument.createElement('span')
            iconSpan.className = `${p}__link-icon`
            setTrustedHtml(iconSpan, (link.type && SOCIAL_ICONS[link.type]) || SOCIAL_ICONS.website)
            a.appendChild(iconSpan)

            const urlSpan = ownerDocument.createElement('span')
            urlSpan.className = `${p}__link-url`
            urlSpan.textContent = url.replace(/^https?:\/\//, '')
            a.appendChild(urlSpan)

            linksEl.appendChild(a)
        }
        if (linksEl.children.length) info.appendChild(linksEl)
    }

    card.appendChild(info)
    return card
}
