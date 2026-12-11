---
title: "Рендерер Delimiter"
outline: deep
editLink: false
---

# Рендерер Delimiter

Преобразует сохранённый блок `delimiter` в принадлежащий рендереру DOM.

## Использование

```bash
npm install @shelamkoff/rector-renderer @shelamkoff/rector-renderer-delimiter
```

```js
import { EditorRenderer } from '@shelamkoff/rector-renderer'
import { createDelimiterRenderer } from '@shelamkoff/rector-renderer-delimiter'

const renderer = new EditorRenderer({ classPrefix: 'article' })
renderer.registerRenderer(createDelimiterRenderer('article', {}))
const rendererStyles = renderer.injectStyles()
renderer.renderTo(documentData, document.querySelector('#article'))

// При удалении добавленного результата:
renderer.destroy()
rendererStyles.destroy()
```

## Типичные данные

```json
{}
```

Рендерер создаёт фиксированный разделитель и не обрабатывает текст, URL, HTML или внутристрочную разметку. Он объявляет одну таблицу стилей и не создаёт обработчиков или сторонних экземпляров.

Если рендерер объявляет стили, показанный выше явный вызов `EditorRenderer.injectStyles()` подключает их, а возвращённый владелец освобождает.

Жизненный цикл, восстановление внутристрочных виджетов, стили и границы безопасности описаны в последовательном руководстве VitePress.
