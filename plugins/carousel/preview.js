// @ts-check
import { createCarouselRenderer } from '../../renderer/renderers/carousel/index.js'
import { createContentStyleScope } from '../../shared/contentClassStyles.js'
import { parseInline } from '../../shared/sanitize/parseInline.js'
import { acquireContentStyles, acquireStyleUrls } from '../../shared/styleRegistry.js'

/** @typedef {import('../../shared/blockDataTypes.js').CarouselData} CarouselData */
/** @typedef {import('../../renderer/carouselTypes.js').CarouselRendererConfig['runtimePresets']} RuntimePresets */

/**
 * Render a disposable, read-only playback of a settings draft in its container.
 * @param {{container: HTMLElement, data: Readonly<CarouselData>, runtimePresets?: RuntimePresets, context: {
 *   ownerDocument: Document, signal: AbortSignal, contentStyles?: readonly string[], injectStyles?: boolean,
 *   t?: (key: string, fallback: string) => string
 * }}} options
 * @returns {{update(next: Readonly<CarouselData>): void, destroy(): void}}
 */
export function mountCarouselPreview({ container, data, context, runtimePresets }) {
  const { ownerDocument, contentStyles, signal, injectStyles, t } = context
  if (signal.aborted) return { update() {}, destroy() {} }

  const renderer = createCarouselRenderer('editor', t ? {
    'renderer.carousel.label': t('playbackTitle', 'Content carousel'),
    'renderer.carousel.previous': t('previous', 'Previous slide'),
    'renderer.carousel.next': t('next', 'Next slide'),
    'renderer.carousel.video': t('video', 'Video slide'),
    'renderer.carousel.html': t('htmlContent', 'HTML slide'),
    'renderer.carousel.page': t('playbackPage', 'Go to page'),
    'renderer.carousel.slide': t('playbackSlide', 'Go to slide'),
    'renderer.carousel.play': t('playbackPlay', 'Play'),
    'renderer.carousel.pause': t('playbackPause', 'Pause'),
    'renderer.carousel.progress': t('playbackProgress', 'Autoplay progress'),
    'renderer.carousel.counter': t('playbackCounter', 'Slide position'),
    'renderer.carousel.controls': t('playbackControls', 'Carousel controls'),
  } : {}, { runtimePresets })
  if (signal.aborted) return { update() {}, destroy() {} }

  const contentScope = contentStyles?.length ? createContentStyleScope() : null
  /** @type {{ destroy(): void }[]} */
  const styleOwners = []
  /** @type {HTMLElement | null} */
  let element = null
  let closed = false
  let revision = 0

  /** @param {HTMLElement} owned */
  function retire(owned) {
    try { renderer.destroy?.(owned) }
    finally { owned.remove() }
  }

  /** @param {Readonly<CarouselData>} next */
  function update(next) {
    if (closed || signal.aborted) return
    const request = ++revision
    const output = renderer.render({
      id: 'preview', type: 'carousel', dataVersion: renderer.schema.currentVersion, data: next,
    }, text => parseInline(text, ownerDocument), { ownerDocument, contentStyles, contentStyleScopeId: contentScope?.id })
    if (closed || request !== revision) {
      retire(output)
      return
    }
    try {
      output.contentEditable = 'false'
      output.style.setProperty('--er-radius', 'var(--oe-radius, 8px)')
      output.style.setProperty('--er-surface', 'var(--oe-surface, #111)')
      output.style.setProperty('--er-text-2', 'var(--oe-text-2, currentColor)')
      output.style.setProperty('--er-accent', 'var(--oe-accent, #4357b4)')
      container.append(output)
    } catch (error) {
      retire(output)
      throw error
    }
    if (closed || request !== revision) {
      retire(output)
      return
    }
    const previous = element
    element = output
    if (previous) retire(previous)
  }

  function destroy() {
    if (closed) return
    closed = true
    signal.removeEventListener('abort', destroy)
    const previous = element
    element = null
    try { if (previous) retire(previous) }
    finally { for (const styles of styleOwners.splice(0)) styles.destroy() }
  }

  /** @param {{ destroy(): void }} styles */
  function ownStyles(styles) {
    if (closed) styles.destroy()
    else styleOwners.push(styles)
  }

  signal.addEventListener('abort', destroy, { once: true })
  try {
    if (injectStyles !== false) ownStyles(acquireStyleUrls(renderer.styles ?? [], ownerDocument))
    if (!closed && contentScope && contentStyles) ownStyles(acquireContentStyles(contentStyles, ownerDocument, contentScope))
    update(data)
  } catch (error) {
    destroy()
    throw error
  }
  return { update, destroy }
}
