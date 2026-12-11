---
title: "Рендерер Warning"
outline: deep
editLink: false
---

# Рендерер Warning

Преобразует сохранённый блок `warning` в принадлежащий рендереру DOM.

## Использование

```bash
npm install @shelamkoff/rector-renderer @shelamkoff/rector-renderer-warning
```

```js
import { EditorRenderer } from '@shelamkoff/rector-renderer'
import { createWarningRenderer } from '@shelamkoff/rector-renderer-warning'

const renderer = new EditorRenderer({ classPrefix: 'article' })
renderer.registerRenderer(createWarningRenderer('article', {}))
const rendererStyles = renderer.injectStyles()
renderer.renderTo(documentData, document.querySelector('#article'))

// При удалении добавленного результата:
renderer.destroy()
rendererStyles.destroy()
```

## Типичные данные

```json
{ "title": "Примечание", "message": "Важные подробности" }
```

Заголовок и сообщение проходят общий обработчик внутристрочной разметки. Рендерер объявляет одну таблицу стилей и не создаёт обработчиков или сторонних экземпляров.

Если рендерер объявляет стили, показанный выше явный вызов `EditorRenderer.injectStyles()` подключает их, а возвращённый владелец освобождает.

Жизненный цикл, восстановление внутристрочных виджетов, стили и границы безопасности описаны в последовательном руководстве VitePress.
