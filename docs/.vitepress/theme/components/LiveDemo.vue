<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, shallowRef, useTemplateRef, watch } from 'vue'
import { useData } from 'vitepress'
import { IconEdit, IconEye } from '@tabler/icons-vue'
import type { TocSource } from '@shelamkoff/rector-toc-plugin'
import type { EditorOutputData } from '../../../../shared/documentTypes.js'
import DemoJson from './DemoJson.vue'
import CalythTabs from '../calyth/vendor/Tabs.vue'
import { attachCalythEditorControls } from '../calyth/editor-controls'
import demoData from './demo-data.json'
import '@shelamkoff/rector-toc-plugin/styles.css'
import '../../../../plugins/shared/sourceEditor.css'

const props = defineProps<{ lang: string }>()
const { isDark } = useData()
const editorTheme = computed(() => isDark.value ? 'graphite' : 'light')
const isRussian = computed(() => props.lang === 'ru')

const editorEl = useTemplateRef<HTMLElement>('editorEl')
const previewEl = useTemplateRef<HTMLElement>('previewEl')
const savedDocument = shallowRef<EditorOutputData | null>(null)
const editorReady = shallowRef(false)
const previewMode = shallowRef(false)
const errorMessage = shallowRef('')
const tabs = computed(() => [
  { value: 'editor', label: isRussian.value ? 'Редактор' : 'Editor', icon: IconEdit },
  { value: 'preview', label: isRussian.value ? 'Превью' : 'Preview', icon: IconEye, disabled: !editorReady.value },
])
const selectedTab = computed({
  get: () => previewMode.value ? 'preview' : 'editor',
  set: (mode: string) => {
    if (mode === 'editor' || mode === 'preview') void setViewMode(mode)
  },
})

type DemoEditor = ReturnType<typeof import('../../../../core/index.js').createEditor>
type Preview = { destroy(): void }

let editor: DemoEditor | null = null
let editorSource: TocSource | null = null
let detachControls: (() => void) | null = null
let mountPreview: ((holder: HTMLElement, data: EditorOutputData) => Preview) | null = null
let preview: Preview | null = null
let previewRequest = 0
const previewAnchorPrefix = `rector-demo-${props.lang}-`

async function initEditor() {
  const holder = editorEl.value
  if (!holder) return

  errorMessage.value = ''

  const [
    { createEditor },
    { createParagraphPlugin },
    { createHeadingPlugin },
    { createListPlugin },
    { createQuotePlugin },
    { createCodePlugin },
    { createImagePlugin },
    { createEmbedPlugin },
    { createGalleryPlugin },
    { createCarouselPlugin },
    { createChecklistPlugin },
    { createWarningPlugin },
    { createRawPlugin },
    { createPollPlugin },
    { createPersonPlugin },
    { createAttachesPlugin },
    { createLinkPreviewPlugin },
    { createTogglePlugin },
    { createColumnsPlugin },
    { createSpoilerPlugin },
    { createDelimiterPlugin },
    { createTablePlugin },
    { createColorSwatchPlugin, createColorSwatchRenderer },
    { createMentionPlugin, createMentionRenderer },
    { createDefaultInlineTools },
    localeModule,
    { EditorRenderer },
    { createTocSource, createTocPlugin, createTocRenderer, renderTocDocument, tocAnchorId },
  ] = await Promise.all([
    import('../../../../core/index.js'),
    import('../../../../plugins/paragraph/index.js'),
    import('../../../../plugins/heading/index.js'),
    import('../../../../plugins/list/index.js'),
    import('../../../../plugins/quote/index.js'),
    import('../../../../plugins/code/index.js'),
    import('../../../../plugins/image/index.js'),
    import('../../../../plugins/embed/index.js'),
    import('../../../../plugins/gallery/index.js'),
    import('../../../../plugins/carousel/index.js'),
    import('../../../../plugins/checklist/index.js'),
    import('../../../../plugins/warning/index.js'),
    import('../../../../plugins/raw/index.js'),
    import('../../../../plugins/poll/index.js'),
    import('../../../../plugins/person/index.js'),
    import('../../../../plugins/attaches/index.js'),
    import('../../../../plugins/link-preview/index.js'),
    import('../../../../plugins/toggle/index.js'),
    import('../../../../plugins/columns/index.js'),
    import('../../../../plugins/spoiler/index.js'),
    import('../../../../plugins/delimiter/index.js'),
    import('../../../../plugins/table/index.js'),
    import('../../../../inline-plugins/color.js'),
    import('../../../../inline-plugins/mention/index.js'),
    import('../../../../inline-tools/defaults.js'),
    props.lang === 'ru'
      ? import('../../../../locale/ru.js')
      : import('../../../../locale/en.js'),
    import('../../../../renderer/index.js'),
    import('@shelamkoff/rector-toc-plugin'),
  ])
  if (editorEl.value !== holder || !holder.isConnected) return

  const localeDict = {
    ...localeModule.default,
    'plugin.toc.title': props.lang === 'ru' ? 'Оглавление' : 'Table of contents',
  }
  const mentionItems = props.lang === 'ru'
    ? [
        { id: 'ada', name: 'Ада Лавлейс', details: 'Математик' },
        { id: 'grace', name: 'Грейс Хоппер', details: 'Учёный в области информатики' },
        { id: 'margaret', name: 'Маргарет Гамильтон', details: 'Инженер-программист' },
      ]
    : [
        { id: 'ada', name: 'Ada Lovelace', details: 'Mathematician' },
        { id: 'grace', name: 'Grace Hopper', details: 'Computer scientist' },
        { id: 'margaret', name: 'Margaret Hamilton', details: 'Software engineer' },
      ]
  const mention = createMentionPlugin({
    debounceDelay: 0,
    async searchFunction(query: string) {
      const normalizedQuery = query.trim().toLocaleLowerCase(props.lang)
      return mentionItems.filter(item => item.name.toLocaleLowerCase(props.lang).includes(normalizedQuery))
    },
  })

  const inlinePlugins = [createColorSwatchPlugin(), mention]
  const createRendererInlinePlugins = () => [createColorSwatchRenderer(), createMentionRenderer()]
  const source = createTocSource({ inlinePlugins })
  editorSource = source
  editor = createEditor({
    holder,
    locale: localeDict,
    theme: editorTheme.value,
    plugins: [
      createParagraphPlugin({ injectStyles: false }), createHeadingPlugin({ injectStyles: false }),
      createListPlugin({ injectStyles: false }), createQuotePlugin({ injectStyles: false }),
      createCodePlugin({ injectStyles: false }), createImagePlugin({ injectStyles: false }),
      createEmbedPlugin({ injectStyles: false }), createGalleryPlugin({ injectStyles: false }),
      createCarouselPlugin({ injectStyles: false }),
      createChecklistPlugin({ injectStyles: false }), createWarningPlugin({ injectStyles: false }),
      createRawPlugin({ injectStyles: false }), createPollPlugin({ injectStyles: false }),
      createPersonPlugin({ injectStyles: false }), createAttachesPlugin({ injectStyles: false }),
      createLinkPreviewPlugin({ injectStyles: false }), createTogglePlugin({ injectStyles: false }),
      createColumnsPlugin({ injectStyles: false }), createSpoilerPlugin({ injectStyles: false }),
      createDelimiterPlugin({ injectStyles: false }), createTablePlugin({ injectStyles: false }),
      createTocPlugin({ source, injectStyles: false }),
    ],
    inlinePlugins,
    inlineTools: createDefaultInlineTools({ i18n: { t: (key: string) => {
      const value = localeDict[key as keyof typeof localeDict]
      return typeof value === 'string' ? value : key
    } } }),
    minHeight: 280,
    onChange(data: EditorOutputData) {
      savedDocument.value = data
    },
    data: { version: '2.0.0', blocks: props.lang === 'ru' ? demoData.ru : demoData.en },
  })
  source.bindEditor(editor)
  detachControls = attachCalythEditorControls(holder, isRussian.value ? 'ru' : 'en')
  savedDocument.value = editor.save()
  editorReady.value = true

  mountPreview = (container, data) => {
    const renderer = new EditorRenderer({
      theme: editorTheme.value,
      throwOnUnknown: false,
      locale: localeDict,
      inlineRenderers: createRendererInlinePlugins(),
    })
    const source = createTocSource({ inlinePlugins })
    const destroy = () => {
      try { renderer.destroy() }
      finally { source.destroy() }
    }
    try {
      renderer.registerRenderer(createTocRenderer({ source, anchorPrefix: previewAnchorPrefix, injectStyles: false }))
      renderTocDocument(renderer, data, container, { source, anchorPrefix: previewAnchorPrefix })
      return { destroy }
    } catch (error) {
      destroy()
      throw error
    }
  }

  const fragment = location.hash
  const anchor = fragment.slice(1)
  if (anchor.startsWith(previewAnchorPrefix)
    && source.getHeadings().some(heading => tocAnchorId(heading.id, previewAnchorPrefix) === anchor)) {
    await setViewMode('preview')
    if (location.hash === fragment && previewMode.value) {
      previewEl.value?.querySelector(`#${CSS.escape(anchor)}`)?.scrollIntoView({ block: 'start' })
    }
  }
}

function closePreview() {
  const previous = preview
  preview = null
  previous?.destroy()
}

function renderPreview() {
  const holder = previewEl.value
  if (!editor || !mountPreview || !holder) return
  try {
    errorMessage.value = ''
    closePreview()
    preview = mountPreview(holder, editor.save())
  } catch (error) {
    console.error('[Rector docs] Live demo preview failed', error)
    previewMode.value = false
    errorMessage.value = props.lang === 'ru' ? 'Не удалось открыть превью.' : 'Preview could not be opened.'
  }
}

async function setViewMode(mode: 'editor' | 'preview') {
  const request = ++previewRequest
  if (mode === 'editor') {
    previewMode.value = false
    closePreview()
    if (location.hash.startsWith(`#${previewAnchorPrefix}`)) {
      history.replaceState(history.state, '', '#demo')
    }
    return
  }
  if (!editor) return
  previewMode.value = true
  await nextTick()
  if (request === previewRequest) renderPreview()
}

function disposeDemo() {
  previewRequest++
  editorReady.value = false
  const previousEditor = editor
  const previousSource = editorSource
  const previousControls = detachControls
  editor = null
  editorSource = null
  detachControls = null
  mountPreview = null
  try { closePreview() } finally {
    try { previousControls?.() } finally {
      try { previousEditor?.destroy() } finally { previousSource?.destroy() }
    }
  }
}

onMounted(async () => {
  try {
    await initEditor()
  } catch (error) {
    disposeDemo()
    console.error('[Rector docs] Live demo failed to initialize', error)
    errorMessage.value = props.lang === 'ru'
      ? 'Демо не удалось запустить. Проверьте консоль браузера.'
      : 'The demo could not start. Check the browser console.'
  }
})

onBeforeUnmount(disposeDemo)

watch(editorTheme, (theme, previousTheme) => {
  const root = editorEl.value?.querySelector('.oe-editor')
  root?.classList.replace(`oe-theme-${previousTheme}`, `oe-theme-${theme}`)
  if (preview) renderPreview()
})
</script>

<template>
  <div class="live-demo">
    <div v-if="errorMessage" class="ld-error locus-alert locus-alert--danger" role="alert">
      <p class="locus-alert__title">{{ errorMessage }}</p>
    </div>
    <CalythTabs
      v-model="selectedTab"
      class="ld-frame locus-card"
      :items="tabs"
      :label="isRussian ? 'Режим просмотра' : 'View mode'"
      variant="pill"
      size="sm"
      :animate-content="false"
    >
      <div class="ld-editor vp-raw" ref="editorEl" v-show="!previewMode"></div>
      <div class="ld-preview vp-raw" ref="previewEl" v-show="previewMode"></div>
    </CalythTabs>

    <DemoJson :document="savedDocument" :lang="lang" />
  </div>
</template>

<!--
  Unscoped: neutralize VitePress global resets inside .live-demo.
  Uses :where() for zero specificity (0,0,0) so the editor's own
  .oe-* class selectors always win.
-->
<style>
/* SVG: VP sets display:block — editor icons need inline.
   :where() ensures .oe-toolbar__icon etc. can override if needed. */
:where(.live-demo .oe-editor) svg { display: inline; }

/* Lists: VP removes list-style/padding/margin.
   Revert to browser defaults; editor's .oe-list classes will override. */
:where(.live-demo .oe-editor) ul,
:where(.live-demo .oe-editor) ol { list-style: revert; padding: revert; margin: revert; }

/* Headings: VP resets font-size/weight/line-height to 16px/400/24px
   and doc styles add border-bottom. Revert all to browser defaults;
   editor's .oe-heading--h2 etc. will override. */
:where(.live-demo .oe-editor) h2,
:where(.live-demo .oe-editor) h3,
:where(.live-demo .oe-editor) h4,
:where(.live-demo .oe-editor) h5,
:where(.live-demo .oe-editor) h6 { border: none; margin: revert; padding: revert; letter-spacing: revert; font-weight: revert; font-size: revert; line-height: revert; }

/* pre/code: VP overrides font-family with --vp-font-family-mono.
   Revert so editor's .oe-code-wrap class applies its own font. */
:where(.live-demo .oe-editor) pre,
:where(.live-demo .oe-editor) code { font-family: revert; background: revert; color: revert; border: revert; padding: revert; border-radius: revert; font-size: revert; }

/* Images: VP sets display:block and max-width:100% which breaks gallery grid */
:where(.live-demo .oe-editor) img { display: revert; max-width: revert; }

/* Buttons: VP applies 4px auto outline on :focus-visible. */
:where(.live-demo .oe-editor) button:focus,
:where(.live-demo .oe-editor) button:focus-visible { outline: none; }

/* Inputs: VP sets background:transparent and inherits vp colors. */
:where(.live-demo .oe-editor) input { background-color: revert; }
:where(.live-demo .oe-editor) .oe-toolbox__filter-input:focus,
:where(.live-demo .oe-editor) .oe-toolbox__filter-input:focus-visible,
:where(.live-demo .oe-editor) .oe-inline-toolbar__type-filter-input:focus,
:where(.live-demo .oe-editor) .oe-inline-toolbar__type-filter-input:focus-visible {
  outline: none;
  box-shadow: none;
}
:where(.live-demo .oe-editor) input::placeholder,
:where(.live-demo .oe-editor) textarea::placeholder { color: revert; }

/* Preview: same VP resets as editor */
:where(.live-demo .ld-preview .editor-content) svg { display: inline; }
:where(.live-demo .ld-preview .editor-content) ul,
:where(.live-demo .ld-preview .editor-content) ol { list-style: revert; padding: revert; margin: revert; }
:where(.live-demo .ld-preview .editor-content) h2,
:where(.live-demo .ld-preview .editor-content) h3,
:where(.live-demo .ld-preview .editor-content) h4,
:where(.live-demo .ld-preview .editor-content) h5,
:where(.live-demo .ld-preview .editor-content) h6 { border: none; margin: revert; padding: revert; letter-spacing: revert; font-weight: revert; font-size: revert; line-height: revert; }
:where(.live-demo .ld-preview .editor-content) p { margin: revert; }
:where(.live-demo .ld-preview .editor-content) pre,
:where(.live-demo .ld-preview .editor-content) code { font-family: revert; background: revert; color: revert; border: revert; padding: revert; border-radius: revert; font-size: revert; }
:where(.live-demo .ld-preview .editor-content) img { display: revert; max-width: revert; }

/* VitePress fixes the header above this demo at the desktop breakpoint. */
@media (min-width: 960px) {
  :where(.live-demo .oe-editor) { --oe-plugin-panel-top-inset: var(--vp-nav-height); }
}

:where(.live-demo .ld-editor, .live-demo .ld-preview) [data-block-type="heading"] {
  scroll-margin-block-start: calc(var(--vp-nav-height, 64px) + 1rem);
}
</style>

<style scoped>
.live-demo {
  width: 100%;
}

.ld-error {
  margin-bottom: var(--cy-space-3);
}

.ld-frame {
  padding: 0;
  overflow: visible;
  background: var(--cy-color-bg-canvas);
}

.ld-frame :deep(> .locus-tabs-scroll) {
  display: flex;
  justify-content: flex-end;
  padding: var(--cy-space-2) var(--cy-space-4);
  border-bottom: 1px solid var(--cy-color-border-subtle);
  border-radius: var(--cy-radius-card) var(--cy-radius-card) 0 0;
  background: var(--cy-card-background);
}

.ld-editor {
  padding: 24px 60px 24px 24px;
  min-height: 280px;
}

.ld-preview {
  padding: 24px;
  min-height: 280px;
}

</style>
