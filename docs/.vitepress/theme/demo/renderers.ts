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

export function registerBlockRenderers(renderer: EditorRenderer, locale: NonNullable<RendererConfig['locale']>) {
  for (const createRenderer of blockRenderers) {
    renderer.registerRenderer(createRenderer(renderer.getClassPrefix(), locale))
  }
}
