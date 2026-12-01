// @ts-check
import { sanitizeMediaUrl } from '../../shared/sanitize/sanitizeUrl.js'
import { readDataUrl } from './readDataUrl.js'

/**
 * @typedef {{
 *   signal: AbortSignal,
 *   ownerDocument: Document,
 *   uploadFile?: (file: File, context: { signal: AbortSignal }) => Promise<{ url: string, poster?: string }>,
 *   createObjectURL(file: File): string,
 * }} CarouselFileContext
 */

/**
 * Resolve a local or uploaded file through the same media policy for paste and drop.
 * @param {File} file
 * @param {'image' | 'video'} type
 * @param {CarouselFileContext} context
 * @returns {Promise<import('../../shared/blockDataTypes.js').CarouselSlide | null>}
 */
export async function resolveCarouselFile(file, type, context) {
  const { signal } = context
  if (signal.aborted) throw signal.reason ?? new Error('Aborted')

  let url
  let poster
  if (context.uploadFile) {
    const result = await context.uploadFile(file, { signal })
    url = result?.url
    if (type === 'video') poster = sanitizeMediaUrl(result?.poster || '')
  } else if (type === 'image') {
    url = await readDataUrl(file, signal, context.ownerDocument)
  } else {
    // A local video keeps its Blob URL for the lifetime of its owning document.
    url = context.createObjectURL(file)
  }
  if (signal.aborted) return null
  const src = sanitizeMediaUrl(url || '')
  if (!src) return null
  return { id: '', type, src, ...(poster ? { poster } : {}), alt: file.name || '', caption: '' }
}

/**
 * Resolve an owned batch in selection order and retain successful slides.
 * @param {File[]} files
 * @param {(file: File) => 'image' | 'video' | null} typeFor
 * @param {CarouselFileContext} context
 * @returns {Promise<import('../../shared/blockDataTypes.js').CarouselSlide[]>}
 */
export async function resolveCarouselFiles(files, typeFor, context) {
  const slides = []
  for (const file of files) {
    if (context.signal.aborted) break
    const type = typeFor(file)
    if (!type) continue
    try {
      const slide = await resolveCarouselFile(file, type, context)
      if (slide) slides.push(slide)
    } catch (error) {
      if (!context.signal.aborted) console.warn('[Carousel] File resolution failed', error)
    }
  }
  return slides
}
