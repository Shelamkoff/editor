# Рендерер Gallery

Преобразует сохранённый блок `gallery` в принадлежащий рендереру DOM.
Рендерер Gallery открывает просмотр через `@shelamkoff/expose` версии `2.x` и объявляет стили из экспорта `exposeStylesUrl`. Для раскладки `masonry` он использует `@shelamkoff/masonry` и освобождает экземпляр библиотеки вместе с принадлежащим рендереру DOM.

При установке Rector подключаются зависимости синхронного набора рендереров, включая `@shelamkoff/carousel`, `@shelamkoff/expose` и `@shelamkoff/masonry`. С параметром `blockTypes: []` импорт `@shelamkoff/rector/renderer` по-прежнему разрешает модули набора, а создание встроенных рендереров пропускается.

## Использование

```js
import { EditorRenderer } from '@shelamkoff/rector/renderer'
import { createGalleryRenderer } from '@shelamkoff/rector/renderer/renderers/gallery'

const renderer = new EditorRenderer({ classPrefix: 'article', blockTypes: [] })
renderer.registerRenderer(createGalleryRenderer('article', {}))
const rendererStyles = renderer.injectStyles()
renderer.renderTo(documentData, document.querySelector('#article'))

// При удалении добавленного результата:
renderer.destroy()
rendererStyles.destroy()
```

## Типичные данные

```json
{
  "images": [
    {
      "id": "image-1",
      "url": "https://cdn.example/a.jpg",
      "caption": "A"
    }
  ],
  "layout": "auto",
  "styles": {
    "gap": "8px",
    "borderRadius": "8px",
    "height": "420px"
  },
  "options": {
    "loop": true,
    "zoom": true,
    "navigation": true,
    "captions": true,
    "thumbnails": true,
    "fullscreen": true,
    "autoplayInterval": 3000
  }
}
```

Полный контракт сохранённых данных, включая раскладки, значения по умолчанию и ограничения проверки, описан в [справочнике полей плагина Gallery](../../../plugins/gallery/README.ru.md#поля-данных).

Адреса изображений проходят политику URL для медиафайлов. Рендерер владеет экземплярами `Expose` и обработчиками готовности изображений; `destroy()` освобождает их. Он объявляет стили галереи и `Expose`.

В другом документе или при обязательном `Trusted Types` рендерер использует собственный нативный диалог. В нём сохраняются навигация, зацикливание, подписи, миниатюры, масштабирование, полноэкранный режим, автопоказ, преобразования и скачивание изображений. Глобальная политика по умолчанию не создаётся. Закрытие диалога или уничтожение результата освобождает таймеры и обработчики.

Показанный выше явный вызов `EditorRenderer.injectStyles()` подключает объявленные стили, а возвращённый владелец освобождает их. Для сборки стилей в приложении импортируйте `@shelamkoff/rector/renderer/renderers/gallery/styles.css`, который включает стили галереи и `Expose`.

Жизненный цикл, восстановление внутристрочных виджетов, стили и границы безопасности описаны в последовательном руководстве VitePress.
