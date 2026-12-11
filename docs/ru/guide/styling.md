# Стили

Rector v2 рассматривает стили как ресурсы с явным владельцем. CSS ядра и стили расширений объявляются URL и подключаются reference-counted реестром в документе, которому принадлежит редактор.

## Автоматические стили

При стандартном `injectStyles: true` `createEditor()` подключает:

- переменные ядра и встроенные палитры `Graphite`, `Light` и `Dark`;
- URL из `styles` каждого block definition;
- URL из `styles` каждого inline definition.

Несколько редакторов в одном документе используют одну ссылку на URL. Она удаляется только после уничтожения последнего владельца.

```js
import { createEditor } from '@shelamkoff/rector-core'
import { createParagraphPlugin } from '@shelamkoff/rector-plugin-paragraph'

const editor = createEditor({
  holder,
  plugins: [createParagraphPlugin()],
  theme: 'graphite',
})
```

## Ручной режим стилей

Если приложение собирает CSS, задайте `injectStyles: false` у редактора и подключите стили редактора и выбранных плагинов.

```js
import '@shelamkoff/rector-core/styles.css'
import '@shelamkoff/rector-plugin-paragraph/styles.css'

const editor = createEditor({
  holder,
  plugins: [createParagraphPlugin({ injectStyles: false })],
  injectStyles: false,
})
```

В ручном режиме Rector не подключает ни core, ни definition styles. Нужные файлы импортирует host. Встроенная фабрика, поддерживающая собственный `injectStyles`, может дополнительно убрать свой URL из definition.

При ручном подключении добавьте `@shelamkoff/rector-toc-plugin/styles.css` к стилям редактора. Для просмотра задайте `injectStyles: false` у рендерера и импортируйте `@shelamkoff/rector-renderer/styles.css` и стили каждого зарегистрированного рендерера, включая `@shelamkoff/rector-renderer-toc/styles.css` для оглавления. [Плагин оглавления](https://github.com/Shelamkoff/rector-toc-plugin#readme) · [Рендерер оглавления](https://github.com/Shelamkoff/rector-renderer-toc#readme)

## Встроенный HTML-контент

Передайте `contentStyles: readonly string[]` в `createEditor()` и `EditorRenderer`, чтобы задать самостоятельный CSS-текст приложения для Raw и HTML-слайдов Carousel. Например: `contentStyles: ['body { font: 20px sans-serif; } .article-accent { color: #12549c; }']`. Эти стили применяются и при `injectStyles:false`: этот параметр управляет автоматическим подключением стилей интерфейса.

Контент использует собственный документ без выполнения сценариев, занимает доступную ширину и растёт по содержимому. Таблицы стилей и классы страницы автоматически не копируются. При переносе темы передайте нужные правила контента через `contentStyles`. Единицы размеров области просмотра считаются от окна страницы; явно заданные области прокрутки содержимого остаются рабочими. Исходный HTML в авторской записи сохраняется.

## Классы inline-контента

Тот же `contentStyles` задаёт оформление rich text и завершённых производных представлений авторского текста. `:scope` обозначает отдельное поле контента. Например: `contentStyles: [':scope { font-size:20px; } :scope span.article-accent, :scope code.article-accent { color:#12549c; font-size:1.5em; }']`. Сохраняются обычные специфичность и каскад CSS. Переносите правила страницы с эквивалентной специфичностью, иначе стандартные стили библиотеки могут иметь приоритет. Этот доверенный CSS задаёт приложение; допустимые свойства авторского атрибута `style` по-прежнему ограничены.

Классы авторских элементов `span` и `code` сохраняют исходную HTML-запись в данных. В живом DOM их атрибут использует приватное пространство имён, поэтому обычные классовые селекторы страницы не включают правила интерфейса. Для наблюдения за DOM используйте `span[*|class~="article-accent"]` и `getAttribute('class')`; `classList` и обычный запрос `.article-accent` относятся к пространству классов интерфейса. Поля редактора остаются плоским DOM с нативным выделением; CSS контента не оборачивает и не обрезает глифы.

Стили принадлежат фактическому документу и освобождаются вместе с владельцем. `renderTo(data, foreignContainer)` использует документ контейнера. При переносе отдельного результата `renderBlock()` в другой документ получите там существующий дескриптор `renderer.injectStyles(targetDocument)` и освободите его после использования. Стили страницы автоматически не копируются.

Для живого DOM используйте `setSanitizedHtml()`, `insertSanitizedHtml()` или предоставленный парсер. `sanitizeHtml()` и `normalizeRichText()` остаются строковыми API канонического HTML: строка не переносит пространство имён живого атрибута. Повторный разбор через собственный `innerHTML` возвращает обычные классы; такое представление должно самостоятельно обеспечивать выбранную границу контента.

## Стили расширения

Пользовательское block definition публикует неизменяемые URL:

```js
export function createCalloutPlugin() {
  return Object.freeze({
    type: 'callout',
    label: Object.freeze({ key: 'title', fallback: 'Callout' }),
    icon: '<svg viewBox="0 0 24 24">...</svg>',
    styles: Object.freeze([
      new URL('./callout.css', import.meta.url).href,
    ]),
    schema,
    capabilities,
    setup,
  })
}
```

Стили интерфейса расширения задаются опубликованными URL определения; ядро не читает приватное состояние фабрики. Отдельный параметр `contentStyles` выше задаёт доверенный CSS контента и не берётся из сохранённого HTML или флагов атрибута `sandbox`.

## Стабильные селекторы

Оболочками редактора и блоков владеет ядро. К стабильным верхнеуровневым селекторам относятся:

- `.oe-editor`
- `.oe-blocks`
- `.oe-block`
- `.oe-toolbar`
- `.oe-toolbox`
- `.oe-settings-menu`
- `.oe-inline-toolbar`

Встроенные плагины документируют собственные корни, например `.oe-carousel-block`, `.oe-gallery`, `.oe-image` и `.oe-poll`.

Для закреплённой шапки задайте на `.oe-editor` переменную `--oe-plugin-panel-top-inset: 64px`, указав фактическую высоту шапки в CSS-пикселях. Выпадающие панели плагинов учитывают этот отступ при выборе положения и высоты.

Нельзя использовать DOM блока как состояние приложения. Host работает со снимками и ID из `editor.blocks`; проекция DOM может быть заменена после render, conversion, history replay, read-only перехода или schema-driven update.

## Темы

По умолчанию редактор использует `theme: 'graphite'` и добавляет к корню класс `.oe-theme-graphite`. Другие встроенные палитры можно выбрать через `theme: 'light'` или `theme: 'dark'`. Приложение может передать своё имя темы и оформить класс `.oe-theme-<name>`.

Файл `@shelamkoff/rector-core/styles.css` включает палитры редактора. Палитру `Graphite` можно подключить отдельно через `@shelamkoff/rector-core/styles/themes/graphite.css`, если приложение собирает базовый CSS самостоятельно.

CSS расширения должен использовать переменные `--oe-*`, а не дублировать цвета темы.

## Стили renderer

Владение стилями editor и renderer независимо. `EditorRenderer` подключает URL `styles` зарегистрированных block/inline renderers, пока его собственный `injectStyles` не отключён. Уничтожение renderer или owner освобождает ссылки.

Тема рендерера по умолчанию — `dark`. Чтобы использовать палитру редактора, задайте `theme: 'graphite'`. В ручном режиме файл `@shelamkoff/rector-renderer/styles.css` включает базовые стили и палитру `Graphite`.

## Безопасность CSS

Ограничивайте CSS расширения его корневым классом. Не применяйте селекторы к произвольному DOM приложения и не используйте CSS-состояние как сериализованные данные. Единственным persistence source остаётся канонический документ.
