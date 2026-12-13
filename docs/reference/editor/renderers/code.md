---
title: "Code renderer"
outline: deep
editLink: false
---

# Code renderer

Renderer for the `code` block. It converts persisted block data into renderer-owned DOM.

## Usage

```bash
npm install @shelamkoff/rector-renderer @shelamkoff/rector-renderer-code
```

```js
import { EditorRenderer } from '@shelamkoff/rector-renderer'
import { createCodeRenderer } from '@shelamkoff/rector-renderer-code'

const renderer = new EditorRenderer({ classPrefix: 'article' })
renderer.registerRenderer(createCodeRenderer('article', {}))
const rendererStyles = renderer.injectStyles()
renderer.renderTo(documentData, document.querySelector('#article'))

// When the mounted output is removed:
renderer.destroy()
rendererStyles.destroy()
```

## Typical data

```json
{ "code": "const value = 1", "language": "javascript", "fontSize": 16 }
```

The renderer uses the saved `fontSize` or defaults to 13 px. Code is rendered as text and optionally highlighted. The copy control owns a DOM-scoped listener released with the rendered root. The renderer declares one stylesheet.

When styles are declared, the explicit `EditorRenderer.injectStyles()` call shown above acquires them and its returned owner releases them.

The VitePress guide documents renderer ownership, inline widget reconstruction, styles, cleanup, and security boundaries.
