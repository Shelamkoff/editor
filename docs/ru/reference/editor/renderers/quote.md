---
title: "Рендерер Quote"
outline: deep
editLink: false
---

# Рендерер Quote

Преобразует сохранённый блок `quote` в принадлежащий рендереру DOM.

## Использование

```bash
npm install @shelamkoff/rector-renderer @shelamkoff/rector-renderer-quote
```

```js
import { EditorRenderer } from '@shelamkoff/rector-renderer'
import { createQuoteRenderer } from '@shelamkoff/rector-renderer-quote'

const renderer = new EditorRenderer({ classPrefix: 'article' })
renderer.registerRenderer(createQuoteRenderer('article', {}))
const rendererStyles = renderer.injectStyles()
renderer.renderTo(documentData, document.querySelector('#article'))

// При удалении добавленного результата:
renderer.destroy()
rendererStyles.destroy()
```

## Типичные данные

```json
{ "text": "Текст цитаты", "caption": "Автор" }
```

Поля `text` и `caption` проходят общий обработчик внутристрочной разметки. Рендерер объявляет одну таблицу стилей и не создаёт обработчиков или сторонних экземпляров.

Если рендерер объявляет стили, показанный выше явный вызов `EditorRenderer.injectStyles()` подключает их, а возвращённый владелец освобождает.

Жизненный цикл, восстановление внутристрочных виджетов, стили и границы безопасности описаны в последовательном руководстве VitePress.
