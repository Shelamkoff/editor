// @ts-check

/**
 * Capture a host's Carousel preset factories independently of later edits to its registry.
 * @template T
 * @param {T} presets
 * @returns {Readonly<T>}
 */
export function snapshotCarouselRuntimePresets(presets) {
  if (presets === undefined) return presets
  if (!presets || typeof presets !== 'object' || Array.isArray(presets)) {
    throw new TypeError('Carousel runtimePresets must be a record of functions')
  }
  const snapshot = Object.create(null)
  for (const [name, preset] of Object.entries(presets)) {
    if (typeof preset !== 'function') throw new TypeError(`Carousel runtime preset "${name}" must be a function`)
    snapshot[name] = preset
  }
  return Object.freeze(snapshot)
}
