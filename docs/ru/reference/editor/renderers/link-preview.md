---
title: "Рендерер LinkPreview"
outline: deep
editLink: false
---

# Рендерер LinkPreview

Преобразует сохранённый блок `linkPreview` в принадлежащий рендереру DOM.

## Использование

```bash
npm install @shelamkoff/rector-renderer @shelamkoff/rector-renderer-link-preview
```

```js
import { EditorRenderer } from '@shelamkoff/rector-renderer'
import { createLinkPreviewRenderer } from '@shelamkoff/rector-renderer-link-preview'

const renderer = new EditorRenderer({ classPrefix: 'article' })
renderer.registerRenderer(createLinkPreviewRenderer('article', {}))
const rendererStyles = renderer.injectStyles()
renderer.renderTo(documentData, document.querySelector('#article'))

// При удалении добавленного результата:
renderer.destroy()
rendererStyles.destroy()
```

## Типичные данные

```json
{
  "url": "https://example.com",
  "title": "Пример",
  "description": "",
  "image": "",
  "favicon": "",
  "domain": "example.com",
  "template": "notion"
}
```

Канонический контракт сохраняемых данных, общий для редактора и рендерера, приведён в [справочнике полей плагина предпросмотра ссылки](/ru/reference/editor/plugins/link-preview#поля-данных).

Адрес назначения проходит политику внешних ссылок, а изображения — политику URL для медиафайлов; текстовые поля добавляются как текст. Рендерер объявляет одну таблицу стилей и не создаёт обработчиков или сторонних экземпляров.

Если рендерер объявляет стили, показанный выше явный вызов `EditorRenderer.injectStyles()` подключает их, а возвращённый владелец освобождает.

Жизненный цикл, восстановление внутристрочных виджетов, стили и границы безопасности описаны в последовательном руководстве VitePress.
