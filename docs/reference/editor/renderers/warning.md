---
title: "Warning renderer"
outline: deep
editLink: false
---

# Warning renderer

Renderer for the `warning` block. It converts persisted block data into renderer-owned DOM.

## Usage

```bash
npm install @shelamkoff/rector-renderer @shelamkoff/rector-renderer-warning
```

```js
import { EditorRenderer } from '@shelamkoff/rector-renderer'
import { createWarningRenderer } from '@shelamkoff/rector-renderer-warning'

const renderer = new EditorRenderer({ classPrefix: 'article' })
renderer.registerRenderer(createWarningRenderer('article', {}))
const rendererStyles = renderer.injectStyles()
renderer.renderTo(documentData, document.querySelector('#article'))

// When the mounted output is removed:
renderer.destroy()
rendererStyles.destroy()
```

## Typical data

```json
{ "title": "Note", "message": "Important details" }
```

The title and message use the shared inline parser. The renderer declares one stylesheet and creates no listeners or external instances.

When styles are declared, the explicit `EditorRenderer.injectStyles()` call shown above acquires them and its returned owner releases them.

The VitePress guide documents renderer ownership, inline widget reconstruction, styles, cleanup, and security boundaries.
