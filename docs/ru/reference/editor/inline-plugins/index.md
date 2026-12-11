---
title: "Внутристрочные плагины"
outline: deep
editLink: false
---

# Внутристрочные плагины

Внутристрочные плагины сохраняют структурированные данные внутри текста, не превращая их в непрозрачный HTML. Rector записывает устойчивый заполнитель `{{widgetId}}` в текстовое поле и соответствующий объект `{ type, data }` в карту `inline` блока.

## Встроенные плагины

| Плагин | Точка входа | Назначение |
| --- | --- | --- |
| [Образец цвета](/ru/reference/editor/inline-plugins/color) | `@shelamkoff/rector-plugin-color` | Сохраняемый образец с редактируемым значением цвета |
| [Упоминание](/ru/reference/editor/inline-plugins/mention) | `@shelamkoff/rector-plugin-mention` | Поиск и вставка сущности из источника приложения |

## Регистрация

```bash
npm install @shelamkoff/rector-core @shelamkoff/rector-plugin-paragraph @shelamkoff/rector-plugin-color @shelamkoff/rector-plugin-mention
```

```js
import { createEditor } from '@shelamkoff/rector-core'
import { createParagraphPlugin } from '@shelamkoff/rector-plugin-paragraph'
import { createColorSwatchPlugin } from '@shelamkoff/rector-plugin-color'
import { createMentionPlugin } from '@shelamkoff/rector-plugin-mention'

const editor = createEditor({
  holder,
  plugins: [createParagraphPlugin()],
  inlinePlugins: [
    createColorSwatchPlugin(),
    createMentionPlugin({
      searchFunction: async query => searchPeople(query),
    }),
  ],
})
```

Внутристрочный плагин — неизменяемый `InlinePluginDefinition`: он содержит версионируемую `schema`, необязательные возможности `toText`, `paste`, `editing`, `insertion` и поддержку триггера, а также фабрику `setup()`. Среда выполнения каждого редактора создаёт экземпляры виджетов через `create(id, initial, context)`. Изменение данных выполняется через `context.updateData()`, а устойчивый идентификатор виджета принадлежит модели документа.

Необязательный чистый `toText(data)` предоставляет обычный канонический текст для подписей блока без монтирования виджета. Экземпляры блоков читают его через `context.getFieldText(fieldKey)`, который также сохраняет буквальные и неизвестные токены и однократно декодирует сущности. Обработчик получает отдельный декодированный снимок, неизменяемый на всех уровнях вложенности, и синхронно возвращает строку. Виджет упоминания включает настроенный символ запуска и имя; цветовой образец возвращает каноническое значение цвета. Запросы не создают экземпляры виджетов и не обращаются к источнику поиска.

Интерактивные изменения выполняются через предоставленный Rector контекст изменения, чтобы одно завершённое действие создавало один шаг отмены. DOM всплывающего элемента, таймеры, запросы, обработчики событий и объектные URL освобождаются в жизненном цикле плагина.

Полный контракт, правила безопасности, соответствующий рендерер, граница истории и жизненный цикл описаны в последовательном руководстве VitePress.
