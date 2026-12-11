// @ts-check
import { snapshotCarouselRuntimePresets } from '../shared/carouselRuntimePresets.js'

/** @param {unknown} input
 * @param {string} [label]
 * @returns {import('./carouselTypes.js').CarouselRendererConfig | undefined}
 */
export function snapshotCarouselRendererConfig(input, label = 'EditorRenderer blockConfigs.carousel') {
  if (input === undefined) return undefined
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    throw new TypeError(`${label} must be an object`)
  }
  const { runtimePresets } = /** @type {import('./carouselTypes.js').CarouselRendererConfig} */ (input)
  return { runtimePresets: snapshotCarouselRuntimePresets(runtimePresets) }
}
