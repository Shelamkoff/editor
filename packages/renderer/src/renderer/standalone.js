// @ts-check
import { PublicRenderer } from './PublicRenderer.js'
import { createParagraphRenderer } from '@shelamkoff/rector-renderer-paragraph'

const paragraphPreset = /** @satisfies {import('./PublicRenderer.js').RendererPreset} */ ({
  prepareConfig(config) {
    if (Object.hasOwn(config, 'blockTypes') || Object.hasOwn(config, 'blockConfigs')) {
      throw new TypeError('Register block renderers explicitly with registerRenderer()')
    }
  },
  createRenderers(prefix, locale) {
    const paragraph = createParagraphRenderer(prefix, locale)
    return new Map([[paragraph.type, paragraph]])
  },
})

export class EditorRenderer extends PublicRenderer {
  /** @param {import('./runtimeTypes.js').RendererConfig} [config] */
  constructor(config = {}) {
    super(config, paragraphPreset)
  }
}

export { createParagraphRenderer }
