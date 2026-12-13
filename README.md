# Rector Core

В этом репозитории разрабатываются четыре пакета Rector.

| Пакет | Назначение |
| --- | --- |
| `@shelamkoff/rector-core` | Редактирование, история, выделение, вставка, управление блоками и реестр расширений. |
| `@shelamkoff/rector-model` | Общий формат JSON, схемы блоков и контракты расширений. Его используют редактор и просмотрщик. |
| [`@shelamkoff/rector-renderer`](./packages/renderer) | Вывод документа с помощью подключённых рендереров блоков. |
| [`@shelamkoff/rector-inline-tools`](./packages/inline-tools) | Инструменты форматирования выделенного текста. |

Подключите плагин для каждого типа блока. Например, базовый абзац поставляется в самостоятельном пакете `@shelamkoff/rector-plugin-paragraph`.

```js
import { createEditor } from '@shelamkoff/rector-core'
import { createParagraphPlugin } from '@shelamkoff/rector-plugin-paragraph'

const editor = createEditor({
  holder: document.querySelector('#editor'),
  plugins: [createParagraphPlugin()],
})

const documentData = editor.save()
```

Стили движка доступны через `@shelamkoff/rector-core/styles.css`. У каждого плагина свой вход для стилей.

[Демо редактора](https://shelamkoff.github.io/editor/ru/demo) · [Команда установки](https://shelamkoff.github.io/editor/ru/#install)

Сборка, тесты и проверка npm-архивов описаны в [LOCAL-VERIFICATION.md](LOCAL-VERIFICATION.md).
