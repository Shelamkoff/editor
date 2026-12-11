---
title: "Рендерер Carousel"
outline: deep
editLink: false
---

# Рендерер Carousel

Преобразует сохранённый блок `carousel` в принадлежащий рендереру DOM.
Рендерер Carousel использует `@shelamkoff/carousel` версии 2 и его экспорт `carouselStylesUrl`.

## Использование

```bash
npm install @shelamkoff/rector-renderer @shelamkoff/rector-renderer-carousel
```

```js
import { EditorRenderer } from '@shelamkoff/rector-renderer'
import { createCarouselRenderer } from '@shelamkoff/rector-renderer-carousel'

const renderer = new EditorRenderer({ classPrefix: 'article' })
renderer.registerRenderer(createCarouselRenderer('article', {}))
const rendererStyles = renderer.injectStyles()
renderer.renderTo(documentData, document.querySelector('#article'))

// При удалении добавленного результата:
renderer.destroy()
rendererStyles.destroy()
```

## Типичные данные

```json
{
  "slides": [
    { "id": "cover", "type": "image", "src": "https://cdn.example/cover.jpg", "alt": "Обложка", "caption": "Первый слайд" },
    { "id": "clip", "type": "video", "src": "https://cdn.example/clip.mp4", "poster": "https://cdn.example/poster.jpg", "caption": "Видео" },
    { "id": "note", "type": "html", "html": "<strong>Очищенный HTML</strong>" }
  ],
  "options": { "loop": true, "autoplay": false, "autoplayDelay": 5000, "navigation": true, "pagination": true, "thumbnails": false, "aspectRatio": "16 / 9" }
}
```

Адаптивные параметры, встроенные переходы и требования к каждому слайду
описаны в справочнике плагина. [Поля блока Carousel](/ru/reference/editor/plugins/carousel#поля-данных)

## Показ слайдов

Интерактивная карусель работает на странице и во фреймах того же источника.
Для порогов ширины, ввода и настроек уменьшения движения рендерер использует
окно целевого документа. Параметры задают число видимых слайдов, шаг
прокрутки, раскладку и переход. В коротких циклах и при переходах между
поверхностями могут появляться декоративные снимки слайдов. Медиа и встроенное
содержимое продолжают работать в исходных слайдах.

В документе без активного окна рендерер показывает слайды по порядку в
статической раскладке. Тот же режим используется при обязательном применении
`Trusted Types`, если включены стандартные стрелки, индикаторы страниц или
миниатюры. Установите `navigation`, `pagination` и `thumbnails` в `false`,
чтобы сохранить интерактивное воспроизведение, управление с клавиатуры,
жесты и совместимые эффекты при такой политике. Отключённые плагины остаются
выключенными в обоих режимах.

## Настройки приложения

В сохранённом поле `options.runtimePreset` можно указать имя набора настроек,
который зарегистрировало приложение. В примере настройки `feature-story`
применяются, когда это имя сохранено в блоке.

Для примера установите `@shelamkoff/carousel`, так как приложение импортирует из него `createFocusEffect`.

```bash
npm install @shelamkoff/carousel
```

```js
import { EditorRenderer } from '@shelamkoff/rector-renderer'
import { createCarouselRenderer } from '@shelamkoff/rector-renderer-carousel'
import { createFocusEffect } from '@shelamkoff/carousel'

const runtimePresets = {
  'feature-story': () => ({
    plugins: [createFocusEffect({ scale: 0.9, opacity: 0.7 })],
  }),
}
const renderer = new EditorRenderer({ classPrefix: 'article' })
renderer.registerRenderer(createCarouselRenderer('article', {}, { runtimePresets }))
renderer.renderTo(documentData, document.querySelector('#article'))
renderer.destroy()
```

При прямой регистрации передайте `{ runtimePresets }` третьим аргументом
`createCarouselRenderer()`. Функция получает `root`, `ownerDocument`, отдельные
снимки `options` и `slides` и список стандартных `plugins` только для чтения.
Она синхронно возвращает объект параметров. Его поля переопределяют настройки
показа. В возвращённом списке `plugins` плагин с тем же именем заменяет
прежний, а остальные добавляются к списку. Для каждой карусели создавайте
отдельные экземпляры. При неизвестном имени используются сохранённые
настройки.

Собственную геометрию, раскладки, эффекты, переходы, формат счётчика и HTML
стрелок определяет код приложения. Документ хранит имя набора и параметры
JSON. Приложение передаёт зарегистрированные функции и отвечает за их
жизненный цикл. [Документация Carousel 2](https://github.com/Shelamkoff/carousel/blob/master/README.ru.md)

## Ресурсы вывода

Адреса изображений и видео проходят проверку URL для медиафайлов. HTML-слайды
очищаются и отображаются во фрейме без выполнения сценариев. Передайте для них
CSS-текст через `new EditorRenderer({ contentStyles: ['body { font: 20px sans-serif; }'] })`.
Результат владеет каруселью, подписками и встроенным HTML. Он освобождает их
при вызове `destroy()` и объявляет стили рендерера и Carousel.

Если рендерер объявляет стили, показанный выше явный вызов `EditorRenderer.injectStyles()` подключает их, а возвращённый владелец освобождает.
