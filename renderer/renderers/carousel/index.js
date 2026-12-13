// @ts-check
import { carouselDataSchema } from '../../../shared/blockSchemas/carousel.js'
import { Carousel, carouselStylesUrl } from '@shelamkoff/carousel'
import { mountEmbeddedHtml } from '../../../shared/embeddedHtml.js'
import { CONTENT_STYLE_FIELD, CONTENT_STYLE_OWNER } from '../../../shared/contentClassStyles.js'
import { setSafeUrlAttribute } from '../../../shared/sanitize/sanitizeUrl.js'
import { requiresTrustedHtml } from '../../../shared/sanitize/trustedHtml.js'
import { localeText } from '../locale.js'
import { createDerivedRendererClassName, registerBundledRendererStyle } from '../../bundledStyles.js'
import { snapshotCarouselRendererConfig } from '../../carouselConfigSnapshot.js'
import { applyRuntimePreset, createRuntimeOptions } from './runtimeOptions.js'

const styles = registerBundledRendererStyle(new URL('./styles.css', import.meta.url).href)
const markupControlNames = new Set(['arrows', 'dots', 'thumbnails'])

/**
 * Create the mixed-media carousel renderer and own its Carousel instances.
 * @param {string} classPrefix
 * @param {Record<string, import('../../../shared/localeTypes').LocaleValue>} locale
 * @param {import('../../carouselTypes.js').CarouselRendererConfig} [config]
 * @returns {import('../../runtimeTypes.js').BlockRendererDefinition<import('../../../shared/blockDataTypes.js').CarouselBlock>}
 */
export function createCarouselRenderer(classPrefix, locale, config) {
  const runtimePresets = snapshotCarouselRendererConfig(config)?.runtimePresets
  const p = `${classPrefix}-carousel-block`
  /** @typedef {{
   *   carousel: Carousel | null,
   *   staticSlides: Set<import('@shelamkoff/carousel').SlideContentInstance>,
   *   ownerDocument: Document,
   *   contentStyleScopeId?: string,
   * }} CarouselResources */
  /** @type {WeakMap<HTMLElement, CarouselResources>} */
  const instances = new WeakMap()
  /** @param {string} key @param {string} fallback */
  const t = (key, fallback) => localeText(locale, `renderer.carousel.${key}`, fallback)

  /** @param {HTMLElement} element */
  function destroy(element) {
    const resources = instances.get(element)
    if (!resources) return
    instances.delete(element)
    /** @type {unknown[]} */
    const failures = []
    try {
      if (resources.contentStyleScopeId && resources.ownerDocument === element.ownerDocument
          && element.getAttribute(CONTENT_STYLE_OWNER) === resources.contentStyleScopeId) {
        element.removeAttribute(CONTENT_STYLE_OWNER)
      }
    } catch (error) { failures.push(error) }
    try { resources.carousel?.destroy() } catch (error) { failures.push(error) }
    for (const slide of resources.staticSlides) {
      try { slide.destroy?.() } catch (error) { failures.push(error) }
    }
    resources.staticSlides.clear()
    if (failures.length) throw failures[0]
  }

  return {
    type: 'carousel',
    schema: carouselDataSchema,
    styles: [styles, carouselStylesUrl],
    render(block, parseInline, context = { ownerDocument: globalThis.document }) {
      const { ownerDocument, contentStyleScopeId } = context
      const { slides: records, options } = block.data
      const root = ownerDocument.createElement('div')
      /** @type {CarouselResources} */
      const resources = { carousel: null, staticSlides: new Set(), ownerDocument, contentStyleScopeId }
      instances.set(root, resources)
      root.className = p
      const label = options.ariaLabel ?? (t('label', 'Content carousel').trim() || 'Content carousel')
      root.setAttribute('aria-label', label)
      const fixedRatio = options.aspectRatio && options.aspectRatio !== 'auto' ? options.aspectRatio : null
      if (fixedRatio) {
        root.classList.add(`${p}--fixed-ratio`)
        root.style.aspectRatio = fixedRatio
      }

      const ownerIsCurrent = () => instances.get(root) === resources && root.ownerDocument === ownerDocument
      const assertDetached = () => {
        if (!ownerIsCurrent() || root.parentNode || root.isConnected) {
          throw new TypeError('The staged Carousel output must remain detached in the owning document')
        }
      }
      if (contentStyleScopeId && records.some(slide => slide.caption)) {
        // The owner may have no caption at initial mount if every caption is
        // deferred. Late fields use the same acquired scope as eager fields.
        root.setAttribute(CONTENT_STYLE_OWNER, contentStyleScopeId)
      }
      const lazySettings = options.plugins?.lazyLoad
      const lazilyLoad = typeof ownerDocument.defaultView?.IntersectionObserver === 'function'
        && (lazySettings !== undefined || records.some(slide => slide.lazy === true))
      const slides = records.map(slide => {
        /** @returns {import('@shelamkoff/carousel').SlideContentInstance} */
        const content = () => {
          if (!ownerIsCurrent()) throw new Error('Carousel slide no longer belongs to its render document')
          const classes = createDerivedRendererClassName(root, classPrefix, 'carousel-block')
          const figure = ownerDocument.createElement('figure')
          figure.className = classes('__slide')
          let caption
          if (slide.caption) {
            caption = figure.appendChild(ownerDocument.createElement('figcaption'))
            caption.appendChild(parseInline(slide.caption))
            if (!ownerIsCurrent()) throw new Error('Carousel caption no longer belongs to its render document')
            if (contentStyleScopeId && caption.hasChildNodes()) caption.setAttribute(CONTENT_STYLE_FIELD, contentStyleScopeId)
          }
          let cleanup
          if (slide.type === 'image') {
            const image = ownerDocument.createElement('img')
            setSafeUrlAttribute(image, 'src', slide.src || '', 'media')
            image.alt = slide.alt || ''
            image.loading = 'lazy'
            figure.insertBefore(image, caption ?? null)
          } else if (slide.type === 'video') {
            const video = ownerDocument.createElement('video')
            video.controls = true
            video.preload = 'metadata'
            setSafeUrlAttribute(video, 'src', slide.src || '', 'media')
            setSafeUrlAttribute(video, 'poster', slide.poster || '', 'media')
            video.setAttribute('aria-label', slide.alt || t('video', 'Video slide'))
            figure.insertBefore(video, caption ?? null)
            cleanup = () => { if (video.parentNode === figure) video.pause() }
          } else {
            const html = ownerDocument.createElement('div')
            html.className = classes('__html')
            figure.insertBefore(html, caption ?? null)
            const embedded = mountEmbeddedHtml(html, slide.html || '', {
              contentStyles: context.contentStyles,
              title: t('html', 'HTML slide'),
            })
            cleanup = embedded.destroy
          }
          // A frame or media resource can be acquired after a reentrant
          // destroy retired its renderer. Never hand that resource to a slide.
          if (!ownerIsCurrent()) {
            try { cleanup?.() } catch { /* Preserve the ownership failure. */ }
            throw new Error('Carousel slide no longer belongs to its render document')
          }
          return { element: figure, destroy: cleanup }
        }
        const thumb = slide.thumb ?? (slide.type === 'image' ? slide.src : slide.poster)
        return {
          id: slide.id,
          content,
          ...(thumb ? { thumb } : {}),
          ...(lazilyLoad ? { lazy: slide.lazy ?? (lazySettings !== undefined) } : {}),
          meta: slide.meta ?? { id: slide.id, type: slide.type },
        }
      })

      // Empty current carousels are valid authoring data and need no runtime instance.
      if (!slides.length) return root

      try {
        const preset = options.runtimePreset === undefined ? undefined : runtimePresets?.[options.runtimePreset]
        const runtimeOptions = ownerDocument.defaultView ? applyRuntimePreset(
          createRuntimeOptions(options, label, lazilyLoad, t), preset, { root, ownerDocument, options, slides: records },
        ) : null
        assertDetached()
        // The stock arrow, dot and thumbnail plugins use string HTML sinks.
        // Keep all authored slide content available in enforcing documents.
        const markupControls = runtimeOptions?.plugins?.some(plugin => markupControlNames.has(plugin?.name))
        if (!runtimeOptions || (markupControls && requiresTrustedHtml(ownerDocument))) {
          root.classList.add(`${p}--static`)
          if (fixedRatio) {
            root.classList.remove(`${p}--fixed-ratio`)
            root.style.aspectRatio = ''
          }
          for (const slide of slides) {
            const result = slide.content()
            resources.staticSlides.add(result)
            if (fixedRatio) {
              result.element.classList.add(`${p}__slide--fixed-ratio`)
              result.element.style.aspectRatio = fixedRatio
            }
            root.appendChild(result.element)
            assertDetached()
          }
          return root
        }

        const instance = new Carousel(root, slides, runtimeOptions)
        if (instances.get(root) !== resources) {
          // A host plugin may retire the renderer before the constructor
          // returns its instance. The normal destroy path no longer owns it.
          try { instance.destroy() } catch { /* Preserve the ownership failure. */ }
          assertDetached()
        }
        resources.carousel = instance
        assertDetached()
        root.querySelector('.carousel__arrow--prev')?.setAttribute('aria-label', t('previous', 'Previous slide'))
        root.querySelector('.carousel__arrow--next')?.setAttribute('aria-label', t('next', 'Next slide'))

        const pageLabel = options.pagination ? t('page', 'Go to page') : null
        const slideLabel = options.thumbnails ? t('slide', 'Go to slide') : null
        if (pageLabel !== null || slideLabel !== null) {
          const labelControls = () => {
            if (!ownerIsCurrent()) return
            if (pageLabel !== null) root.querySelectorAll('button.carousel__dot').forEach((dot, index) =>
              dot.setAttribute('aria-label', `${pageLabel} ${index + 1}`))
            if (slideLabel !== null) root.querySelectorAll('.carousel__thumb').forEach((thumb, index) =>
              thumb.setAttribute('aria-label', `${slideLabel} ${index + 1}`))
          }
          labelControls()
          // These plugins may recreate controls when geometry changes or a
          // loop rolls onto a page outside the previous pagination anchors.
          instance.on('resize', labelControls)
          if (options.pagination) instance.on('slide:change', labelControls)
        }
        assertDetached()
      } catch (error) {
        try { destroy(root) } catch { /* Preserve the initial render failure. */ }
        throw error
      }
      return root
    },
    destroy,
  }
}
