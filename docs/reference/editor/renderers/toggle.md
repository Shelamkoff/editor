---
title: "Toggle renderer"
outline: deep
editLink: false
---

# Toggle renderer

Renderer for the `toggle` block. It converts persisted block data into renderer-owned DOM.

## Usage

```bash
npm install @shelamkoff/rector-renderer @shelamkoff/rector-renderer-toggle
```

```js
import { EditorRenderer } from '@shelamkoff/rector-renderer'
import { createToggleRenderer } from '@shelamkoff/rector-renderer-toggle'

const renderer = new EditorRenderer({ classPrefix: 'article' })
renderer.registerRenderer(createToggleRenderer('article', {}))
const rendererStyles = renderer.injectStyles()
renderer.renderTo(documentData, document.querySelector('#article'))

// When the mounted output is removed:
renderer.destroy()
rendererStyles.destroy()
```

## Typical data

```json
{ "title": "Details", "content": "Hidden text", "open": false }
```

Title and content use the shared inline parser and disclosure state uses native `details` semantics. The renderer declares one stylesheet and creates no custom listeners or external instances.

When styles are declared, the explicit `EditorRenderer.injectStyles()` call shown above acquires them and its returned owner releases them.

The VitePress guide documents renderer ownership, inline widget reconstruction, styles, cleanup, and security boundaries.
