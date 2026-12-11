// @ts-check
import { RendererRuntime } from './RendererRuntime.js'
import { createDefaultRenderers, getSupportedBlockTypes } from './renderers/index.js'
import { createInlineParser } from './inline.js'

export class EditorRenderer extends RendererRuntime {
  /** @param {import('./types.js').RendererConfig} [config] */
  constructor(config = {}) {
    super(config, (prefix, locale) => createDefaultRenderers(prefix, locale, config.blockTypes, config.blockConfigs), createInlineParser)
  }
}

export { getSupportedBlockTypes }
