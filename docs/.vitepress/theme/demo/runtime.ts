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

export function createBlockPlugins() {
  return blockPlugins.map(createPlugin => createPlugin({ injectStyles: false }))
}
