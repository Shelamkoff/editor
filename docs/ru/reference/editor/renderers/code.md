---
title: "Рендерер Code"
outline: deep
editLink: false
---

# Рендерер Code

Преобразует сохранённый блок `code` в принадлежащий рендереру DOM.

## Использование

```bash
npm install @shelamkoff/rector-renderer @shelamkoff/rector-renderer-code
```

```js
import { EditorRenderer } from '@shelamkoff/rector-renderer'
import { createCodeRenderer } from '@shelamkoff/rector-renderer-code'

const renderer = new EditorRenderer({ classPrefix: 'article' })
renderer.registerRenderer(createCodeRenderer('article', {}))
const rendererStyles = renderer.injectStyles()
renderer.renderTo(documentData, document.querySelector('#article'))

// При удалении добавленного результата:
renderer.destroy()
rendererStyles.destroy()
```

## Типичные данные

```json
{ "code": "const value = 1", "language": "javascript", "fontSize": 16 }
```

Рендерер применяет сохранённый `fontSize` и использует 13 пикселей по умолчанию. Код отображается как текст и при наличии модуля подсветки получает синтаксическое выделение. Обработчик кнопки копирования освобождается вместе с результатом. Рендерер объявляет одну таблицу стилей.

Если рендерер объявляет стили, показанный выше явный вызов `EditorRenderer.injectStyles()` подключает их, а возвращённый владелец освобождает.

Жизненный цикл, восстановление внутристрочных виджетов, стили и границы безопасности описаны в последовательном руководстве VitePress.
