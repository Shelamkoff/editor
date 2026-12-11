---
title: "Рендерер Spoiler"
outline: deep
editLink: false
---

# Рендерер Spoiler

Преобразует сохранённый блок `spoiler` в принадлежащий рендереру DOM.

## Использование

```bash
npm install @shelamkoff/rector-renderer @shelamkoff/rector-renderer-spoiler
```

```js
import { EditorRenderer } from '@shelamkoff/rector-renderer'
import { createSpoilerRenderer } from '@shelamkoff/rector-renderer-spoiler'

const renderer = new EditorRenderer({ classPrefix: 'article' })
renderer.registerRenderer(createSpoilerRenderer('article', {}))
const rendererStyles = renderer.injectStyles()
renderer.renderTo(documentData, document.querySelector('#article'))

// При удалении добавленного результата:
renderer.destroy()
rendererStyles.destroy()
```

## Типичные данные

```json
{ "label": "Показать", "content": "Скрытый текст" }
```

Метка и содержимое проходят общий обработчик внутристрочной разметки. Обработчик раскрытия обновляет состояние доступности и освобождается вместе с результатом. Рендерер объявляет одну таблицу стилей.

Если рендерер объявляет стили, показанный выше явный вызов `EditorRenderer.injectStyles()` подключает их, а возвращённый владелец освобождает.

Жизненный цикл, восстановление внутристрочных виджетов, стили и границы безопасности описаны в последовательном руководстве VitePress.
