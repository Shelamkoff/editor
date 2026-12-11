---
title: "Рендерер Toggle"
outline: deep
editLink: false
---

# Рендерер Toggle

Преобразует сохранённый блок `toggle` в принадлежащий рендереру DOM.

## Использование

```bash
npm install @shelamkoff/rector-renderer @shelamkoff/rector-renderer-toggle
```

```js
import { EditorRenderer } from '@shelamkoff/rector-renderer'
import { createToggleRenderer } from '@shelamkoff/rector-renderer-toggle'

const renderer = new EditorRenderer({ classPrefix: 'article' })
renderer.registerRenderer(createToggleRenderer('article', {}))
const rendererStyles = renderer.injectStyles()
renderer.renderTo(documentData, document.querySelector('#article'))

// При удалении добавленного результата:
renderer.destroy()
rendererStyles.destroy()
```

## Типичные данные

```json
{ "title": "Подробности", "content": "Скрытый текст", "open": false }
```

Заголовок и содержимое проходят общий обработчик внутристрочной разметки, а раскрытие использует нативный элемент `details`. Рендерер объявляет одну таблицу стилей и не создаёт собственных обработчиков или сторонних экземпляров.

Если рендерер объявляет стили, показанный выше явный вызов `EditorRenderer.injectStyles()` подключает их, а возвращённый владелец освобождает.

Жизненный цикл, восстановление внутристрочных виджетов, стили и границы безопасности описаны в последовательном руководстве VitePress.
