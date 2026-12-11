---
title: "Рендерер Paragraph"
outline: deep
editLink: false
---

# Рендерер Paragraph

Преобразует сохранённый блок `paragraph` в принадлежащий рендереру DOM.

## Использование

```bash
npm install @shelamkoff/rector-renderer
```

```js
import { EditorRenderer } from '@shelamkoff/rector-renderer'

const renderer = new EditorRenderer({ classPrefix: 'article' })
const rendererStyles = renderer.injectStyles()
renderer.renderTo(documentData, document.querySelector('#article'))

// При удалении добавленного результата:
renderer.destroy()
rendererStyles.destroy()
```

`EditorRenderer` регистрирует рендерер абзацев по умолчанию. Чтобы создать его напрямую, добавьте `@shelamkoff/rector-renderer-paragraph` в зависимости приложения и импортируйте из него `createParagraphRenderer`.

## Типичные данные

```json
{ "text": "Привет, <strong>мир</strong>" }
```

Выравнивание блока хранится в `block.tunes.textAlign`, а не в данных абзаца. Поле `text` проходит общий обработчик внутристрочной разметки, включая поддерживаемые внутристрочные виджеты. Рендерер объявляет одну таблицу стилей и не создаёт обработчиков или сторонних экземпляров.

Если рендерер объявляет стили, показанный выше явный вызов `EditorRenderer.injectStyles()` подключает их, а возвращённый владелец освобождает.

Жизненный цикл, восстановление внутристрочных виджетов, стили и границы безопасности описаны в последовательном руководстве VitePress.
