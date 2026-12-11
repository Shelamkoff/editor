---
title: "Рендерер Person"
outline: deep
editLink: false
---

# Рендерер Person

Преобразует сохранённый блок `person` в принадлежащий рендереру DOM.
Рендерер Person использует `@shelamkoff/carousel` версии 2 и его экспорт `carouselStylesUrl`.

## Использование

```bash
npm install @shelamkoff/rector-renderer @shelamkoff/rector-renderer-person
```

```js
import { EditorRenderer } from '@shelamkoff/rector-renderer'
import { createPersonRenderer } from '@shelamkoff/rector-renderer-person'

const renderer = new EditorRenderer({ classPrefix: 'article' })
renderer.registerRenderer(createPersonRenderer('article', {}))
const rendererStyles = renderer.injectStyles()
renderer.renderTo(documentData, document.querySelector('#article'))

// При удалении добавленного результата:
renderer.destroy()
rendererStyles.destroy()
```

## Типичные данные

```json
{
  "persons": [
    {
      "id": "person-1",
      "avatar": "https://cdn.example/ada.jpg",
      "name": "Ada",
      "role": "Автор",
      "bio": "",
      "links": [
        {
          "id": "link-1",
          "type": "website",
          "url": "https://example.com"
        }
      ]
    }
  ]
}
```

Полный контракт сохранённых данных описан в [справочнике полей плагина Person](/ru/reference/editor/plugins/person#поля-данных).

Профили доступны списком до расчёта размеров. При сужении контейнера список сменяется каруселью с кнопками и жестами. Если ширины снова хватает, профили возвращаются в список. При изменении ширины карточки и внутристрочные виджеты сохраняются, в том числе в кадрах того же источника и документах со строгой политикой `Trusted Types`.

Текст профиля проходит обработчик внутристрочной разметки. URL аватаров проверяются по политике для медиафайлов, а адреса профиля — по политике для ссылок, включая `mailto:` и `tel:`. Метод `destroy()` отключает наблюдение за размером контейнера и освобождает Carousel и обработчики навигации. Рендерер объявляет стили профиля и Carousel.

Если рендерер объявляет стили, показанный выше явный вызов `EditorRenderer.injectStyles()` подключает их, а возвращённый владелец освобождает.

Жизненный цикл, восстановление внутристрочных виджетов, стили и границы безопасности описаны в последовательном руководстве VitePress.
