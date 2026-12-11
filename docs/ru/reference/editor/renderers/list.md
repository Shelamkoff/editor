---
title: "Рендерер List"
outline: deep
editLink: false
---

# Рендерер List

Преобразует сохранённый блок `list` в принадлежащий рендереру DOM.

## Использование

```bash
npm install @shelamkoff/rector-renderer @shelamkoff/rector-renderer-list
```

```js
import { EditorRenderer } from '@shelamkoff/rector-renderer'
import { createListRenderer } from '@shelamkoff/rector-renderer-list'

const renderer = new EditorRenderer({ classPrefix: 'article' })
renderer.registerRenderer(createListRenderer('article', {}))
const rendererStyles = renderer.injectStyles()
renderer.renderTo(documentData, document.querySelector('#article'))

// При удалении добавленного результата:
renderer.destroy()
rendererStyles.destroy()
```

## Типичные данные

```json
{
  "style": "unordered",
  "items": [
    {
      "id": "item-1",
      "text": "Первый пункт"
    },
    {
      "id": "item-2",
      "text": "Второй пункт"
    }
  ]
}
```

Каждый пункт проходит общий обработчик внутристрочной разметки. Рендерер создаёт только нумерованный или маркированный список, объявляет одну таблицу стилей и не создаёт обработчиков или сторонних экземпляров.

Если рендерер объявляет стили, показанный выше явный вызов `EditorRenderer.injectStyles()` подключает их, а возвращённый владелец освобождает.

Жизненный цикл, восстановление внутристрочных виджетов, стили и границы безопасности описаны в последовательном руководстве VitePress.
