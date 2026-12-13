// @ts-check
import { embedDataSchema } from '../../../shared/blockSchemas/embed.js'
import { buildPlayer } from '../../../shared/embedPlayer.js'
import { loadEmbedPreview } from '../../../shared/embedPreview.js'
import { localeText } from '../locale.js'
import { registerBundledRendererStyle } from '../../bundledStyles.js'

const styles = registerBundledRendererStyle(new URL('./styles.css', import.meta.url).href)

const ICON_PLAY = `<svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24" stroke-width="2" stroke="currentColor" fill="none" stroke-linecap="round" stroke-linejoin="round"><path stroke="none" d="M0 0h24v24H0z" fill="none"/><path d="M6 4v16a1 1 0 0 0 1.524 .852l13 -8a1 1 0 0 0 0 -1.704l-13 -8a1 1 0 0 0 -1.524 .852z" stroke-width="0" fill="currentColor"/></svg>`

/**
 * Embed block renderer — uses shared buildPlayer() for identical DOM structure.
 * Data: { service, videoId, caption?, cover?, title?, duration? }
 * @param {string} classPrefix
 * @param {Record<string, import('../../../shared/localeTypes').LocaleValue>} locale
 * @param {import('../../../shared/embedPreview.js').EmbedPreviewOptions} [options]
 * @returns {import('../../runtimeTypes.js').BlockRendererDefinition<import('../../../shared/blockDataTypes.js').EmbedBlock>}
 */
export function createEmbedRenderer(classPrefix, locale, options = {}) {
  const config = Object.freeze({ ...options })
  /** @type {WeakMap<HTMLElement, () => void>} */
  const cleanups = new WeakMap()
  /** @param {string} key @param {string} fallback */
  const t = (key, fallback) => localeText(locale, key, fallback)
  return {
    type: 'embed',
    schema: embedDataSchema,
    styles: [styles],

    /**
     * @param {import('../../../shared/blockDataTypes.js').EmbedBlock} block
     * @param {import('../../runtimeTypes.js').InlineParser} parseInline
     * @returns {HTMLElement}
     */
    render(block, parseInline, context = { ownerDocument: globalThis.document }) {
      const { service, videoId, caption, cover, title, duration } = block.data

      const figure = context.ownerDocument.createElement('figure')
      figure.className = `${classPrefix}-embed`
      if (!videoId) return figure

      // Build player using shared module (same DOM as editor plugin)
      const result = buildPlayer({
        ownerDocument: context.ownerDocument,
        service,
        videoId,
        cover,
        title,
        duration,
        classPrefix,
        playIcon: ICON_PLAY,
        playLabel: t('renderer.embed.play', 'Play video'),
        videoLabel: t('renderer.embed.video', 'Video'),
      })

      // Wire play button
      /** @type {HTMLElement | null} */
      const playBtn = result.player.querySelector(`.${classPrefix}-embed__play-btn`)
      const Controller = context.ownerDocument.defaultView?.AbortController ?? AbortController
      const preview = new Controller()
      let disposed = false
      const play = () => { if (!disposed) result.play() }
      playBtn?.addEventListener('click', play)
      cleanups.set(figure, () => {
        // Retire the event before releasing the embedded browsing context.
        // A retained button must not recreate network activity after disposal.
        disposed = true
        preview.abort()
        playBtn?.removeEventListener('click', play)
        for (const frame of result.player.querySelectorAll('iframe')) frame.remove()
      })

      figure.appendChild(result.player)

      // Caption
      if (caption) {
        const figcaption = context.ownerDocument.createElement('figcaption')
        figcaption.className = `${classPrefix}-embed__caption`
        figcaption.appendChild(parseInline(caption))
        figure.appendChild(figcaption)
      }

      // Resolve only after the synchronous markup is ready. Removal cancels any in-flight request.
      if (context.ownerDocument.defaultView) {
        void loadEmbedPreview(context.ownerDocument, block.data, config, preview,
          () => !disposed && result.player.parentNode === figure, result.applyPreview)
      }
      return figure
    },

    /** @param {HTMLElement} element */
    destroy(element) {
      const cleanup = cleanups.get(element)
      cleanups.delete(element)
      cleanup?.()
    },
  }
}
