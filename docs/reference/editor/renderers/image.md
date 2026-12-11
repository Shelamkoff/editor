---
title: "Image renderer"
outline: deep
editLink: false
---

# Image renderer

Renderer for the `image` block. It converts persisted block data into renderer-owned DOM.

The `@shelamkoff/rector/renderer` entry contains the synchronous built-in preset, so `@shelamkoff/carousel` and `@shelamkoff/expose` must be installed before importing it. Passing `blockTypes: []` prevents default renderer construction but does not change ESM module resolution.

## Usage

```js
import { EditorRenderer } from '@shelamkoff/rector/renderer'
import { createImageRenderer } from '@shelamkoff/rector/renderer/renderers/image'

const renderer = new EditorRenderer({ classPrefix: 'article', blockTypes: [] })
renderer.registerRenderer(createImageRenderer('article', {}))
const rendererStyles = renderer.injectStyles()
renderer.renderTo(documentData, document.querySelector('#article'))

// When the mounted output is removed:
renderer.destroy()
rendererStyles.destroy()
```

## Typical data

```json
{
  "file": { "url": "https://cdn.example/image.jpg" },
  "caption": "Caption",
  "withBorder": false,
  "expanded": false,
  "withBackground": false,
  "styles": { "objectFit": "cover", "borderRadius": "8px" }
}
```

The [image plugin field reference](/reference/editor/plugins/image#field-reference) is the canonical persisted-data contract shared by the editor and renderer.

The image source uses the media URL policy and the caption uses the shared inline parser. The renderer declares one stylesheet and creates no listeners or external instances.

When styles are declared, the explicit `EditorRenderer.injectStyles()` call shown above acquires them and its returned owner releases them.

The VitePress guide documents renderer ownership, inline widget reconstruction, styles, cleanup, and security boundaries.
