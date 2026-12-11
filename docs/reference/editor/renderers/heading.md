---
title: "Heading renderer"
outline: deep
editLink: false
---

# Heading renderer

Renderer for the `heading` block. It converts persisted block data into renderer-owned DOM.

## Usage

```bash
npm install @shelamkoff/rector-renderer @shelamkoff/rector-renderer-heading
```

```js
import { EditorRenderer } from '@shelamkoff/rector-renderer'
import { createHeaderRenderer } from '@shelamkoff/rector-renderer-heading'

const renderer = new EditorRenderer({ classPrefix: 'article' })
renderer.registerRenderer(createHeaderRenderer('article', {}))
const rendererStyles = renderer.injectStyles()
renderer.renderTo(documentData, document.querySelector('#article'))

// When the mounted output is removed:
renderer.destroy()
rendererStyles.destroy()
```

## Typical data

```json
{ "text": "Section", "level": 2 }
```

The `text` field uses the shared inline parser and validated `level` controls the heading element. Block alignment is read from `block.tunes.textAlign`, not heading data. The renderer declares one stylesheet and creates no listeners or external instances.

When styles are declared, the explicit `EditorRenderer.injectStyles()` call shown above acquires them and its returned owner releases them.

The VitePress guide documents renderer ownership, inline widget reconstruction, styles, cleanup, and security boundaries.
