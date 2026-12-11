---
title: "Рендерер Image"
outline: deep
editLink: false
---

# Рендерер Image

Преобразует сохранённый блок `image` в принадлежащий рендереру DOM.

## Использование

```bash
npm install @shelamkoff/rector-renderer @shelamkoff/rector-renderer-image
```

```js
import { EditorRenderer } from '@shelamkoff/rector-renderer'
import { createImageRenderer } from '@shelamkoff/rector-renderer-image'

const renderer = new EditorRenderer({ classPrefix: 'article' })
renderer.registerRenderer(createImageRenderer('article', {}))
const rendererStyles = renderer.injectStyles()
renderer.renderTo(documentData, document.querySelector('#article'))

// При удалении добавленного результата:
renderer.destroy()
rendererStyles.destroy()
```

## Типичные данные

```json
{
  "file": { "url": "https://cdn.example/image.jpg" },
  "caption": "Подпись",
  "withBorder": false,
  "expanded": false,
  "withBackground": false,
  "styles": { "objectFit": "cover", "borderRadius": "8px" }
}
```

Канонический контракт сохраняемых данных, общий для редактора и рендерера, приведён в [справочнике полей плагина изображения](/ru/reference/editor/plugins/image#поля-данных).

Адрес изображения проходит политику URL для медиафайлов, а подпись — общий обработчик внутристрочной разметки. Рендерер объявляет одну таблицу стилей и не создаёт обработчиков или сторонних экземпляров.

Если рендерер объявляет стили, показанный выше явный вызов `EditorRenderer.injectStyles()` подключает их, а возвращённый владелец освобождает.

Жизненный цикл, восстановление внутристрочных виджетов, стили и границы безопасности описаны в последовательном руководстве VitePress.
