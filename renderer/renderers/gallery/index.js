// @ts-check
import { galleryDataSchema } from '../../../shared/blockSchemas/gallery.js'
import { copyThemeProperties } from '../../../shared/editorDom.js'
import {
  Expose,
  createCaptions,
  createZoom,
  createThumbnails,
  createAutoplay,
  createTransform,
  createDownload,
  createFullscreen,
  exposeStylesUrl,
} from '@shelamkoff/expose'
import { setSafeUrlAttribute } from '../../../shared/sanitize/sanitizeUrl.js'
import { requiresTrustedHtml } from '../../../shared/sanitize/trustedHtml.js'
import { mountGalleryMasonry } from '../../../shared/galleryMasonry.js'
import { gallerySlotCount as getSlotsCount, autoGalleryLayout as selectAutoTemplate, galleryOrientation as detectOrientation } from '../../../shared/galleryLayout.js'
import { localeText } from '../locale.js'
import { createDerivedRendererClassName, registerBundledRendererStyle } from '../../bundledStyles.js'

const styles = registerBundledRendererStyle(new URL('./styles.css', import.meta.url).href)
const exposeStyles = exposeStylesUrl

const MAX_VISIBLE = 6
const viewerThemeProperties = [
  '--er-bg', '--er-surface', '--er-surface-hover', '--er-text-1', '--er-text-2', '--er-accent-text', '--er-focus-ring',
]
/** @typedef {'L' | 'P' | 'S'} Orientation */

/**
 * Create the gallery renderer and own image notifications and opened viewers.
 * @param {string} classPrefix
 * @param {Record<string, import('../../../shared/localeTypes').LocaleValue>} locale
 * @returns {import('../../runtimeTypes.js').BlockRendererDefinition<import('../../../shared/blockDataTypes.js').GalleryBlock>}
 */
export function createGalleryRenderer(classPrefix, locale) {
  /** @type {WeakMap<HTMLElement, Set<{ destroy(): void }>>} */
  const activeInstances = new WeakMap()
  /** @type {WeakMap<HTMLElement, ReturnType<typeof mountGalleryMasonry>>} */
  const masonryMounts = new WeakMap()
  return {
    type: 'gallery',
    schema: galleryDataSchema,
    styles: [styles, exposeStyles],

    /**
     * @param {import('../../../shared/blockDataTypes.js').GalleryBlock} block
     * @param {import('../../runtimeTypes.js').InlineParser} parseInline
     * @param {import('../../runtimeTypes.js').RendererContext} context
     * @returns {HTMLElement}
     */
    render(block, parseInline, context = { ownerDocument: globalThis.document }) {
      const { styles, options } = block.data
      // Grid labels and both viewer implementations consume plain text.
      // Resolve the canonical rich field once through its owning parser so
      // entities, literal tokens and registered inline widgets have the same
      // readable meaning on visible and overflow images.
      const images = block.data.images.map(image => {
        const caption = image.caption ? parseInline(image.caption) : null
        // textContent omits line breaks and would join words across lines.
        for (const br of caption?.querySelectorAll?.('br') ?? []) br.replaceWith(' ')
        return { ...image, caption: caption?.textContent || '' }
      })
      const ownerDocument = context.ownerDocument
      const layout = block.data.layout

      const container = ownerDocument.createElement('div')
      /** @type {Set<{ destroy(): void }>} */
      const instances = new Set()
      const Controller = ownerDocument.defaultView?.AbortController ?? AbortController
      const interaction = new Controller()
      instances.add({ destroy: () => interaction.abort() })
      activeInstances.set(container, instances)
      container.className = `${classPrefix}-gallery`

      const slots = getSlotsCount(layout)
      const visibleCount = Math.min(images.length, layout === 'auto' ? MAX_VISIBLE : slots)
      const visibleImages = images.slice(0, visibleCount)
      const overflowCount = images.length - visibleCount
      const openLabel = localeText(locale, 'renderer.gallery.open', 'Open image')
      /** @type {HTMLElement[] | null} */
      let masonryItems = null

      if (layout === 'auto') {
        // Set initial template class, refine after images load
        const initialTemplate = visibleCount <= 1 ? '1' : visibleCount === 2 ? '2' : `${Math.min(visibleCount, MAX_VISIBLE)}a`
        container.classList.add(`eg--${initialTemplate}`)

        // Track orientations for auto template selection
        /** @type {Orientation[]} */
        const orientations = new Array(visibleImages.length)
        let loadedCount = 0

        const onAllLoaded = () => {
          if (activeInstances.get(container) !== instances) return
          // Remove all eg-- classes
          const classes = Array.from(container.classList)
          for (const cls of classes) {
            if (cls.startsWith('eg--')) container.classList.remove(cls)
          }
          container.classList.add(`eg--${selectAutoTemplate(visibleImages.length, orientations)}`)
        }

        visibleImages.forEach((image, i) => {
          const item = createItem(image, classPrefix, openLabel, ownerDocument, interaction.signal)
          const img = item.querySelector('img')
          if (img) {
            let settled = false
            const imageLease = {
              destroy() {
                img.removeEventListener('load', onImgReady)
                img.removeEventListener('error', onImgReady)
                instances.delete(imageLease)
              },
            }
            const onImgReady = () => {
              if (settled || activeInstances.get(container) !== instances) return
              settled = true
              imageLease.destroy()
              orientations[i] = img.naturalWidth ? detectOrientation(img) : 'S'
              loadedCount++
              if (loadedCount >= visibleImages.length) onAllLoaded()
            }
            instances.add(imageLease)
            img.addEventListener('load', onImgReady, { once: true })
            img.addEventListener('error', onImgReady, { once: true })
            // A cached image can become complete between assigning `src` in
            // createItem() and registering these listeners. Account for that
            // path without counting a later load/error event twice.
            if (img.complete) queueMicrotask(onImgReady)
          }
          if (overflowCount > 0 && i === visibleImages.length - 1) {
            item.appendChild(createOverflow(overflowCount, classPrefix, ownerDocument))
          }
          container.appendChild(item)
        })
      } else if (layout === 'masonry') {
        container.classList.add('eg--masonry')
        masonryItems = []

        images.forEach((image) => {
          const item = createItem(image, classPrefix, openLabel, ownerDocument, interaction.signal)
          const img = item.querySelector('img')
          if (img) img.loading = 'eager'
          masonryItems?.push(item)
          container.appendChild(item)
        })
      } else {
        // Specific template: 1, 2, 3a-6c, triptych, poly-*
        container.classList.add(`eg--${layout}`)

        visibleImages.forEach((image, i) => {
          const item = createItem(image, classPrefix, openLabel, ownerDocument, interaction.signal)
          if (overflowCount > 0 && i === visibleImages.length - 1) {
            item.appendChild(createOverflow(overflowCount, classPrefix, ownerDocument))
          }
          container.appendChild(item)
        })
      }

      // Apply gallery inline styles
      if (styles) {
        applyGalleryStyles(container, styles, classPrefix)
      }
      if (masonryItems) {
        masonryMounts.set(container, mountGalleryMasonry(container, masonryItems))
      }

      // Expose lightbox on click
      container.addEventListener('click', (e) => {
        if (activeInstances.get(container) !== instances) return
        const target = /** @type {HTMLElement} */ (e.target)
        const item = target.closest(`.${classPrefix}-gallery__item`)
        if (!item) return

        const idx = Array.from(container.querySelectorAll(`.${classPrefix}-gallery__item`)).indexOf(item)
        if (idx === -1) return

        const viewerClass = createDerivedRendererClassName(container, classPrefix, 'gallery')
        const labels = {
          open: openLabel,
          viewer: localeText(locale, 'renderer.gallery.label', 'Image gallery'),
          close: localeText(locale, 'renderer.gallery.close', 'Close gallery'),
          previous: localeText(locale, 'renderer.gallery.previous', 'Previous image'),
          next: localeText(locale, 'renderer.gallery.next', 'Next image'),
          'zoom-in': localeText(locale, 'renderer.gallery.zoomIn', 'Zoom in'),
          'zoom-out': localeText(locale, 'renderer.gallery.zoomOut', 'Zoom out'),
          fullscreen: localeText(locale, 'renderer.gallery.fullscreen', 'Fullscreen'),
          autoplay: localeText(locale, 'renderer.gallery.autoplay', 'Autoplay'),
          'rotate-cw': localeText(locale, 'renderer.gallery.rotateClockwise', 'Rotate clockwise'),
          'rotate-ccw': localeText(locale, 'renderer.gallery.rotateCounterclockwise', 'Rotate counterclockwise'),
          'flip-h': localeText(locale, 'renderer.gallery.flipHorizontal', 'Flip horizontally'),
          'flip-v': localeText(locale, 'renderer.gallery.flipVertical', 'Flip vertically'),
          download: localeText(locale, 'renderer.gallery.download', 'Download image'),
        }

        // Expose creates the overlay in its module's document and expects
        // ordinary HTML strings for toolbar icons. Use a dialog in the
        // output document for a foreign realm or enforcing Trusted Types.
        if (ownerDocument !== globalThis.document || requiresTrustedHtml(ownerDocument)) {
          /** @type {ReturnType<typeof openOwnedGalleryDialog> | null} */
          let fallback = null
          fallback = openOwnedGalleryDialog(
            container, images, idx, viewerClass,
            labels,
            () => { if (fallback) instances.delete(fallback) },
            options,
          )
          if (activeInstances.get(container) !== instances) { fallback.destroy(); return }
          instances.add(fallback)
          return
        }

        /** @type {import('@shelamkoff/expose').SlideData[]} */
        const slides = images.map(img => ({
          src: img.url,
          caption: img.caption || undefined,
          alt: img.caption || undefined,
        }))

        const single = slides.length === 1
        const o = options || {}
        const loop = single ? false : (o.loop ?? true)

        /** @type {import('@shelamkoff/expose').ExposePlugin[]} */
        const plugins = []

        if (o.zoom ?? true) plugins.push(createZoom())
        if (o.captions ?? true) plugins.push(createCaptions())
        if (o.thumbnails) plugins.push(createThumbnails())
        if (o.fullscreen ?? true) plugins.push(createFullscreen())
        const autoplay = o.autoplayInterval ? createAutoplay({ interval: o.autoplayInterval }) : null
        if (autoplay) plugins.push(autoplay)
        plugins.push(createTransform())
        plugins.push(createDownload())
        plugins.push({
          name: 'rector-gallery-theme',
          install(context) {
            context.on('open', () => {
              const overlay = context.getOverlay()
              if (!overlay) return
              overlay.classList.add(...viewerClass('__expose').split(' '))
              overlay.setAttribute('aria-label', labels.viewer)
              copyThemeProperties(container, overlay, viewerThemeProperties)
              const close = overlay.querySelector('.expose__toolbar-btn[aria-label="Close"]')
              close?.classList.add(...viewerClass('__expose-close').split(' '))
              close?.setAttribute('aria-label', labels.close)
              close?.setAttribute('title', labels.close)
              overlay.querySelector('.expose__nav--prev')?.setAttribute('aria-label', labels.previous)
              overlay.querySelector('.expose__nav--next')?.setAttribute('aria-label', labels.next)
              overlay.querySelectorAll('.expose__thumb').forEach((thumb, index) => {
                thumb.setAttribute('aria-label', thumbnailLabel(labels.open, index, images[index]?.caption))
              })
              for (const [name, label] of Object.entries(labels)) {
                const control = overlay.querySelector(`.expose__toolbar-btn[data-name="${name}"]`)
                control?.setAttribute('aria-label', label)
                control?.setAttribute('title', label)
              }
            })
          },
        })

        /** @type {Array<'counter'>} */
        const toolbar = single ? [] : ['counter']

        const expose = new Expose(slides, {
          startIndex: idx,
          animation: 'fade',
          loop,
          navigation: o.navigation ?? true,
          toolbar,
          plugins,
        })
        instances.add(expose)
        expose.on('close:complete', () => {
          expose.destroy()
          instances.delete(expose)
        })
        void expose.open(idx).then(() => {
          autoplay?.start()
        }).catch(() => {
          expose.destroy()
          instances.delete(expose)
        })
      }, { signal: interaction.signal })

      return container
    },

    /**
     * Revoke pending image notifications and dispose open viewers/layouts.
     * @param {HTMLElement} element
     */
    destroy(element) {
      const instances = activeInstances.get(element)
      // Revoke interaction ownership before invoking resource cleanup.
      activeInstances.delete(element)
      masonryMounts.get(element)?.destroy()
      masonryMounts.delete(element)
      if (instances) {
        for (const resource of instances) {
          resource.destroy()
        }
        instances.clear()
      }
    },
  }
}

/** @param {string} open @param {number} index @param {string} [caption] */
function thumbnailLabel(open, index, caption) {
  return `${open} ${index + 1}${caption ? ': ' + caption : ''}`
}

/**
 * Open the gallery entirely inside its owning document when Expose's ambient
 * document or plain HTML sinks are incompatible with that document.
 * @param {HTMLElement} owner
 * @param {Array<{ url: string; caption?: string }>} images
 * @param {number} startIndex
 * @param {(suffix: string) => string} className
 * @param {Record<string,string>} labels
 * @param {() => void} onClose
 * @param {import('../../../shared/blockDataTypes.js').GalleryOptions} [options]
 * @returns {{ destroy(): void }}
 */
function openOwnedGalleryDialog(owner, images, startIndex, className, labels, onClose, options = {}) {
  const ownerDocument = owner.ownerDocument
  const dialog = ownerDocument.createElement('dialog')
  copyThemeProperties(owner, dialog, viewerThemeProperties)
  dialog.className = className('__lightbox')
  dialog.setAttribute('aria-label', labels.viewer)
  const surface = ownerDocument.createElement('div')
  surface.className = className('__lightbox-surface')

  const image = ownerDocument.createElement('img')
  image.className = className('__lightbox-image')
  const caption = ownerDocument.createElement('p')
  caption.className = className('__lightbox-caption')
  const close = ownerDocument.createElement('button')
  close.type = 'button'
  close.className = className('__lightbox-close')
  close.textContent = '×'
  close.setAttribute('aria-label', labels.close)

  const prev = ownerDocument.createElement('button')
  prev.type = 'button'
  prev.className = className('__lightbox-prev')
  prev.textContent = '‹'
  prev.setAttribute('aria-label', labels.previous)
  const next = ownerDocument.createElement('button')
  next.type = 'button'
  next.className = className('__lightbox-next')
  next.textContent = '›'
  next.setAttribute('aria-label', labels.next)

  const Controller = ownerDocument.defaultView?.AbortController ?? AbortController
  const lifetime = new Controller()
  const viewport = ownerDocument.createElement('div')
  viewport.className = className('__lightbox-viewport')
  viewport.appendChild(image)
  const toolbar = ownerDocument.createElement('div')
  toolbar.className = className('__lightbox-toolbar')
  const thumbnails = ownerDocument.createElement('div')
  thumbnails.className = className('__lightbox-thumbnails')
  const view = ownerDocument.defaultView
  const interval = options.autoplayInterval ?? 0
  /** @type {ReturnType<typeof globalThis.setTimeout> | null} */
  let timer = null
  let index = Math.max(0, Math.min(startIndex, images.length - 1))
  let destroyed = false
  let scale = 1
  let playing = Number.isFinite(interval) && interval > 0
  /** @type {Map<number, {rotation: number, horizontal: boolean, vertical: boolean}>} */
  const transforms = new Map()
  /** @param {string} name @param {string} text @param {() => void} action */
  const addControl = (name, text, action) => {
    const button = ownerDocument.createElement('button')
    button.type = 'button'; button.dataset.galleryControl = name
    button.textContent = text; button.setAttribute('aria-label', text)
    button.addEventListener('click', action, { signal: lifetime.signal })
    toolbar.appendChild(button)
    return button
  }
  const transform = () => {
    const state = transforms.get(index) ?? { rotation: 0, horizontal: false, vertical: false }
    image.style.transform = `rotate(${state.rotation}deg) scaleX(${state.horizontal ? -1 : 1}) scaleY(${state.vertical ? -1 : 1})`
    image.style.width = scale === 1 ? '' : `${scale * 100}%`
    image.style.maxHeight = scale === 1 ? '' : 'none'
  }
  if (options.zoom !== false) {
    addControl('zoom-in', labels['zoom-in'], () => { scale = Math.min(4, scale + .5); transform() })
    addControl('zoom-out', labels['zoom-out'], () => { scale = Math.max(1, scale - .5); transform() })
  }
  if (options.fullscreen !== false) addControl('fullscreen', labels.fullscreen, async () => {
    if (destroyed) return
    try {
      if (ownerDocument.fullscreenElement && surface.contains(ownerDocument.fullscreenElement)) await ownerDocument.exitFullscreen()
      else {
        await surface.requestFullscreen()
        if (destroyed && ownerDocument.fullscreenElement && surface.contains(ownerDocument.fullscreenElement)) {
          await ownerDocument.exitFullscreen()
        }
      }
    } catch { /* A host/browser denial leaves the owned viewer usable. */ }
  })
  const autoplay = playing ? addControl('autoplay', labels.autoplay, () => {
    playing = !playing; autoplay?.setAttribute('aria-pressed', String(playing)); schedule()
  }) : null
  autoplay?.setAttribute('aria-pressed', 'true')
  for (const name of ['rotate-cw', 'rotate-ccw', 'flip-h', 'flip-v']) {
    addControl(name, labels[name], () => {
      const state = transforms.get(index) ?? { rotation: 0, horizontal: false, vertical: false }
      if (name === 'rotate-cw') state.rotation += 90
      else if (name === 'rotate-ccw') state.rotation -= 90
      else if (name === 'flip-h') state.horizontal = !state.horizontal
      else state.vertical = !state.vertical
      transforms.set(index, state); transform()
    })
  }
  const download = ownerDocument.createElement('a')
  download.dataset.galleryControl = 'download'; download.textContent = labels.download
  toolbar.appendChild(download)
  if (options.thumbnails && images.length > 1) images.forEach((item, itemIndex) => {
    const button = ownerDocument.createElement('button')
    button.type = 'button'; button.className = className('__lightbox-thumb')
    button.setAttribute('aria-label', thumbnailLabel(labels.open, itemIndex, item.caption))
    const thumbnail = ownerDocument.createElement('img')
    setSafeUrlAttribute(thumbnail, 'src', item.url, 'media'); thumbnail.alt = item.caption || ''
    button.appendChild(thumbnail)
    button.addEventListener('click', () => move(itemIndex - index), { signal: lifetime.signal })
    thumbnails.appendChild(button)
  })
  const show = () => {
    const current = images[index]
    if (!current) return
    setSafeUrlAttribute(image, 'src', current.url, 'media')
    image.alt = current.caption || ''
    caption.textContent = current.caption || ''
    caption.hidden = options.captions === false || !current.caption
    const multiple = images.length > 1
    prev.hidden = !multiple || options.navigation === false || options.loop === false && index === 0
    next.hidden = !multiple || options.navigation === false || options.loop === false && index === images.length - 1
    setSafeUrlAttribute(download, 'href', current.url, 'download')
    download.download = `image-${index + 1}`
    for (const [itemIndex, button] of [...thumbnails.children].entries()) button.setAttribute('aria-current', String(itemIndex === index))
    transform()
  }
  /** @param {number} delta */
  const move = (delta) => {
    if (destroyed || images.length <= 1) return
    const next = options.loop === false ? Math.max(0, Math.min(images.length - 1, index + delta))
      : (index + delta + images.length) % images.length
    if (next !== index) { index = next; scale = 1; viewport.scrollTop = viewport.scrollLeft = 0; show() }
    schedule()
  }
  const schedule = () => {
    if (timer !== null) { (view ?? globalThis).clearTimeout(timer); timer = null }
    if (destroyed || !playing || images.length <= 1) return
    timer = (view ?? globalThis).setTimeout(() => {
      timer = null
      if (destroyed) return
      if (options.loop === false && index === images.length - 1) {
        playing = false; autoplay?.setAttribute('aria-pressed', 'false'); return
      }
      move(1)
    }, interval)
  }
  /** @param {KeyboardEvent} event */
  const onKeydown = (event) => {
    if (event.key === 'ArrowLeft') { event.preventDefault(); move(-1) }
    else if (event.key === 'ArrowRight') { event.preventDefault(); move(1) }
  }
  const destroy = () => {
    if (destroyed) return
    destroyed = true
    playing = false
    schedule()
    lifetime.abort()
    transforms.clear()
    ownerDocument.removeEventListener('keydown', onKeydown)
    if (ownerDocument.fullscreenElement && surface.contains(ownerDocument.fullscreenElement)) void ownerDocument.exitFullscreen().catch(() => {})
    try { if (dialog.open && typeof dialog.close === 'function') dialog.close() }
    finally { dialog.remove(); onClose() }
  }

  close.addEventListener('click', destroy, { signal: lifetime.signal })
  prev.addEventListener('click', () => move(-1), { signal: lifetime.signal })
  next.addEventListener('click', () => move(1), { signal: lifetime.signal })
  dialog.addEventListener('close', destroy, { signal: lifetime.signal })
  dialog.addEventListener('cancel', (event) => { event.preventDefault(); destroy() }, { signal: lifetime.signal })
  dialog.addEventListener('click', (event) => { if (event.target === dialog) destroy() }, { signal: lifetime.signal })
  try {
    ownerDocument.addEventListener('keydown', onKeydown)
    surface.append(close, toolbar, prev, viewport, next, caption, thumbnails)
    dialog.appendChild(surface)
    ownerDocument.body.appendChild(dialog)
    show()
    if (typeof dialog.showModal === 'function') dialog.showModal()
    else dialog.setAttribute('open', '')
    schedule()
    close.focus()
  } catch (error) { destroy(); throw error }
  return { destroy }
}

/**
 * @param {{ url: string; caption?: string }} image
 * @param {string} classPrefix
 * @param {string} openLabel
 * @param {Document} ownerDocument
 * @param {AbortSignal} signal
 * @returns {HTMLElement}
 */
function createItem(image, classPrefix, openLabel, ownerDocument, signal) {
  const caption = image.caption || ''
  const figure = ownerDocument.createElement('figure')
  figure.className = `${classPrefix}-gallery__item`
  figure.tabIndex = 0
  figure.setAttribute('role', 'button')
  figure.setAttribute('aria-label', caption ? `${openLabel}: ${caption}` : openLabel)
  figure.addEventListener('keydown', (event) => {
    if (event.key !== 'Enter' && event.key !== ' ') return
    event.preventDefault()
    figure.click()
  }, { signal })

  const img = ownerDocument.createElement('img')
  img.className = `${classPrefix}-gallery__image`
  setSafeUrlAttribute(img, 'src', image.url, 'media')
  img.alt = caption
  img.loading = 'lazy'
  figure.appendChild(img)

  return figure
}

/**
 * @param {number} count
 * @param {string} classPrefix
 * @param {Document} ownerDocument
 * @returns {HTMLElement}
 */
function createOverflow(count, classPrefix, ownerDocument) {
  const overlay = ownerDocument.createElement('div')
  overlay.className = `${classPrefix}-gallery__overflow`
  overlay.textContent = `+${count}`
  return overlay
}

/**
 * @param {HTMLElement} container
 * @param {import('../../../shared/blockDataTypes.js').GalleryStyles} styles
 * @param {string} classPrefix
 * @returns {void}
 */
function applyGalleryStyles(container, styles, classPrefix) {
  if (styles.gap) container.style.gap = styles.gap
  if (styles.height) container.style.height = styles.height
  if (styles.borderRadius) {
    for (const el of container.querySelectorAll(`.${classPrefix}-gallery__item`)) {
      const item = /** @type {HTMLElement} */ (el)
      item.style.borderRadius = /** @type {string} */ (styles.borderRadius)
      item.style.overflow = 'hidden'
    }
  }
}
