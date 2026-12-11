---
title: "List renderer"
outline: deep
editLink: false
---

# List renderer

Renderer for the `list` block. It converts persisted block data into renderer-owned DOM.

The `@shelamkoff/rector/renderer` entry contains the synchronous built-in preset, so `@shelamkoff/carousel` and `@shelamkoff/expose` must be installed before importing it. Passing `blockTypes: []` prevents default renderer construction but does not change ESM module resolution.

## Usage

```js
import { EditorRenderer } from '@shelamkoff/rector/renderer'
import { createListRenderer } from '@shelamkoff/rector/renderer/renderers/list'

const renderer = new EditorRenderer({ classPrefix: 'article', blockTypes: [] })
renderer.registerRenderer(createListRenderer('article', {}))
const rendererStyles = renderer.injectStyles()
renderer.renderTo(documentData, document.querySelector('#article'))

// When the mounted output is removed:
renderer.destroy()
rendererStyles.destroy()
```

## Typical data

```json
{
  "style": "unordered",
  "items": [
    {
      "id": "item-1",
      "text": "One"
    },
    {
      "id": "item-2",
      "text": "Two"
    }
  ]
}
```

Every item uses the shared inline parser. The renderer creates only ordered or unordered list markup, declares one stylesheet, and creates no listeners or external instances.

When styles are declared, the explicit `EditorRenderer.injectStyles()` call shown above acquires them and its returned owner releases them.

The VitePress guide documents renderer ownership, inline widget reconstruction, styles, cleanup, and security boundaries.
