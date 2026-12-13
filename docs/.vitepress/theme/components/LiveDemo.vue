<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, shallowRef, useTemplateRef, watch } from 'vue'
import { useData } from 'vitepress'
import { IconEdit, IconEye } from '@tabler/icons-vue'
import { createEditor } from '@shelamkoff/rector-core'
import { createBlockPlugins } from '../demo/runtime'
import { createColorSwatchPlugin } from '@shelamkoff/rector-plugin-color'
import { createMentionPlugin } from '@shelamkoff/rector-plugin-mention'
import { createDefaultInlineTools } from '@shelamkoff/rector-inline-tools'
import { createTocSource, createTocPlugin, tocAnchorId, type TocSource } from '@shelamkoff/rector-toc-plugin'
import type { EditorOutputData } from '@shelamkoff/rector-model/types'
import DemoJson from './DemoJson.vue'
import CalythTabs from '../calyth/vendor/Tabs.vue'
import { attachCalythEditorControls } from '../calyth/editor-controls'
import editorStyles from '../styles/demo-editor.css?url'
import previewStyles from '../styles/demo-preview.css?url'
import { useDemoStyles } from '../demo/useDemoStyles'
import demoData from './demo-data.json'

const props = defineProps<{ lang: 'ru' | 'en', messages: Record<string, string> }>()
const { isDark } = useData()
const loadEditorStyles = useDemoStyles(editorStyles)
const loadPreviewStyles = useDemoStyles(previewStyles)
const editorTheme = computed(() => isDark.value ? 'graphite' : 'light')
const isRussian = computed(() => props.lang === 'ru')

const editorEl = useTemplateRef<HTMLElement>('editorEl')
const previewEl = useTemplateRef<HTMLElement>('previewEl')
const savedDocument = shallowRef<EditorOutputData | null>(null)
const editorReady = shallowRef(false)
const previewMode = shallowRef(false)
const previewLoading = shallowRef(false)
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

type DemoEditor = ReturnType<typeof createEditor>
type Preview = { destroy(): void }
type MountPreview = (holder: HTMLElement, data: EditorOutputData) => Preview

let editor: DemoEditor | null = null
let editorSource: TocSource | null = null
let detachControls: (() => void) | null = null
let loadPreview: (() => Promise<MountPreview>) | null = null
let mountPreview: MountPreview | null = null
let preview: Preview | null = null
let previewRequest = 0
const previewAnchorPrefix = `rector-demo-${props.lang}-`

async function initEditor() {
  const holder = editorEl.value
  if (!holder) return

  errorMessage.value = ''

  const localeDict = {
    ...props.messages,
    __lang: props.lang,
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
  const source = createTocSource({ inlinePlugins })
  editorSource = source
  editor = createEditor({
    holder,
    locale: localeDict,
    theme: editorTheme.value,
    injectStyles: false,
    plugins: [...createBlockPlugins(), createTocPlugin({ source, anchorPrefix: previewAnchorPrefix, injectStyles: false })],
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

  loadPreview = async () => {
    const [
      { registerBlockRenderers },
      { createColorSwatchRenderer },
      { createMentionRenderer },
      rendererLocaleModule,
      { EditorRenderer },
      { createTocSource: createPublicationSource, createTocRenderer, renderTocDocument },
    ] = await Promise.all([
      import('../demo/renderers'),
      import('@shelamkoff/rector-renderer-color'),
      import('@shelamkoff/rector-renderer-mention'),
      props.lang === 'ru'
        ? import('@shelamkoff/rector-renderer/locale/ru')
        : import('@shelamkoff/rector-renderer/locale/en'),
      import('@shelamkoff/rector-renderer'),
      import('@shelamkoff/rector-renderer-toc'),
      loadPreviewStyles(),
    ])
    const createRendererInlinePlugins = () => [
      createColorSwatchRenderer(isRussian.value ? {
        copy: 'Скопировать цвет',
        copied: 'Цвет скопирован',
        copyFailed: 'Не удалось скопировать цвет',
      } : undefined),
      createMentionRenderer(),
    ]
    return (container, data) => {
      const rendererLocale = { ...rendererLocaleModule.default, 'plugin.toc.title': localeDict['plugin.toc.title'] }
      const renderer = new EditorRenderer({
        theme: editorTheme.value,
        injectStyles: false,
        throwOnUnknown: false,
        locale: rendererLocale,
        inlineRenderers: createRendererInlinePlugins(),
      })
      const source = createPublicationSource({ inlinePlugins })
      const destroy = () => {
        try { renderer.destroy() }
        finally { source.destroy() }
      }
      try {
        registerBlockRenderers(renderer, rendererLocale)
        renderer.registerRenderer(createTocRenderer({ source, anchorPrefix: previewAnchorPrefix, injectStyles: false }))
        renderTocDocument(renderer, data, container, { source, anchorPrefix: previewAnchorPrefix })
        return { destroy }
      } catch (error) {
        destroy()
        throw error
      }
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

async function renderPreview(request: number) {
  const holder = previewEl.value
  if (!editor || !loadPreview || !holder) return
  try {
    errorMessage.value = ''
    if (!mountPreview) {
      previewLoading.value = true
      const mount = await loadPreview()
      if (request !== previewRequest) return
      mountPreview = mount
    }
    closePreview()
    preview = mountPreview(holder, editor.save())
  } catch (error) {
    if (request !== previewRequest) return
    console.error('[Rector docs] Live demo preview failed', error)
    previewMode.value = false
    errorMessage.value = props.lang === 'ru' ? 'Не удалось открыть превью.' : 'Preview could not be opened.'
  } finally {
    if (request === previewRequest) previewLoading.value = false
  }
}

async function setViewMode(mode: 'editor' | 'preview') {
  const request = ++previewRequest
  if (mode === 'editor') {
    previewLoading.value = false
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
  if (request === previewRequest) await renderPreview(request)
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
  loadPreview = null
  mountPreview = null
  try { closePreview() } finally {
    try { previousControls?.() } finally {
      try { previousEditor?.destroy() } finally { previousSource?.destroy() }
    }
  }
}

onMounted(async () => {
  try {
    await loadEditorStyles()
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
  if (preview) void renderPreview(previewRequest)
})
</script>

<template>
  <main id="demo" class="live-demo" aria-labelledby="demo-title">
    <link rel="preload" as="style" :href="editorStyles">
    <h1 id="demo-title" class="ld-title">{{ isRussian ? 'Демо Rector' : 'Rector demo' }}</h1>
    <div v-if="errorMessage" class="ld-error locus-alert locus-alert--danger" role="alert">
      <p class="locus-alert__title">{{ errorMessage }}</p>
    </div>
    <CalythTabs
      v-model="selectedTab"
      class="ld-workspace"
      :items="tabs"
      :label="isRussian ? 'Режим просмотра' : 'View mode'"
      variant="pill"
      size="sm"
      :animate-content="false"
    >
      <div class="ld-editor vp-raw" ref="editorEl" v-show="!previewMode"></div>
      <p v-if="previewLoading" role="status">{{ isRussian ? 'Загрузка превью…' : 'Loading preview…' }}</p>
      <div class="ld-preview vp-raw" ref="previewEl" v-show="previewMode" :aria-busy="previewLoading"></div>
    </CalythTabs>

    <DemoJson :document="savedDocument" :lang="lang" />
  </main>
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

/* Inputs: VP sets background:transparent and inherits vp colors. */
:where(.live-demo .oe-editor) input { background-color: revert; }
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
  box-sizing: border-box;
  width: min(100%, 1080px);
  margin-inline: auto;
  padding-inline: clamp(var(--cy-space-4), 4vw, var(--cy-space-8));
  padding-block: clamp(var(--cy-space-5), 4vw, var(--cy-space-10)) var(--cy-space-12);
  color: var(--cy-color-text-primary);
  font-family: var(--cy-font-family-sans);
}

.ld-title {
  margin: 0 0 var(--cy-space-4);
  font-size: clamp(var(--cy-font-size-2xl), 4vw, var(--cy-font-size-display));
  font-weight: var(--cy-font-weight-semibold);
  letter-spacing: var(--cy-font-tracking-heading);
  line-height: var(--cy-font-leading-heading);
}

.ld-error { margin-block-end: var(--cy-space-3); }

.ld-workspace :deep(> .locus-tabpanel) {
  padding-block: var(--cy-space-5) 0;
}

.ld-workspace :deep(> .locus-tabpanel:focus-visible) {
  outline: none;
  box-shadow: -2px 0 var(--cy-color-focus);
}

.live-demo :deep([data-block-type='heading']) {
  scroll-margin-block-start: calc(var(--vp-nav-height) + var(--cy-space-4));
}

.live-demo :deep(.rector-toc) {
  border: 0;
  padding: 0;
  border-radius: 0;
}

.live-demo :deep(.rector-toc__settings) {
  grid-template-columns: repeat(2, minmax(0, 1fr));
  inline-size: min(18rem, calc(100dvw - 4rem));
  min-inline-size: 0;
  gap: var(--cy-space-3);
}

.live-demo :deep(.rector-toc__setting:not(:has(select))) {
  grid-column: 1 / -1;
}

.live-demo :deep(.rector-toc__setting:has(select)) {
  align-content: end;
  gap: var(--cy-space-2);
}

.live-demo :deep(.rector-toc__setting:has(select) > span) {
  color: var(--cy-color-text-secondary);
  font-size: var(--cy-font-size-sm);
  font-weight: var(--cy-font-weight-medium);
}

.live-demo :deep(.rector-toc__link) {
  color: var(--cy-color-accent-text);
}

@media (forced-colors: active) {
  .ld-workspace :deep(> .locus-tabpanel:focus-visible) {
    outline: 2px solid Highlight;
  }
}

.ld-editor,
.ld-preview {
  min-block-size: 280px;
}

</style>
