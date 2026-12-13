// @ts-check
import { sanitizeMediaUrl } from './sanitize/sanitizeUrl.js'

/**
 * @typedef {{ thumbnailUrl?: string, title?: string, duration?: string | number }} EmbedPreview
 * @typedef {{ service: 'vimeo', videoId: string, url: string, signal: AbortSignal }} VimeoRequest
 * @typedef {{ service: 'youtube', videoId: string, url: string, signal: AbortSignal }} YouTubeRequest
 * @typedef {Object} EmbedPreviewOptions
 * @property {false | ((request: VimeoRequest) => Promise<EmbedPreview | null>)} [resolvePreview] Custom Vimeo lookup. False disables all preview requests.
 * @property {false | ((request: YouTubeRequest) => Promise<EmbedPreview | null>)} [resolveYouTubePreview] Custom YouTube lookup, e.g. an application endpoint with duration.
 * @property {number} [previewTimeoutMs] Deadline for both providers in milliseconds.
 */

/** @param {unknown} value */
function formatDuration(value) {
  if (typeof value === 'string') {
    const text = value.trim()
    if (/^(?:\d+:)?\d{1,2}:[0-5]\d$/.test(text)) return text
    if (!/^\d+$/.test(text)) return ''
    value = Number(text)
  }
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value <= 0) return ''
  const hours = Math.floor(value / 3600)
  const minutes = Math.floor(value / 60) % 60
  const seconds = String(value % 60).padStart(2, '0')
  return (hours ? hours + ':' + String(minutes).padStart(2, '0') : minutes) + ':' + seconds
}

/**
 * Resolve display defaults without committing an edit. A provider may settle
 * after the source changed, even when it received an aborted signal.
 * @param {Document} document
 * @param {{ service: string, videoId: string, title?: string, duration?: string, cover?: string }} data
 * @param {EmbedPreviewOptions} config
 * @param {AbortController} controller
 * @param {() => boolean} ownsPlayer
 * @param {(value: { thumbnailUrl: string, title: string, duration: string }) => void} apply
 */
export async function loadEmbedPreview(document, data, config, controller, ownsPlayer, apply) {
  const { service, videoId } = data
  if (!videoId || (service !== 'youtube' && service !== 'vimeo') || config.resolvePreview === false) return
  const youtube = service === 'youtube'
  const resolver = youtube ? config.resolveYouTubePreview : config.resolvePreview
  if (resolver === false) return
  const custom = typeof resolver === 'function'
  const needsImage = !youtube && !data.cover
  // YouTube oEmbed does not include duration. Skip it when a title is already supplied.
  if (!needsImage && data.title && (data.duration || (youtube && !custom))) return
  const view = document.defaultView ?? globalThis
  const { signal } = controller
  const active = () => !signal.aborted && ownsPlayer()
  /** @type {ReturnType<typeof view.setTimeout> | undefined} */
  let timer
  const clearTimer = () => {
    if (timer === undefined) return
    const pending = timer
    timer = undefined
    try { view.clearTimeout(pending) } catch {
      // Preview cleanup must remain a presentation-only failure.
    }
  }
  try {
    const timeout = Number.isFinite(config.previewTimeoutMs) ? Math.max(0, Number(config.previewTimeoutMs)) : 5000
    const DOMExceptionCtor = view.DOMException ?? DOMException
    timer = view.setTimeout(() => controller.abort(new DOMExceptionCtor('Embed preview timed out', 'TimeoutError')), timeout)
    signal.addEventListener('abort', clearTimer, { once: true })
    if (!active()) return
    const url = (youtube ? 'https://www.youtube.com/watch?v=' : 'https://vimeo.com/') + encodeURIComponent(videoId)
    let result
    if (custom) {
      result = await Reflect.apply(resolver, config, [{ service, videoId, url, signal }])
    } else {
      const endpoint = youtube ? 'https://www.youtube.com/oembed?format=json&url=' : 'https://vimeo.com/api/oembed.json?url='
      const response = await view.fetch(endpoint + encodeURIComponent(url), { signal, credentials: 'omit', referrerPolicy: 'no-referrer' })
      if (!active()) return
      const ok = response.ok
      if (!active() || !ok) return
      const readJson = response.json
      if (!active()) return
      result = await Reflect.apply(readJson, response, [])
    }
    // Read each provider-owned value at most once while the projection is current.
    if (!active() || !result) return
    const thumbnail = needsImage ? (custom ? result.thumbnailUrl : result.thumbnail_url) : ''
    if (!active()) return
    const thumbnailUrl = typeof thumbnail === 'string' ? sanitizeMediaUrl(thumbnail) : ''
    if (!active()) return
    const title = result.title
    if (!active()) return
    const duration = formatDuration(result.duration)
    if (!active()) return
    apply({ thumbnailUrl, title: typeof title === 'string' ? title.trim() : '', duration })
  } catch {
    // The local player and author-supplied values work offline.
  } finally {
    clearTimer()
    signal.removeEventListener('abort', clearTimer)
  }
}
