---
title: "Рендереры блоков"
outline: deep
editLink: false
---

# Рендереры блоков

`@shelamkoff/rector-renderer` регистрирует рендерер абзацев по умолчанию. Фабрики остальных блоков импортируйте из отдельных пакетов и регистрируйте через `renderer.registerRenderer()`. Для изображений используйте `@shelamkoff/rector-renderer-image`.

При сборке CSS подключите `@shelamkoff/rector-renderer/styles.css` и стили рендереров зарегистрированных блоков, например `@shelamkoff/rector-renderer-image/styles.css`. Для абзацев используйте `@shelamkoff/rector-renderer-paragraph/styles.css`. Передайте `injectStyles: false` в `new EditorRenderer()`.

Фабричная функция создаёт DOM, объявляет фактически необходимые URL стилей (массив может быть пустым), при необходимости преобразует поля с виджетами и предоставляет освобождение ресурсов владельцу `EditorRenderer`. Контракт расширения описан в последовательном руководстве VitePress.
