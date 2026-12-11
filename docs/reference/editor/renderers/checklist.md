---
title: "Checklist renderer"
outline: deep
editLink: false
---

# Checklist renderer

Renderer for the `checklist` block. It converts persisted block data into renderer-owned DOM.

The `@shelamkoff/rector/renderer` entry contains the synchronous built-in preset, so `@shelamkoff/carousel` and `@shelamkoff/expose` must be installed before importing it. Passing `blockTypes: []` prevents default renderer construction but does not change ESM module resolution.

## Usage

```js
import { EditorRenderer } from '@shelamkoff/rector/renderer'
import { createChecklistRenderer } from '@shelamkoff/rector/renderer/renderers/checklist'

const renderer = new EditorRenderer({ classPrefix: 'article', blockTypes: [] })
renderer.registerRenderer(createChecklistRenderer('article', {}))
const rendererStyles = renderer.injectStyles()
renderer.renderTo(documentData, document.querySelector('#article'))

// When the mounted output is removed:
renderer.destroy()
rendererStyles.destroy()
```

## Typical data

```json
{
  "items": [
    {
      "id": "item-1",
      "text": "Ship",
      "checked": false
    }
  ]
}
```

The shared inline parser renders item text. A disabled indicator with `role="checkbox"` exposes the saved state through `aria-checked`. Its accessible name comes from the rendered item text, with a localized fallback for blank items. The renderer declares one stylesheet and creates no listeners or external instances.

When styles are declared, the explicit `EditorRenderer.injectStyles()` call shown above acquires them and its returned owner releases them.

The VitePress guide documents renderer ownership, inline widget reconstruction, styles, cleanup, and security boundaries.
