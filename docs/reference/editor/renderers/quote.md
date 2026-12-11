---
title: "Quote renderer"
outline: deep
editLink: false
---

# Quote renderer

Renderer for the `quote` block. It converts persisted block data into renderer-owned DOM.

## Usage

```bash
npm install @shelamkoff/rector-renderer @shelamkoff/rector-renderer-quote
```

```js
import { EditorRenderer } from '@shelamkoff/rector-renderer'
import { createQuoteRenderer } from '@shelamkoff/rector-renderer-quote'

const renderer = new EditorRenderer({ classPrefix: 'article' })
renderer.registerRenderer(createQuoteRenderer('article', {}))
const rendererStyles = renderer.injectStyles()
renderer.renderTo(documentData, document.querySelector('#article'))

// When the mounted output is removed:
renderer.destroy()
rendererStyles.destroy()
```

## Typical data

```json
{ "text": "Quote", "caption": "Author" }
```

The `text` and `caption` fields use the shared inline parser. The renderer declares one stylesheet and creates no listeners or external instances.

When styles are declared, the explicit `EditorRenderer.injectStyles()` call shown above acquires them and its returned owner releases them.

The VitePress guide documents renderer ownership, inline widget reconstruction, styles, cleanup, and security boundaries.
