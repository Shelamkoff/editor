const ASPECT_RATIO_RE = /^(\d+(?:\.\d+)?)\s*\/\s*(\d+(?:\.\d+)?)$/

/**
 * Normalize a CSS aspect-ratio value accepted by the carousel contract.
 * Both numeric components must be finite and strictly positive.
 *
 * @param {unknown} value
 * @returns {string | undefined}
 */
export function normalizeCarouselAspectRatio(value) {
  if (typeof value !== 'string') return undefined
  const normalized = value.trim()
  if (normalized === 'auto') return normalized
  const match = normalized.match(ASPECT_RATIO_RE)
  if (!match) return undefined
  const width = Number(match[1])
  const height = Number(match[2])
  return Number.isFinite(width) && width > 0 && Number.isFinite(height) && height > 0
    ? normalized
    : undefined
}
