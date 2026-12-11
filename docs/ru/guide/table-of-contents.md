# Оглавление

Плагин собирает оглавление из заголовков уровней `H2`–`H6`. Список обновляется при редактировании, перемещении заголовков, отмене и повторе действий. Для каждого блока можно выбрать название оглавления, диапазон уровней и вид списка.

[Попробовать в демо](/ru/#demo)

## Установка

```bash
npm install @shelamkoff/rector-core @shelamkoff/rector-plugin-paragraph @shelamkoff/rector-plugin-heading @shelamkoff/rector-toc-plugin
```

## Добавление блока

Создайте отдельный источник заголовков для каждого экземпляра редактора. Зарегистрируйте плагин вместе с остальными блоками и привяжите источник, чтобы он получал изменения документа.

```js
import { createEditor } from '@shelamkoff/rector-core'
import { createHeadingPlugin } from '@shelamkoff/rector-plugin-heading'
import { createParagraphPlugin } from '@shelamkoff/rector-plugin-paragraph'
import { createTocPlugin, createTocSource } from '@shelamkoff/rector-toc-plugin'

const source = createTocSource()
const editor = createEditor({
  holder: document.querySelector('#editor'),
  plugins: [
    createParagraphPlugin(),
    createHeadingPlugin(),
    createTocPlugin({ source }),
  ],
})
source.bindEditor(editor)
editor.blocks.insert({ type: 'toc' })
```

Блок также можно вставить из меню редактора и настроить через меню блока. Если в заголовках есть внутристрочные виджеты, передайте один и тот же массив `inlinePlugins` в Rector и `createTocSource()`. При удалении редактора вызовите `editor.destroy()` и `source.destroy()`.

## Отображение сохранённого документа

Передайте сохранённый результат `editor.save()` как `documentData`. Создайте отдельный источник для каждой отображаемой статьи. Используйте один `anchorPrefix` при регистрации рендерера оглавления и при выводе документа. Если на странице несколько независимых статей, задайте каждой свой префикс. Якоря привязаны к идентификаторам блоков и сохраняются при переименовании заголовков.

Установите пакеты для просмотра.

```bash
npm install @shelamkoff/rector-renderer @shelamkoff/rector-renderer-heading @shelamkoff/rector-renderer-toc
```

```js
import { EditorRenderer } from '@shelamkoff/rector-renderer'
import { createHeaderRenderer } from '@shelamkoff/rector-renderer-heading'
import { createTocRenderer, createTocSource, renderTocDocument } from '@shelamkoff/rector-renderer-toc'

const publicationSource = createTocSource()
const renderer = new EditorRenderer()
const anchorPrefix = 'article-'
renderer.registerRenderer(createHeaderRenderer(renderer.getClassPrefix(), {}))
renderer.registerRenderer(createTocRenderer({ source: publicationSource, anchorPrefix }))
renderTocDocument(renderer, documentData, document.querySelector('#article'), {
  source: publicationSource,
  anchorPrefix,
})
```

При удалении статьи вызовите `renderer.destroy()` и `publicationSource.destroy()`. Если приложение подключает стили через сборщик, задайте `injectStyles: false` для Rector и плагина оглавления. Импортируйте `@shelamkoff/rector-renderer/styles.css` и `@shelamkoff/rector-renderer-toc/styles.css`. [Документация плагина](https://github.com/Shelamkoff/rector-toc-plugin#readme)
