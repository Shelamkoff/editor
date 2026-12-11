// @ts-check
import { assertOptionalRecord, PublicRenderer, snapshotDenseArray } from './PublicRenderer.js'
import { createDefaultRenderers, getSupportedBlockTypes } from './renderers/index.js'
import { createInlineParser } from './inline.js'
import { snapshotPollRendererConfig } from './pollConfigSnapshot.js'
import { snapshotCarouselRendererConfig } from './carouselConfigSnapshot.js'

const fullPreset = /** @satisfies {import('./PublicRenderer.js').RendererPreset} */ ({
  prepareConfig(input) {
    const config = /** @type {import('./types.js').RendererConfig} */ (input)
    if (config.blockTypes !== undefined) {
      if (!Array.isArray(config.blockTypes)) {
        throw new TypeError('EditorRenderer blockTypes must be an array')
      }
      const supported = new Set(getSupportedBlockTypes())
      config.blockTypes = snapshotDenseArray(config.blockTypes, 'blockTypes', type => {
        if (typeof type !== 'string' || !supported.has(type)) {
          throw new TypeError(`EditorRenderer unknown block type: ${String(type)}`)
        }
        return type
      })
    }
    config.blockConfigs = snapshotBlockConfigs(config.blockConfigs, config.blockTypes)
  },
  createRenderers(prefix, locale, input) {
    const { blockTypes, blockConfigs } = /** @type {import('./types.js').RendererConfig} */ (input)
    return createDefaultRenderers(prefix, locale, blockTypes, blockConfigs)
  },
  createInlineParser,
})

/**
 * Snapshot only configs for renderers that will actually be constructed.
 * Unused accessor-backed config members must remain completely unobserved.
 * @param {unknown} input
 * @param {import('../shared/blockDataTypes.js').BlockType[] | undefined} blockTypes
 * @returns {Record<string, unknown> | undefined}
 */
function snapshotBlockConfigs(input, blockTypes) {
  if (input === undefined) return undefined
  assertOptionalRecord(input, 'blockConfigs')
  const source = /** @type {Record<string, unknown>} */ (input)
  const requested = blockTypes ?? getSupportedBlockTypes()
  /** @type {Record<string, unknown>} */
  const snapshot = {}
  for (const type of new Set(requested)) {
    if (!Object.hasOwn(source, type)) continue
    const value = source[type]
    if (type === 'poll') snapshot[type] = snapshotPollRendererConfig(value)
    else if (type === 'carousel') snapshot[type] = snapshotCarouselRendererConfig(value)
    else snapshot[type] = value
  }
  return snapshot
}

export class EditorRenderer extends PublicRenderer {
  /** @param {import('./types.js').RendererConfig} [config] */
  constructor(config = {}) {
    super(config, fullPreset)
  }
}

export { getSupportedBlockTypes }
