# Отображение документов

`EditorRenderer` превращает сохранённый документ Rector в DOM без элементов редактирования, истории, выделения и панелей инструментов. Он предназначен для страниц статей, предварительного просмотра, экспорта и любого представления, которому нужен только итоговый документ.

Для отображения документов используйте пакет `@shelamkoff/rector-renderer`. Он регистрирует рендерер абзаца по умолчанию. Подключайте отдельные пакеты рендереров для других типов блоков.

## Основное использование

Этот пример отображает документ, состоящий из абзацев.

```js
import { EditorRenderer } from '@shelamkoff/rector-renderer'

const renderer = new EditorRenderer({ theme: 'dark' })
renderer.renderTo(documentData, document.querySelector('#article'))

// При удалении представления:
renderer.destroy()
```

Рендерер напрямую принимает текущий документ из `editor.save()`. Поля документа `version: '2.0.0'` и `blocks` обязательны; каждому блоку нужны уникальный непустой `id`, `type`, точный `dataVersion` и корректные `data` плагина. Только `time` необязателен. Полный контракт описан в разделе [«Формат документа»](/ru/guide/document-format).

## Конфигурация

```ts
import type { DocumentValidationIssue } from '@shelamkoff/rector-model/types'
import type { InlineWidgetRenderer, LocaleValue } from '@shelamkoff/rector-renderer/types'

interface RendererConfig {
  injectStyles?: boolean
  contentStyles?: readonly string[]
  classPrefix?: string
  throwOnUnknown?: boolean
  theme?: 'dark' | 'light' | 'graphite'
  onValidationError?: (
    issue: DocumentValidationIssue & { readonly type: string }
  ) => void | Promise<void>
  locale?: Record<string, LocaleValue>
  inlineRenderers?: InlineWidgetRenderer[]
}
```

| Параметр | Значение по умолчанию | Назначение |
| --- | --- | --- |
| `injectStyles` | `true` | автоматически загрузить базовые стили и стили зарегистрированных рендереров при первом отображении |
| `contentStyles` | `[]` | скопированный CSS-текст приложения для rich text, производных представлений авторского текста, Raw и HTML-слайдов Carousel; не зависит от автоматических стилей интерфейса |
| `classPrefix` | `editor` | пространство имён классов результата |
| `throwOnUnknown` | `true` | выбросить исключение для незарегистрированного блока вместо вывода заглушки |
| `theme` | `dark` | тема рендерера. Выберите `graphite`, чтобы повторить палитру редактора, или задайте `light` либо `dark` |
| `onValidationError` | нет | получить неизменяемое уведомление `{ blockId?, type, reason }` без пользовательского содержимого для ошибочных данных зарегистрированного блока |
| `locale` | встроенный английский | плоский словарь сообщений `renderer.*` |
| `inlineRenderers` | нет | только для чтения проекции внутристрочных виджетов, проверяемые той же схемой виджета, что и в редакторе |

`InlineWidgetRenderer.schema` — это та же версионируемая схема внутристрочного виджета, которую использует описание расширения редактора. Перед вызовом `InlineWidgetRenderer.render()` рендерер декодирует и проверяет канонические данные через эту схему; неизвестные, ошибочные или неподдерживаемые данные виджета никогда не активируются как разметка.

Каждый зарегистрированный рендерер блока аналогично является `BlockRendererDefinition` со своей `schema`. Встроенные определения привязаны к тому же `BlockDataSchema`, что и соответствующий плагин редактора, поэтому текущая `dataVersion`, проверка и обход rich-text-полей имеют один источник истины.

При регистрации Rector один раз читает свойства схемы и захватывает её версию и методы с исходным объектом `this`. Поздняя замена метода не меняет зарегистрированный контракт; изменяемое состояние исходного объекта остаётся у приложения. Каждый результат декодирования обязан сохранить точную версию и содержать объект данных JSON. Список стилей внутристрочного рендерера также копируется при регистрации.

По умолчанию отсутствие рендерера приводит к явной ошибке. Устанавливайте `throwOnUnknown: false` только тогда, когда приложение со смешанными версиями намеренно допускает заглушку вместо неподдерживаемого блока. Заглушка получает класс `<classPrefix>-unknown` и атрибут `data-block-type`, но не воспроизводит отсутствующее содержимое.

Перед вызовом зарегистрированного рендерера Rector проверяет текущую оболочку и точный `dataVersion`, затем декодирует данные через схему определения. Ошибочные данные или версия вызывают уведомление `onValidationError` без пользовательского содержимого и приводят к `InvalidBlockDataError`; известный ошибочный блок не становится инертным. Ошибки наблюдателя, включая отклонение возвращённого `Promise`, изолируются и не меняют отказ. Пользовательский рендерер обязан предоставить схему точной версии.

Передайте `dataSource`, `compareRevisions`, `onError` и `maxVoters` третьим аргументом `createPollRenderer(classPrefix, locale, options)` из пакета `@shelamkoff/rector-renderer-poll`. `onError` может вернуть `Promise`; ошибки обработчика изолируются от состояния рендерера. `compareRevisions(next, current)` должна возвращать положительное число, только если `next` новее; без неё разные непрозрачные редакции применяются в порядке получения. Рендерер загружает актуальные результаты и подписывается на них, не изменяя переданный документ. Вызов `destroy()` отменяет запросы и подписку.

## Контракты типизации

Импортируйте исполняемые значения из `@shelamkoff/rector-renderer`, общие типы документа из `@shelamkoff/rector-model/types`, а контракты рендерера из `@shelamkoff/rector-renderer/types`.

```ts
import { EditorRenderer } from '@shelamkoff/rector-renderer'
import type {
  EditorOutputData,
  EditorBlockData,
  EditorInlineWidget,
} from '@shelamkoff/rector-model/types'
import type { ParagraphBlock } from '@shelamkoff/rector-model/shared/blockDataTypes.js'
import type {
  BlockRenderer,
  BlockRendererDefinition,
  RendererConfig,
  InlineWidgetRenderer,
} from '@shelamkoff/rector-renderer/types'
```

Общая точка входа модели экспортирует оболочку `EditorOutputData`, блок `EditorBlockData` и запись внутристрочного виджета `EditorInlineWidget`. Именованные типы блоков, например `ParagraphBlock`, `ImageBlock` и `PollBlock`, доступны в `@shelamkoff/rector-model/shared/blockDataTypes.js`. Приложения с редактором также могут импортировать типы блоков из `@shelamkoff/rector-core/types`.

`editor.save()` возвращает `EditorOutputData`, который можно напрямую передать в `renderer.render()` или `renderer.renderTo()`. Для известных встроенных данных используйте соответствующий тип блока, а для собственных — `EditorBlockData<'callout', CalloutData>`. Тип `EditorOutputData<ParagraphBlock>` описывает документ только с абзацами; без параметра типа документ также допускает пользовательские блоки.

Точка входа типов рендерера экспортирует `BlockRenderer`, привязанный к схеме `BlockRendererDefinition`, `InlineParser`, `RendererContext`, `InlineWidgetRenderer` и `RendererConfig`. Для типов `PollDataSource` и `PollRendererConfig` используйте `@shelamkoff/rector-renderer-poll/types`. Типы данных `PollData`, `PollResults` и `PollVoter` доступны в `@shelamkoff/rector-model/shared/blockDataTypes.js`.

При обновлении существующих импортов используйте канонические имена ниже. Прежние псевдонимы удалены из текущего API:

| Прежний тип | Текущий тип из `@shelamkoff/rector-model/types` |
| --- | --- |
| `EditorDocument`, `OutputData` рендерера | `EditorOutputData` |
| `OutputBlockData<T, D>` рендерера | `EditorBlockData<T, D>` |
| `InlineWidget<T, D>` рендерера | `EditorInlineWidget<T, D>` |

## Методы отображения

`renderBlock(block)` возвращает элемент одного блока или применяет выбранную политику неизвестного типа. Полученный элемент принадлежит этому экземпляру рендерера; перед удалением освободите его через `renderer.destroy(element)`.

`render(data)` возвращает оболочку со всеми блоками. Место добавления выбирает вызывающая сторона, но освобождением продолжает владеть рендерер; для него вызовите `renderer.destroy(wrapper)`.

`renderTo(data, container)` заменяет принадлежащий рендереру результат в контейнере и запоминает элементы для последующего освобождения.

```js
const wrapper = renderer.render(documentData)
preview.replaceChildren(wrapper)
```

Для многократно обновляемого контейнера предпочтительнее `renderTo()`, потому что владение освобождением выражено явно.

## Частичные обновления и редакции блоков

`renderTo()` сопоставляет блоки по устойчивому `id` и текущему порядку. Неизменившийся блок сохраняет тот же элемент DOM и принадлежащие рендереру ресурсы; заменяется только изменившийся блок. Повторная регистрация или удаление рендерера отменяет повторное использование элементов этого типа.

Если у блока нет `revision`, Rector сравнивает полную сигнатуру его `type`, `data`, `tunes` и `inline`. Источник данных, уже поддерживающий достоверную редакцию содержимого или устойчивый хеш, может передать его в `block.revision`. Тогда Rector сравнит это значение за постоянное время без сериализации данных блока:

```js
const block = {
  id: 'intro',
  revision: 'sha256:9f4c…',
  type: 'paragraph',
  dataVersion: 2,
  data: { text: 'Здравствуйте' },
}
```

Используйте для `revision` строку или конечное число и меняйте её при каждом изменении `data`, `tunes` или `inline`. Одинаковая редакция для разного содержимого намеренно сообщает рендереру, что блок не изменился. Редактор сохраняет входящую редакцию, пока блок не тронут, и удаляет её после первого локального изменения, потому что не может создать следующую редакцию от имени источника данных.

## Регистрация рендереров

Подключите пакет рендерера нужного типа и передайте результат его фабрики в `registerRenderer()`. В примере рендерер заголовков дополняет абзацы.

```js
import { EditorRenderer } from '@shelamkoff/rector-renderer'
import { createHeaderRenderer } from '@shelamkoff/rector-renderer-heading'

const locale = {}
const renderer = new EditorRenderer({ locale })
renderer.registerRenderer(createHeaderRenderer(renderer.getClassPrefix(), locale))
renderer.renderTo(documentData, container)
```

При регистрации пользовательского рендерера укажите каноническую схему блока.

```js
renderer.registerRenderer({
  type: 'callout',
  schema: calloutDataSchema,
  render(block, parseInline, context) {
    const element = context.ownerDocument.createElement('aside')
    element.append(parseInline(block.data.text))
    return element
  },
})

renderer.hasRenderer('callout')
renderer.getRegisteredTypes()
renderer.unregisterRenderer('callout')
```

Схема обязательна и выполняется до `render()`. Повторная регистрация типа заменяет рендерер для будущего результата.

Блочный рендерер должен возвращать **новый для каждого живого результата `HTMLElement` из `context.ownerDocument`**. Возвращаемый элемент должен быть отсоединён от документа; нельзя передавать уже смонтированный элемент другого приложения или контейнера. Повторное использование элемента для разных блоков или экземпляров рендерера отклоняется; использовать его снова можно только после уничтожения прежнего результата. Если настройка возвращённого элемента завершается ошибкой, вызывается `destroy(element)` для освобождения ресурсов. До удаления рендерера с ресурсами в `destroy(element)` освободите уже добавленный им результат.

## Загрузка только используемых типов

Динамический импорт позволяет загружать рендерер из отдельного установленного пакета, только когда нужный тип встречается в документе. Зарегистрируйте его до вызова `renderTo()`.

```js
import { EditorRenderer } from '@shelamkoff/rector-renderer'

const locale = {}
const renderer = new EditorRenderer({ locale })

if (documentData.blocks.some(block => block.type === 'heading')) {
  const { createHeaderRenderer } = await import('@shelamkoff/rector-renderer-heading')
  renderer.registerRenderer(createHeaderRenderer(renderer.getClassPrefix(), locale))
}

renderer.renderTo(documentData, container)
```

## Внутристрочное форматирование и виджеты

Каждый рендерер блока получает `parseInline(text)`. Функция очищает поддерживаемую внутристрочную разметку и возвращает `DocumentFragment`. Добавляйте этот фрагмент в DOM вместо назначения `innerHTML`.

Постоянные виджеты используют `InlineWidgetRenderer` с `type`, той же канонической `schema`, что и расширение редактора, и методом `render(id, data, context)`. Каждый вызов должен возвращать новый, не подключённый к родительскому узлу `HTMLElement` из `context.ownerDocument`. Уже подключённые, ранее вложенные, созданные в чужом документе или повторно использованные элементы отклоняются: проекция не должна перемещать чужие DOM-узлы.

HTML-поля блока обходятся через `BlockDataSchema.mapRichText()`. Поэтому Rector раскрывает заполнители <code>&#123;&#123;id&#125;&#125;</code> через ту же карту полей, что использует редактор, а не поддерживает второй контракт только для рендерера.

## Стили

При стандартном `injectStyles: true` первый рендеринг автоматически получает уникальные URL базовых таблиц и стилей зарегистрированных рендереров. Уничтожение последнего результата или полный `renderer.destroy()` освобождает этого владельца. `getStyleUrls()` возвращает URL, а `injectStyles()` остаётся доступным для явной предварительной загрузки и возвращает независимый дескриптор освобождения.

```js
import { EditorRenderer } from '@shelamkoff/rector-renderer'
import { createGalleryRenderer } from '@shelamkoff/rector-renderer-gallery'
import '@shelamkoff/rector-renderer/styles.css'
import '@shelamkoff/rector-renderer-gallery/styles.css'

const locale = {}
const renderer = new EditorRenderer({ injectStyles: false, locale })
renderer.registerRenderer(createGalleryRenderer(renderer.getClassPrefix(), locale))
renderer.renderTo(galleryDocument, container)
```

При `injectStyles: false` импортируйте базовые стили рендерера и `styles.css` каждого нужного пакета, включая `@shelamkoff/rector-renderer-paragraph/styles.css` для документов с абзацами.

## Освобождение ресурсов

`destroy(target)` принимает контейнер, ранее переданный в `renderTo()`, оболочку из `render()` или элемент из `renderBlock()`. Метод вызывает необязательный `destroy(element)` владеющего рендерера блока, очищает принадлежащий рендереру результат и забывает его. `destroy()` без аргумента освобождает все результаты этого экземпляра.

Контейнер приложения не удаляется. Освобождаются наблюдатели, обработчики и сторонние экземпляры, после чего запись об установке забывается. Автоматически подключённые стили освобождаются, когда не остаётся принадлежащих рендереру результатов. Отдельный дескриптор, возвращённый явным `injectStyles()`, имеет собственный жизненный цикл и должен быть освобождён своим методом `destroy()`.

## Граница безопасности

Данные рендерера могут поступить из хранилища или внешней службы и остаются недоверенными. Встроенные рендереры используют общую очистку HTML, URL и стилей. Пользовательский рендерер обязан применять `textContent`, `parseInline()`, безопасные методы атрибутов и явные разрешающие списки. Нельзя считать содержимое безопасным только потому, что оно ранее прошло через редактор.

Точные данные блоков и специальные зависимости перечислены в [каталоге рендереров](/ru/reference/editor/renderers/index).
