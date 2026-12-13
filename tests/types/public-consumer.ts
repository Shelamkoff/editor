import {
  createAttachesPlugin,
  createCarouselPlugin,
  createChecklistPlugin,
  createCodePlugin,
  createColumnsPlugin,
  createDelimiterPlugin,
  createEmbedPlugin,
  createGalleryPlugin,
  createHeadingPlugin,
  createImagePlugin,
  createLinkPreviewPlugin,
  createListPlugin,
  createParagraphPlugin,
  createPersonPlugin,
  createPollPlugin,
  createQuotePlugin,
  createRawPlugin,
  createSpoilerPlugin,
  createTablePlugin,
  createTogglePlugin,
  createWarningPlugin,
} from '../../.package-tmp/declaration-tests/plugins/index.js'
import {
  createBlockPluginsAsync,
  getAsyncBlockPluginTypes,
  loadBlockPluginDefinition,
  preloadBlockPluginDefinitions,
} from '../../.package-tmp/declaration-tests/plugins/async.js'
import {
  EditorRenderer,
  getSupportedBlockTypes,
} from '../../.package-tmp/declaration-tests/renderer/index.js'
import { createRendererAsync } from '../../.package-tmp/declaration-tests/renderer/renderers/async.js'
import type { BlockPluginDefinition } from '../../.package-tmp/declaration-tests/core/index.js'
import type { BlockRendererDefinition } from '../../.package-tmp/declaration-tests/renderer/types.js'
import type { EditorBlockData } from '../../.package-tmp/declaration-tests/types.js'
import { CropperDialog } from '@shelamkoff/cropper'

const factories = [
  createAttachesPlugin,
  createChecklistPlugin,
  createCarouselPlugin,
  createCodePlugin,
  createColumnsPlugin,
  createDelimiterPlugin,
  createEmbedPlugin,
  createGalleryPlugin,
  createHeadingPlugin,
  createImagePlugin,
  createLinkPreviewPlugin,
  createListPlugin,
  createParagraphPlugin,
  createPersonPlugin,
  createPollPlugin,
  createQuotePlugin,
  createRawPlugin,
  createSpoilerPlugin,
  createTablePlugin,
  createTogglePlugin,
  createWarningPlugin,
]

const plugins = factories.map(factory => factory()) satisfies BlockPluginDefinition[]

const configuredPlugins = [
  createImagePlugin({ actions: [{ label: 'Library', handler: async ({ signal }) => signal.aborted ? null : ({ url: '/image.jpg' }) }] }),
  createGalleryPlugin({ actions: [{ label: 'Library', handler: async ({ signal }) => signal.aborted ? null : ([{ url: '/image.jpg' }]) }] }),
  createCarouselPlugin({
    uploadFile: async (_file, { signal }) => ({ url: signal.aborted ? '' : '/media.jpg' }),
    actions: [{ label: 'Library', handler: async ({ signal }) => signal.aborted ? null : ([{ id: 'slide', type: 'image', src: '/image.jpg' }]) }],
  }),
  createAttachesPlugin({ actions: [{ label: 'Library', handler: async ({ signal }) => signal.aborted ? null : ([{ url: '/file.pdf', name: 'file.pdf' }]) }] }),
  createEmbedPlugin({ actions: [{ label: 'Library', handler: async ({ signal }) => signal.aborted ? null : ({ url: '/cover.jpg' }) }] }),
  createPollPlugin({
    dataSource: {
      load: async () => ({ revision: '1', total: 0, options: [] }),
      vote: async ({ optionIds }) => ({ revision: '2', total: optionIds.length, options: optionIds.map(id => ({ id, votes: 1 })) }),
    },
    maxVoters: 20,
  }),
] satisfies BlockPluginDefinition[]

const renderer: EditorRenderer = new EditorRenderer({ contentStyles: ['.article-accent { color: #12549c; }'] as const })
const customSchema = {
  currentVersion: 1,
  createDefault: () => ({ text: '' }),
  decode(input: { dataVersion: number; data: unknown }) {
    if (input.dataVersion !== 1) throw new RangeError('dataVersion')
    const data = input.data as { text?: unknown }
    if (typeof data?.text !== 'string') throw new TypeError('text')
    return { dataVersion: 1, data: { text: data.text } }
  },
  encode(data: Readonly<{ text: string }>) {
    return { dataVersion: 1, data: { text: data.text } }
  },
}
const customRenderer: BlockRendererDefinition<EditorBlockData<'custom', { text: string }>> = {
  type: 'custom',
  schema: customSchema,
  render: block => {
    const element = document.createElement('p')
    element.textContent = block.data.text
    return element
  },
}
renderer.registerRenderer(customRenderer)

void factories
void plugins
void configuredPlugins
void renderer
void getSupportedBlockTypes()
void getAsyncBlockPluginTypes()
void loadBlockPluginDefinition('paragraph')
void preloadBlockPluginDefinitions(['paragraph'])
// @ts-expect-error document sources require a current version and blocks
void preloadBlockPluginDefinitions({ blocks: [] })
// @ts-expect-error legacy versions cannot enter current preset loaders
void preloadBlockPluginDefinitions({ version: '1.0.0', blocks: [] })
void createBlockPluginsAsync(['paragraph'])
void createBlockPluginsAsync({ version: '2.0.0', time: 1234, blocks: [] })
void preloadBlockPluginDefinitions({ version: '2.0.0', time: 1234, blocks: [] as const })
void createRendererAsync('paragraph', 'editor')

declare const cropSource: Blob
const cropperDialog = new CropperDialog(cropSource, { title: 'Crop' })
cropperDialog.open()
cropperDialog.destroy()
void cropperDialog.result
