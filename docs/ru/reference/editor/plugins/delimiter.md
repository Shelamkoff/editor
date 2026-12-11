---
title: "Блочный плагин Delimiter"
outline: deep
editLink: false
---

# Блочный плагин Delimiter

Визуальный разделитель без содержимого.

## Установка и регистрация

```bash
npm install @shelamkoff/rector-core @shelamkoff/rector-plugin-delimiter
```

```js
import { createEditor } from '@shelamkoff/rector-core'
import { createDelimiterPlugin } from '@shelamkoff/rector-plugin-delimiter'

const editor = createEditor({
  holder: document.querySelector('#editor'),
  plugins: [createDelimiterPlugin()],
})
```

Тип блока — `delimiter`.

## Данные

```json
{}
```

Блок принимает объект `data` и сериализует его как `{}`. Настраиваемых полей данных нет; значения, не являющиеся объектом, не проходят проверку.

## Конфигурация

Каждый встроенный блочный плагин принимает два параметра владения стилями: `injectStyles?: boolean` по умолчанию равен `true`; укажите `false`, если приложение само включает CSS этого плагина. `css?: string` добавляет URL таблицы стилей приложения после стандартной, а при отключённой стандартной инъекции служит URL замены.


## Возможности

Вставка через меню добавления и отображение документа.

## История, жизненный цикл и стили

Экземпляр блока получает ограниченный контекст: `context.updateData(producer)` изменяет данные, `context.commitDomMutation(operation)` защищает изменения форматированного текста, а `context.beginTask()` позволяет сохранить асинхронный результат. Завершённое действие создаёт один шаг истории. Экземпляр блока и среда плагина освобождают ресурсы через `destroy()`; Rector удаляет подключённые стили после освобождения последнего владельца.

Не удаляйте контейнер редактора до вызова `editor.destroy()`.

## Вывод документа

Используйте фабричную функцию из `@shelamkoff/rector-renderer-delimiter`. Последовательное руководство VitePress описывает проверку данных, текущий формат документа, разработку расширений, диагностику, безопасность и стили.
