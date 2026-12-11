---
title: "Рендерер Table"
outline: deep
editLink: false
---

# Рендерер Table

Преобразует сохранённый блок `table` в принадлежащий рендереру DOM.

## Использование

```bash
npm install @shelamkoff/rector-renderer @shelamkoff/rector-renderer-table
```

```js
import { EditorRenderer } from '@shelamkoff/rector-renderer'
import { createTableRenderer } from '@shelamkoff/rector-renderer-table'

const renderer = new EditorRenderer({ classPrefix: 'article' })
renderer.registerRenderer(createTableRenderer('article', {}))
const rendererStyles = renderer.injectStyles()
renderer.renderTo(documentData, document.querySelector('#article'))

// При удалении добавленного результата:
renderer.destroy()
rendererStyles.destroy()
```

## Типичные данные

```json
{
  "withHeadings": true,
  "rows": [
    {
      "id": "row-1",
      "cells": [
        {
          "id": "cell-1",
          "text": "Название"
        },
        {
          "id": "cell-2",
          "text": "Значение"
        }
      ]
    },
    {
      "id": "row-2",
      "cells": [
        {
          "id": "cell-1",
          "text": "А"
        },
        {
          "id": "cell-2",
          "text": "1"
        }
      ]
    }
  ]
}
```

Каждая ячейка проходит общий обработчик внутристрочной разметки, а проверенная прямоугольная структура определяет строки и столбцы. Рендерер объявляет одну таблицу стилей и не создаёт обработчиков или сторонних экземпляров.

Если рендерер объявляет стили, показанный выше явный вызов `EditorRenderer.injectStyles()` подключает их, а возвращённый владелец освобождает.

Жизненный цикл, восстановление внутристрочных виджетов, стили и границы безопасности описаны в последовательном руководстве VitePress.
