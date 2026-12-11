---
title: "Блочные плагины"
outline: deep
editLink: false
---

# Блочные плагины

У каждого блочного плагина свой пакет. Передайте определения нужных блоков в массиве `plugins` при вызове `createEditor()`.

| Плагин | Тип | Назначение |
| --- | --- | --- |
| [Paragraph](/ru/reference/editor/plugins/paragraph) | `paragraph` | Абзац с форматированием, выравниванием, внутристрочными инструментами и виджетами. |
| [Heading](/ru/reference/editor/plugins/heading) | `heading` | Заголовок уровня 2–6 с выравниванием, форматированием, виджетами и выбором уровня. |
| [List](/ru/reference/editor/plugins/list) | `list` | Нумерованный или маркированный список с разделением и объединением пунктов, выходом из блока и преобразованием выделенных пунктов. |
| [Quote](/ru/reference/editor/plugins/quote) | `quote` | Цитата с текстом и необязательной подписью. |
| [Code](/ru/reference/editor/plugins/code) | `code` | Блок кода с выбором языка и необязательной подсветкой синтаксиса. |
| [Image](/ru/reference/editor/plugins/image) | `image` | Изображение с загрузкой, подписью, размерами, рамкой, фоном и режимом вписывания. |
| [Delimiter](/ru/reference/editor/plugins/delimiter) | `delimiter` | Визуальный разделитель без содержимого. |
| [Table](/ru/reference/editor/plugins/table) | `table` | Редактируемая таблица с необязательной строкой заголовков. |
| [Checklist](/ru/reference/editor/plugins/checklist) | `checklist` | Контрольный список с независимым состоянием каждого пункта. |
| [Warning](/ru/reference/editor/plugins/warning) | `warning` | Выделенный информационный блок с редактируемыми заголовком и сообщением. |
| [Embed](/ru/reference/editor/plugins/embed) | `embed` | Видео YouTube или Vimeo с подписью, обложкой и сведениями предварительного просмотра. |
| [Raw](/ru/reference/editor/plugins/raw) | `raw` | Блок для ввода произвольного HTML. |
| [Gallery](/ru/reference/editor/plugins/gallery) | `gallery` | Галерея изображений с макетами, подписями, настройками вида, сортировкой и параметрами просмотра. |
| [Carousel](/ru/reference/editor/plugins/carousel) | `carousel` | Карусель из изображений, видео и очищенного HTML с навигацией, пагинацией, миниатюрами, автопрокруткой и управлением порядком. |
| [Attaches](/ru/reference/editor/plugins/attaches) | `attaches` | Один или несколько скачиваемых файлов с вариантами представления. |
| [LinkPreview](/ru/reference/editor/plugins/link-preview) | `linkPreview` | Предварительный просмотр ссылки с семью шаблонами и необязательными метаданными приложения. |
| [Toggle](/ru/reference/editor/plugins/toggle) | `toggle` | Сворачиваемый блок с заголовком, форматируемым содержимым и сохраняемым состоянием. |
| [Columns](/ru/reference/editor/plugins/columns) | `columns` | Двух- и трёхколоночные макеты для форматируемого содержимого. |
| [Spoiler](/ru/reference/editor/plugins/spoiler) | `spoiler` | Скрываемое содержимое с редактируемой подписью. |
| [Poll](/ru/reference/editor/plugins/poll) | `poll` | Опрос с одиночным или множественным выбором и локальными либо предоставленными приложением актуальными результатами. |
| [Person](/ru/reference/editor/plugins/person) | `person` | Одна или несколько карточек профиля с обрезанным аватаром, биографией, ролью и ссылками. |

Для автоматически обновляемого оглавления с вложенными уровнями используйте блок `toc` из `@shelamkoff/rector-toc-plugin` и рендерер из `@shelamkoff/rector-renderer-toc`. [Интеграция Rector TOC](https://github.com/Shelamkoff/rector-toc-plugin#readme)

## Загрузка плагинов по типам документа

В этом примере редактор поддерживает абзацы и изображения. Пакет изображений загружается, когда в документе есть блок этого типа.

```bash
npm install @shelamkoff/rector-core @shelamkoff/rector-plugin-paragraph @shelamkoff/rector-plugin-image
```

```js
import { createEditor } from '@shelamkoff/rector-core'
import { createParagraphPlugin } from '@shelamkoff/rector-plugin-paragraph'

const plugins = [createParagraphPlugin()]

if (documentData.blocks.some(block => block.type === 'image')) {
  const { createImagePlugin } = await import('@shelamkoff/rector-plugin-image')
  plugins.push(createImagePlugin({ uploadFile }))
}

const editor = createEditor({ holder, data: documentData, plugins })
```

Загрузите плагины остальных типов документа перед вызовом `createEditor()`. Редактор выбирает `paragraph`, если этот плагин зарегистрирован. В остальных случаях используется первый плагин из списка. Чтобы явно задать тип блока по умолчанию, укажите зарегистрированный тип в `defaultBlock`.

## Владение настройками

Фабрики один раз читают собственные перечисляемые свойства настроек и игнорируют унаследованные параметры. Значения свойств с функцией чтения проверяются и используются из этого снимка. Списки действий `actions` и социальные правила Person `socialResolvers` копируются в собственные неизменяемые массивы и записи; объекты приложения остаются изменяемыми. Изменение исходного списка или записи не меняет уже созданное определение. Используемые поля записей читаются один раз, включая унаследованные или неперечисляемые свойства с функцией чтения. Функции сохраняют захваченный обработчик и исходный объект `this`; значения `RegExp` сохраняют свою идентичность. Обработчики могут читать текущее состояние приложения.

Фабрика Poll один раз считывает методы `load`, `vote` и необязательный `subscribe`. Методы сохраняют исходный объект `this` и могут читать текущее состояние сервиса.

Определение можно использовать в разных редакторах. Каждый редактор владеет отдельными рабочими ресурсами, сигналами операций, данными документа и историей.

## Разработка плагинов

Последовательное руководство VitePress описывает обязательный контракт, необязательные возможности, границы команд, сопоставление текстовых полей, стили, локализацию, жизненный цикл, безопасность и контракт соответствующего рендерера.
