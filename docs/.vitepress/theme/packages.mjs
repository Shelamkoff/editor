const prefix = '@shelamkoff/rector-'

export const corePackage = prefix + 'core'
export const modelPackage = prefix + 'model'
export const rendererPackage = prefix + 'renderer'
export const inlineToolsPackage = prefix + 'inline-tools'
export const tocPackage = prefix + 'toc-plugin'

export const modules = [
  { name: corePackage, en: 'Editor core', ru: 'Ядро редактора' },
  { name: rendererPackage, en: 'Renderer engine', ru: 'Движок просмотра' },
  { name: modelPackage, en: 'Document model', ru: 'Модель документа' },
  { name: inlineToolsPackage, en: 'Formatting tools', ru: 'Форматирование' },
]

export const extensions = [
  ['paragraph', 'Paragraph', 'Абзац'],
  ['heading', 'Heading', 'Заголовок'],
  ['list', 'List', 'Список'],
  ['checklist', 'Checklist', 'Чеклист'],
  ['quote', 'Quote', 'Цитата'],
  ['code', 'Code', 'Код'],
  ['image', 'Image', 'Изображение'],
  ['gallery', 'Gallery', 'Галерея'],
  ['carousel', 'Carousel', 'Карусель'],
  ['embed', 'Embed', 'Встроенное медиа'],
  ['table', 'Table', 'Таблица'],
  ['attaches', 'Attachments', 'Файлы'],
  ['link-preview', 'Link preview', 'Превью ссылки'],
  ['toggle', 'Toggle', 'Сворачиваемый блок'],
  ['columns', 'Columns', 'Колонки'],
  ['spoiler', 'Spoiler', 'Спойлер'],
  ['warning', 'Warning', 'Предупреждение'],
  ['delimiter', 'Delimiter', 'Разделитель'],
  ['poll', 'Poll', 'Опрос'],
  ['person', 'Person', 'Персона'],
  ['raw', 'Raw HTML', 'Произвольный HTML'],
  ['color', 'Color swatch', 'Образец цвета'],
  ['mention', 'Mention', 'Упоминание'],
  ['toc', 'Table of contents', 'Оглавление'],
].map(([slug, en, ru]) => ({
  slug, en, ru,
  plugin: slug === 'toc' ? tocPackage : prefix + 'plugin-' + slug,
  renderer: prefix + 'renderer-' + slug,
}))

export const defaultPackages = [corePackage, prefix + 'plugin-paragraph']

export const allPackages = [
  ...modules.map(module => module.name),
  ...extensions.flatMap(({ plugin, renderer }) => [plugin, renderer]),
]

/** @param {ReadonlySet<string>} selected */
export function requiredModules(selected) {
  const required = new Set()
  if (selected.has(inlineToolsPackage) || extensions.some(({ plugin }) => selected.has(plugin))) {
    required.add(corePackage)
  }
  if (extensions.some(({ renderer }) => selected.has(renderer))) required.add(rendererPackage)
  return required
}

/** @param {Iterable<string>} selection */
export function resolveSelection(selection) {
  const requested = new Set(selection)
  const required = requiredModules(requested)
  return allPackages.filter(name => requested.has(name) || required.has(name))
}

/** @param {Iterable<string>} selection */
export function installationCommand(selection) {
  const packages = resolveSelection(selection)
  return packages.length ? ['npm install', ...packages].join(' ') : ''
}
