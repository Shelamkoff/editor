---
title: "Delimiter renderer"
outline: deep
editLink: false
---

# Delimiter renderer

Renderer for the `delimiter` block. It converts persisted block data into renderer-owned DOM.

## Usage

```bash
npm install @shelamkoff/rector-renderer @shelamkoff/rector-renderer-delimiter
```

```js
import { EditorRenderer } from '@shelamkoff/rector-renderer'
import { createDelimiterRenderer } from '@shelamkoff/rector-renderer-delimiter'

const renderer = new EditorRenderer({ classPrefix: 'article' })
renderer.registerRenderer(createDelimiterRenderer('article', {}))
const rendererStyles = renderer.injectStyles()
renderer.renderTo(documentData, document.querySelector('#article'))

// When the mounted output is removed:
renderer.destroy()
rendererStyles.destroy()
```

## Typical data

```json
{}
```

The renderer creates a fixed separator and does not consume text, URLs, HTML, or the inline parser. It declares one stylesheet and creates no listeners or external instances.

When styles are declared, the explicit `EditorRenderer.injectStyles()` call shown above acquires them and its returned owner releases them.

The VitePress guide documents renderer ownership, inline widget reconstruction, styles, cleanup, and security boundaries.
