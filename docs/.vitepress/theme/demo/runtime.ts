import { createParagraphPlugin } from '@shelamkoff/rector-plugin-paragraph'
import { createHeadingPlugin } from '@shelamkoff/rector-plugin-heading'
import { createListPlugin } from '@shelamkoff/rector-plugin-list'
import { createQuotePlugin } from '@shelamkoff/rector-plugin-quote'
import { createCodePlugin } from '@shelamkoff/rector-plugin-code'
import { createImagePlugin } from '@shelamkoff/rector-plugin-image'
import { createEmbedPlugin } from '@shelamkoff/rector-plugin-embed'
import { createGalleryPlugin } from '@shelamkoff/rector-plugin-gallery'
import { createCarouselPlugin } from '@shelamkoff/rector-plugin-carousel'
import { createChecklistPlugin } from '@shelamkoff/rector-plugin-checklist'
import { createWarningPlugin } from '@shelamkoff/rector-plugin-warning'
import { createRawPlugin } from '@shelamkoff/rector-plugin-raw'
import { createPollPlugin } from '@shelamkoff/rector-plugin-poll'
import { createPersonPlugin } from '@shelamkoff/rector-plugin-person'
import { createAttachesPlugin } from '@shelamkoff/rector-plugin-attaches'
import { createLinkPreviewPlugin } from '@shelamkoff/rector-plugin-link-preview'
import { createTogglePlugin } from '@shelamkoff/rector-plugin-toggle'
import { createColumnsPlugin } from '@shelamkoff/rector-plugin-columns'
import { createSpoilerPlugin } from '@shelamkoff/rector-plugin-spoiler'
import { createDelimiterPlugin } from '@shelamkoff/rector-plugin-delimiter'
import { createTablePlugin } from '@shelamkoff/rector-plugin-table'
import { createParagraphRenderer } from '@shelamkoff/rector-renderer-paragraph'
import { createHeaderRenderer } from '@shelamkoff/rector-renderer-heading'
import { createListRenderer } from '@shelamkoff/rector-renderer-list'
import { createQuoteRenderer } from '@shelamkoff/rector-renderer-quote'
import { createCodeRenderer } from '@shelamkoff/rector-renderer-code'
import { createImageRenderer } from '@shelamkoff/rector-renderer-image'
import { createEmbedRenderer } from '@shelamkoff/rector-renderer-embed'
import { createGalleryRenderer } from '@shelamkoff/rector-renderer-gallery'
import { createCarouselRenderer } from '@shelamkoff/rector-renderer-carousel'
import { createChecklistRenderer } from '@shelamkoff/rector-renderer-checklist'
import { createWarningRenderer } from '@shelamkoff/rector-renderer-warning'
import { createRawRenderer } from '@shelamkoff/rector-renderer-raw'
import { createPollRenderer } from '@shelamkoff/rector-renderer-poll'
import { createPersonRenderer } from '@shelamkoff/rector-renderer-person'
import { createAttachesRenderer } from '@shelamkoff/rector-renderer-attaches'
import { createLinkPreviewRenderer } from '@shelamkoff/rector-renderer-link-preview'
import { createToggleRenderer } from '@shelamkoff/rector-renderer-toggle'
import { createColumnsRenderer } from '@shelamkoff/rector-renderer-columns'
import { createSpoilerRenderer } from '@shelamkoff/rector-renderer-spoiler'
import { createDelimiterRenderer } from '@shelamkoff/rector-renderer-delimiter'
import { createTableRenderer } from '@shelamkoff/rector-renderer-table'
import type { EditorRenderer } from '@shelamkoff/rector-renderer'
import type { RendererConfig } from '@shelamkoff/rector-renderer/types'

const blockPlugins = [
  createParagraphPlugin,
  createHeadingPlugin,
  createListPlugin,
  createQuotePlugin,
  createCodePlugin,
  createImagePlugin,
  createEmbedPlugin,
  createGalleryPlugin,
  createCarouselPlugin,
  createChecklistPlugin,
  createWarningPlugin,
  createRawPlugin,
  createPollPlugin,
  createPersonPlugin,
  createAttachesPlugin,
  createLinkPreviewPlugin,
  createTogglePlugin,
  createColumnsPlugin,
  createSpoilerPlugin,
  createDelimiterPlugin,
  createTablePlugin,
]

const blockRenderers = [
  createParagraphRenderer,
  createHeaderRenderer,
  createListRenderer,
  createQuoteRenderer,
  createCodeRenderer,
  createImageRenderer,
  createEmbedRenderer,
  createGalleryRenderer,
  createCarouselRenderer,
  createChecklistRenderer,
  createWarningRenderer,
  createRawRenderer,
  createPollRenderer,
  createPersonRenderer,
  createAttachesRenderer,
  createLinkPreviewRenderer,
  createToggleRenderer,
  createColumnsRenderer,
  createSpoilerRenderer,
  createDelimiterRenderer,
  createTableRenderer,
]

export function createBlockPlugins() {
  return blockPlugins.map(createPlugin => createPlugin({ injectStyles: false }))
}

export function registerBlockRenderers(renderer: EditorRenderer, locale: NonNullable<RendererConfig['locale']>) {
  for (const createRenderer of blockRenderers) {
    renderer.registerRenderer(createRenderer(renderer.getClassPrefix(), locale))
  }
}
