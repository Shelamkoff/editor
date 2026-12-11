---
title: "Рендерер Checklist"
outline: deep
editLink: false
---

# Рендерер Checklist

Преобразует сохранённый блок `checklist` в принадлежащий рендереру DOM.

## Использование

```bash
npm install @shelamkoff/rector-renderer @shelamkoff/rector-renderer-checklist
```

```js
import { EditorRenderer } from '@shelamkoff/rector-renderer'
import { createChecklistRenderer } from '@shelamkoff/rector-renderer-checklist'

const renderer = new EditorRenderer({ classPrefix: 'article' })
renderer.registerRenderer(createChecklistRenderer('article', {}))
const rendererStyles = renderer.injectStyles()
renderer.renderTo(documentData, document.querySelector('#article'))

// При удалении добавленного результата:
renderer.destroy()
rendererStyles.destroy()
```

## Типичные данные

```json
{
  "items": [
    {
      "id": "item-1",
      "text": "Опубликовать",
      "checked": false
    }
  ]
}
```

Общий обработчик внутристрочной разметки выводит текст каждого пункта. Недоступный для изменения индикатор с `role="checkbox"` передаёт сохранённое состояние отметки через `aria-checked`. Его доступное имя берётся из текста пункта, а для пустого пункта используется локализованная подпись. Рендерер объявляет одну таблицу стилей и не создаёт обработчиков или сторонних экземпляров.

Если рендерер объявляет стили, показанный выше явный вызов `EditorRenderer.injectStyles()` подключает их, а возвращённый владелец освобождает.

Жизненный цикл, восстановление внутристрочных виджетов, стили и границы безопасности описаны в последовательном руководстве VitePress.
