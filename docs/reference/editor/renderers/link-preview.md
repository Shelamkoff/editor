---
title: "LinkPreview renderer"
outline: deep
editLink: false
---

# LinkPreview renderer

Renderer for the `linkPreview` block. It converts persisted block data into renderer-owned DOM.

The `@shelamkoff/rector/renderer` entry contains the synchronous built-in preset, so `@shelamkoff/carousel` and `@shelamkoff/expose` must be installed before importing it. Passing `blockTypes: []` prevents default renderer construction but does not change ESM module resolution.

## Usage

```js
import { EditorRenderer } from '@shelamkoff/rector/renderer'
import { createLinkPreviewRenderer } from '@shelamkoff/rector/renderer/renderers/link-preview'

const renderer = new EditorRenderer({ classPrefix: 'article', blockTypes: [] })
renderer.registerRenderer(createLinkPreviewRenderer('article', {}))
const rendererStyles = renderer.injectStyles()
renderer.renderTo(documentData, document.querySelector('#article'))

// When the mounted output is removed:
renderer.destroy()
rendererStyles.destroy()
```

## Typical data

```json
{
  "url": "https://example.com",
  "title": "Example",
  "description": "",
  "image": "",
  "favicon": "",
  "domain": "example.com",
  "template": "notion"
}
```

The [link-preview plugin field reference](/reference/editor/plugins/link-preview#field-reference) is the canonical persisted-data contract shared by the editor and renderer.

The destination uses the external-link URL policy and image sources use the media URL policy; text fields are assigned as text. The renderer declares one stylesheet and creates no listeners or external instances.

When styles are declared, the explicit `EditorRenderer.injectStyles()` call shown above acquires them and its returned owner releases them.

The VitePress guide documents renderer ownership, inline widget reconstruction, styles, cleanup, and security boundaries.
