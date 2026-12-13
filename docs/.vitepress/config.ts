import { defineConfig, type HeadConfig } from 'vitepress'
import { fileURLToPath } from 'node:url'
import readmeCatalog from './readme-catalog.json'
import { extensions, inlineToolsPackage } from './theme/packages.mjs'

const workspaceRoot = fileURLToPath(new URL('../..', import.meta.url))
const editorRoot = workspaceRoot.replaceAll('\\', '/')

function demoChunk(id: string) {
  if (id.startsWith(editorRoot + 'dist/')) return 'editor-core'
  if (id.startsWith(editorRoot + 'packages/model/dist/')) return 'editor-model'

  // Auto-detection needs all grammars. Keep the three groups behind the same dynamic import.
  const initial = id.match(/\/highlight\.js\/lib\/languages\/([a-z0-9])/)?.[1]
  if (initial) return initial <= 'h' ? 'highlight-a-h' : initial <= 'p' ? 'highlight-i-p' : 'highlight-q-z'
}

const isStaticBuild = process.argv.includes('build')
const requestedBase = process.env.DOCS_BASE || '/'
const base = requestedBase === '/'
  ? '/'
  : `/${requestedBase.replace(/^\/+|\/+$/g, '')}/`
const favicon = (prefix: string): HeadConfig => ['link', { rel: 'icon', type: 'image/x-icon', href: prefix + 'favicon.ico' }]
const migrateAppearance = `(() => {
  try {
    const key = 'vitepress-theme-appearance'
    const migration = 'rector-graphite-appearance'
    if (localStorage.getItem(migration)) return
    if (localStorage.getItem(key) === 'auto') localStorage.removeItem(key)
    localStorage.setItem(migration, '1')
  } catch {}
})()`

const readmeGroups = [...new Set(readmeCatalog.map(item => item.group))].map(group => ({
  text: group,
  collapsed: true,
  items: readmeCatalog
    .filter(item => item.group === group && !item.route.endsWith('/index'))
    .map(item => ({ text: item.title, link: item.route })),
}))

const readmeGroupsRu = readmeGroups.map(group => ({
  ...group,
  text: ({
    'Rector block plugins': 'Блочные плагины Rector',
    'Rector inline plugins': 'Инлайн-плагины Rector',
    'Rector renderers': 'Рендереры Rector',
  })[group.text] ?? group.text,
  items: group.items.map(item => {
    const catalogItem = readmeCatalog.find(entry => entry.route === item.link)
    return { ...item, text: catalogItem?.titleRu ?? item.text, link: item.link.replace('/reference/', '/ru/reference/') }
  }),
}))

const completeGuideSidebar = [
  {
    text: 'Introduction',
    items: [
      { text: 'Getting started', link: '/guide/getting-started' },
      { text: 'Architecture', link: '/guide/architecture' },
    ],
  },
  {
    text: 'Using the editor',
    items: [
      { text: 'Configuration', link: '/guide/configuration' },
      { text: 'Document format', link: '/guide/document-format' },
      { text: 'Editor API', link: '/guide/editor-api' },
      { text: 'Commands and history', link: '/guide/commands-history' },
    ],
  },
  {
    text: 'Extending Rector',
    items: [
      { text: 'Creating extensions', link: '/guide/extensions' },
      { text: 'Inline tools and plugins', link: '/guide/inline-extensions' },
      { text: 'File sources and media libraries', link: '/guide/file-sources' },
      { text: 'Extension reference', link: '/reference/' },
      { text: 'Block plugins', link: '/reference/editor/plugins/' },
      { text: 'Inline plugins', link: '/reference/editor/inline-plugins/' },
      { text: 'Table of contents', link: '/guide/table-of-contents' },
    ],
  },
  {
    text: 'Output and operations',
    items: [
      { text: 'Rendering documents', link: '/guide/rendering' },
      { text: 'Renderers', link: '/reference/editor/renderers/' },
      { text: 'Styling and themes', link: '/guide/styling' },
      { text: 'Security and lifecycle', link: '/guide/security-lifecycle' },
    ],
  },
]

const completeGuideSidebarRu = [
  {
    text: 'Введение',
    items: [
      { text: 'Быстрый старт', link: '/ru/guide/getting-started' },
      { text: 'Архитектура', link: '/ru/guide/architecture' },
    ],
  },
  {
    text: 'Использование редактора',
    items: [
      { text: 'Конфигурация', link: '/ru/guide/configuration' },
      { text: 'Формат документа', link: '/ru/guide/document-format' },
      { text: 'API редактора', link: '/ru/guide/editor-api' },
      { text: 'Команды и история', link: '/ru/guide/commands-history' },
    ],
  },
  {
    text: 'Расширение Rector',
    items: [
      { text: 'Создание расширений', link: '/ru/guide/extensions' },
      { text: 'Внутристрочные инструменты и плагины', link: '/ru/guide/inline-extensions' },
      { text: 'Источники файлов и медиатека', link: '/ru/guide/file-sources' },
      { text: 'Справочник расширений', link: '/ru/reference/' },
      { text: 'Блочные плагины', link: '/ru/reference/editor/plugins/' },
      { text: 'Внутристрочные плагины', link: '/ru/reference/editor/inline-plugins/' },
      { text: 'Оглавление', link: '/ru/guide/table-of-contents' },
    ],
  },
  {
    text: 'Отображение и эксплуатация',
    items: [
      { text: 'Отображение документов', link: '/ru/guide/rendering' },
      { text: 'Рендереры', link: '/ru/reference/editor/renderers/' },
      { text: 'Стили и темы', link: '/ru/guide/styling' },
      { text: 'Безопасность и жизненный цикл', link: '/ru/guide/security-lifecycle' },
    ],
  },
]

const referenceSidebar = [...completeGuideSidebar, ...readmeGroups]
const referenceSidebarRu = [...completeGuideSidebarRu, ...readmeGroupsRu]

const completeGuideNav = [
  ...completeGuideSidebar,
  {
    text: 'Project',
    items: [
      { text: 'GitHub', link: 'https://github.com/Shelamkoff/editor' },
      { text: 'Report an issue', link: 'https://github.com/Shelamkoff/editor/issues' },
    ],
  },
]

const completeGuideNavRu = [
  ...completeGuideSidebarRu,
  {
    text: 'Проект',
    items: [
      { text: 'GitHub', link: 'https://github.com/Shelamkoff/editor' },
      { text: 'Сообщить о проблеме', link: 'https://github.com/Shelamkoff/editor/issues' },
    ],
  },
]

export default defineConfig({
  base,
  title: 'Rector',
  description: 'Extensible browser-native block editor with atomic history, versioned JSON, and document rendering',
  cleanUrls: true,
  markdown: {
    theme: { light: 'github-light-high-contrast', dark: 'github-dark-high-contrast' },
    config(md) {
      // Reuse the translated column names when a table reflows on a narrow screen.
      md.core.ruler.push('rector-table-labels', ({ tokens }) => {
        let labels: string[] = []
        let column = 0
        for (const [index, token] of tokens.entries()) {
          if (token.type === 'table_open') labels = []
          if (token.type === 'tr_open') column = 0
          if (token.type === 'th_open') {
            const heading = tokens[index + 1]
            labels.push(heading.children?.map(child => child.content).join('') || heading.content)
          }
          if (token.type === 'td_open') token.attrSet('data-label', labels[column++] ?? '')
        }
      })
    },
  },
  lastUpdated: true,
  appearance: 'dark',

  vite: {
    resolve: { dedupe: ['dompurify'] },
    plugins: [{
      // Only the default outline positions a marker synchronously during scroll.
      name: 'rector-outline-scroll',
      enforce: 'pre',
      resolveId(source, importer) {
        if (source !== '../support/utils') return
        // The dev server appends a dependency version query to the importer.
        if (!importer?.split('?', 1)[0].endsWith('/vitepress/dist/client/theme-default/composables/outline.js')) return
        return fileURLToPath(new URL('./theme/outline-scroll.ts', import.meta.url)).replaceAll('\\', '/')
      },
    }, {
      name: 'rector-demo-sources',
      apply: 'serve',
      config: () => ({
        resolve: {
          alias: [{
            find: /^@tabler\/icons-vue$/,
            replacement: fileURLToPath(new URL('./theme/icons.dev.mjs', import.meta.url)),
          }, {
            find: /^@shelamkoff\/rector-core$/,
            replacement: fileURLToPath(new URL('../../index.js', import.meta.url)),
          }],
        },
      }),
    }, {
      name: 'rector-demo-chunks',
      apply: 'build',
      outputOptions(output) {
        // Preserve VitePress's client-side framework and theme split.
        const vitepressChunk = output.manualChunks
        if (typeof vitepressChunk === 'function') {
          output.manualChunks = (id, context) => demoChunk(id) ?? vitepressChunk(id, context)
        }
      },
    }],
    optimizeDeps: {
      // Linked plugins otherwise make a separate request for each source module.
      include: [
        '@tabler/icons-vue',
        '@shelamkoff/rector-core/locale/en',
        '@shelamkoff/rector-core/locale/ru',
        inlineToolsPackage,
        ...extensions.map(({ plugin }) => plugin),
      ],
      // Scan the lazy demo imports before serving the first page so Vite keeps one dependency graph.
      entries: ['.vitepress/theme/index.ts', '.vitepress/theme/components/LiveDemo.vue'],
      // These ESM packages resolve adjacent CSS with import.meta.url.
      exclude: [
        '@shelamkoff/color-picker',
        '@shelamkoff/cropper',
        '@shelamkoff/carousel',
        '@shelamkoff/expose',
      ],
    },
    build: {
      rollupOptions: {
        output: {
          assetFileNames(assetInfo) {
            return assetInfo.name === 'style.css'
              ? 'assets/site.css'
              : 'assets/[name].[hash][extname]'
          },
        },
      },
    },
    server: {
      host: '127.0.0.1',
      fs: {
        allow: [workspaceRoot],
      },
    },
  },

  // VitePress applies a CLI base override after it reads this config.
  transformHead({ siteData }) {
    return [favicon(siteData.base)]
  },

  // VitePress preloads the first emitted CSS file, which may be an individual plugin's stylesheet.
  transformHtml(html) {
    return html.replace(/(<link rel="preload stylesheet" href="[^"]*\/assets\/)[^"]+\.css"/, '$1site.css"')
  },

  head: [
    ['script', { id: 'migrate-rector-appearance' }, migrateAppearance],
    ...(isStaticBuild ? [] : [favicon(base)]),
    ['link', { rel: 'preconnect', href: 'https://fonts.googleapis.com' }],
    ['link', { rel: 'preconnect', href: 'https://fonts.gstatic.com', crossorigin: '' }],
    ['link', { href: 'https://fonts.googleapis.com/css2?family=Outfit:wght@300;400;500;600;700&family=JetBrains+Mono:wght@400;500&display=swap', rel: 'stylesheet', media: 'print', onload: "this.media='all'" }],
    ['meta', { name: 'theme-color', content: '#191919' }],
  ],

  locales: {
    root: {
      label: 'English',
      lang: 'en',
      themeConfig: {
        nav: [
          { text: 'Guide', items: completeGuideNav },
          { text: 'Demo', link: '/demo' },
        ],
        sidebar: {
          '/guide/': completeGuideSidebar,
          '/reference/': referenceSidebar,
        },
      },
    },
    ru: {
      label: 'Русский',
      lang: 'ru',
      title: 'Rector',
      description: 'Расширяемый блочный редактор и рендерер документов',
      themeConfig: {
        nav: [
          { text: 'Руководство', items: completeGuideNavRu },
          { text: 'Демо', link: '/ru/demo' },
        ],
        sidebar: {
          '/ru/guide/': completeGuideSidebarRu,
          '/ru/reference/': referenceSidebarRu,
        },
        outlineTitle: 'Содержание',
        lastUpdated: { text: 'Обновлено', formatOptions: { dateStyle: 'medium', forceLocale: true } },
        skipToContentLabel: 'Перейти к содержанию',
        notFound: {
          title: 'Страница не найдена',
          quote: 'Проверьте адрес или найдите нужный раздел через поиск.',
          linkText: 'На главную',
          linkLabel: 'На главную Rector',
        },
        docFooter: { prev: 'Назад', next: 'Далее' },
        darkModeSwitchLabel: 'Тема',
        sidebarMenuLabel: 'Меню',
        returnToTopLabel: 'Наверх',
        langMenuLabel: 'Язык',
      },
    },
  },

  themeConfig: {
    logo: '/logo.svg',
    siteTitle: false,
    lastUpdated: { formatOptions: { dateStyle: 'medium', forceLocale: true } },
    notFound: {
      title: 'Page not found',
      quote: 'Check the address or use search to find the page you need.',
      linkText: 'Back to home',
      linkLabel: 'Rector home',
    },
    socialLinks: [
      { icon: 'github', link: 'https://github.com/Shelamkoff/editor' },
    ],
    footer: {
      message: 'Rector is released under the MIT License.',
      copyright: 'Copyright © 2026 Shelamkoff',
    },
    search: {
      provider: 'local',
      options: {
        detailedView: false,
        locales: {
          ru: {
            translations: {
              button: { buttonText: 'Поиск', buttonAriaLabel: 'Поиск по документации' },
              modal: {
                displayDetails: 'Показать подробности',
                resetButtonTitle: 'Очистить поиск',
                backButtonTitle: 'Назад',
                noResultsText: 'Ничего не найдено',
                footer: {
                  selectText: 'выбрать',
                  selectKeyAriaLabel: 'Enter',
                  navigateText: 'перемещение',
                  navigateUpKeyAriaLabel: 'Стрелка вверх',
                  navigateDownKeyAriaLabel: 'Стрелка вниз',
                  closeText: 'закрыть',
                  closeKeyAriaLabel: 'Escape',
                },
              },
            },
          },
        },
      },
    },
  },
})
