# Рендерер Carousel

Преобразует сохранённый блок `carousel` в принадлежащий рендереру DOM.
Рендерер Carousel использует `@shelamkoff/carousel` версии 2 и его экспорт `carouselStylesUrl`.

Синхронная точка входа `@shelamkoff/rector/renderer` включает все встроенные рендереры, поэтому до её импорта установите `@shelamkoff/carousel` и `@shelamkoff/expose`. Значение `blockTypes: []` отключает создание встроенных рендереров, но не меняет правила разрешения модулей ESM.

## Использование

```js
import { EditorRenderer } from '@shelamkoff/rector/renderer'
import { createCarouselRenderer } from '@shelamkoff/rector/renderer/renderers/carousel'

const renderer = new EditorRenderer({ classPrefix: 'article', blockTypes: [] })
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

Полный контракт сохранённых данных, включая требования к слайдам и значения параметров по умолчанию, описан в [справочнике полей плагина Carousel](../../../plugins/carousel/README.ru.md#поля-данных).

Интерактивная карусель работает на странице и в кадрах того же источника. При строгой политике `Trusted Types` карусель поддерживает клавиатуру, жесты и настроенное автовоспроизведение, если отключены `navigation`, `pagination` и `thumbnails`. Когда включена хотя бы одна из этих настроек, рендерер показывает все слайды по порядку в статической раскладке.

Адреса изображений и видео проходят политику URL для медиафайлов, а HTML-слайды — очиститель произвольного HTML и фрейм без выполнения сценариев. CSS-текст приложения передаётся через `EditorRenderer({ contentStyles: ['body { font: 20px sans-serif; }'] })`; таблицы стилей страницы не копируются. Результат владеет ресурсами Carousel и HTML и освобождает их в `destroy()`. Он объявляет собственные стили и стили Carousel.

Если рендерер объявляет стили, показанный выше явный вызов `EditorRenderer.injectStyles()` подключает их, а возвращённый владелец освобождает.

Жизненный цикл, восстановление внутристрочных виджетов, стили и границы безопасности описаны в последовательном руководстве VitePress.
