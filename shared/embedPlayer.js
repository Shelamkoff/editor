import { setTrustedHtml } from './sanitize/sanitizeHtml.js'
import { sanitizeUrl, setSafeUrlAttribute } from './sanitize/sanitizeUrl.js'

/** @type {Record<string, { regex: RegExp[], embedUrl: (id: string) => string, previewUrl: ((id: string) => string) | null }>} */
export const SERVICES = Object.assign(Object.create(null), {
  youtube: {
    regex: [/(?:youtube\.com\/watch\?v=|youtu\.be\/|youtube\.com\/embed\/|youtube\.com\/shorts\/)([a-zA-Z0-9_-]{11})/],
    embedUrl: (id) => `https://www.youtube.com/embed/${id}?autoplay=1&rel=0`,
    previewUrl: (id) => `https://img.youtube.com/vi/${id}/hqdefault.jpg`,
  },
  vimeo: {
    regex: [/vimeo\.com\/(\d+)/],
    embedUrl: (id) => `https://player.vimeo.com/video/${id}?autoplay=1`,
    previewUrl: null,
  },
})

const IFRAME_ALLOW = 'accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture'
const IFRAME_SANDBOX = 'allow-scripts allow-same-origin allow-presentation allow-popups'

/**
 * Build a video player DOM subtree.
 *
 * `playIcon` is inserted with `innerHTML` and therefore
 * must contain trusted application-owned markup, never user content.
 *
 * @param {{
 *   service: string,
 *   videoId: string,
 *   cover?: string,
 *   title?: string,
 *   duration?: string,
 *   classPrefix: string,
 *   playIcon: string,
 *   placeholder?: boolean,
 *   playLabel?: string,
 *   videoLabel?: string,
 *   ownerDocument?: Document,
 * }} opts
 * @returns {{ player: HTMLElement, play: () => void, setPreview: (src: string, alt?: string) => void, applyPreview: (defaults: { thumbnailUrl: string, title: string, duration: string }) => void }}
 */
export function buildPlayer(opts) {
  const { service, videoId, cover, title, duration, classPrefix, playIcon, placeholder } = opts
  const ownerDocument = opts.ownerDocument ?? globalThis.document
  const playLabel = opts.playLabel || 'Play'
  const videoLabel = opts.videoLabel || 'Video'
  const svc = SERVICES[service]
  const prefix = `${classPrefix}-embed`
  let displayTitle = title || ''

  const player = ownerDocument.createElement('div')
  player.className = `${prefix}__player`

  // Preview: custom cover → service thumbnail → placeholder
  const previewUrl = sanitizeUrl(cover || '', { policy: 'media', fallback: '' })
    || svc?.previewUrl?.(videoId)
    || ''

  /** @type {HTMLElement | null} */
  let previewEl = null

  if (previewUrl) {
    const img = ownerDocument.createElement('img')
    img.className = `${prefix}__preview`
    const safePreview = setSafeUrlAttribute(img, 'src', previewUrl, 'media')
    img.alt = title || videoLabel
    img.loading = 'lazy'
    if (safePreview) {
      player.appendChild(img)
      previewEl = img
    }
  }
  if (!previewEl && placeholder) {
    previewEl = ownerDocument.createElement('div')
    previewEl.className = `${prefix}__placeholder`
    previewEl.setAttribute('aria-hidden', 'true')
    player.appendChild(previewEl)
  }

  // Play button
  const playBtn = ownerDocument.createElement('button')
  playBtn.type = 'button'
  playBtn.className = `${prefix}__play-btn`
  setTrustedHtml(playBtn, playIcon)
  playBtn.setAttribute('aria-label', playLabel)
  player.appendChild(playBtn)

  // Async children need the same bundled class aliases as the initial player.
  /** @param {string} part */
  function partClass(part) {
    const alias = classPrefix !== 'editor' && player.classList.contains('editor-embed__player')
    return prefix + '__' + part + (alias ? ' editor-embed__' + part : '')
  }

  /** @param {string} part @param {string | undefined} value */
  function overlay(part, value) {
    if (!value) return
    const label = ownerDocument.createElement('span')
    label.className = partClass(part)
    label.textContent = value
    player.appendChild(label)
  }
  overlay('title', title)
  overlay('duration', duration)

  // Iframe container (empty until play)
  const iframeWrap = ownerDocument.createElement('div')
  iframeWrap.className = `${prefix}__iframe`
  player.appendChild(iframeWrap)

  /** Create and inject the iframe, toggle playing state. */
  function play() {
    if (iframeWrap.firstElementChild) return
    const embedUrl = svc?.embedUrl(videoId)
    if (!embedUrl) return

    player.classList.add(`${prefix}__player--playing`)

    const iframe = ownerDocument.createElement('iframe')
    setSafeUrlAttribute(iframe, 'src', embedUrl, 'external')
    iframe.style.border = '0'
    iframe.allowFullscreen = true
    iframe.setAttribute('allow', IFRAME_ALLOW)
    iframe.setAttribute('sandbox', IFRAME_SANDBOX)
    iframe.title = displayTitle || videoLabel
    iframeWrap.appendChild(iframe)
  }

  /**
   * Replace the preview image (e.g. after async Vimeo oEmbed fetch).
   * @param {string} src
   * @param {string} [alt]
   */
  function setPreview(src, alt) {
    if (previewEl && previewEl.parentNode !== player) return
    const img = ownerDocument.createElement('img')
    img.className = partClass('preview')
    const safePreview = setSafeUrlAttribute(img, 'src', src, 'media')
    if (!safePreview) return
    img.alt = alt || videoLabel
    img.loading = 'lazy'
    if (previewEl) previewEl.remove()
    player.insertBefore(img, player.firstChild)
    previewEl = img
  }

  /** @param {{ thumbnailUrl: string, title: string, duration: string }} defaults */
  function applyPreview(defaults) {
    if ((previewEl && previewEl.parentNode !== player) || iframeWrap.parentNode !== player || iframeWrap.firstElementChild) return
    if (!cover && defaults.thumbnailUrl) setPreview(defaults.thumbnailUrl, defaults.title || title)
    if (!title && defaults.title) {
      displayTitle = defaults.title
      overlay('title', displayTitle)
      if (previewEl?.tagName === 'IMG') previewEl.setAttribute('alt', displayTitle)
    }
    if (!duration) overlay('duration', defaults.duration)
  }

  return { player, play, setPreview, applyPreview }
}
