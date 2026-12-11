---
title: "Spoiler renderer"
outline: deep
editLink: false
---

# Spoiler renderer

Renderer for the `spoiler` block. It converts persisted block data into renderer-owned DOM.

## Usage

```bash
npm install @shelamkoff/rector-renderer @shelamkoff/rector-renderer-spoiler
```

```js
import { EditorRenderer } from '@shelamkoff/rector-renderer'
import { createSpoilerRenderer } from '@shelamkoff/rector-renderer-spoiler'

const renderer = new EditorRenderer({ classPrefix: 'article' })
renderer.registerRenderer(createSpoilerRenderer('article', {}))
const rendererStyles = renderer.injectStyles()
renderer.renderTo(documentData, document.querySelector('#article'))

// When the mounted output is removed:
renderer.destroy()
rendererStyles.destroy()
```

## Typical data

```json
{ "label": "Reveal", "content": "Spoiler text" }
```

Label and content use the shared inline parser. The disclosure listener updates accessibility state and is released with the rendered root. The renderer declares one stylesheet.

When styles are declared, the explicit `EditorRenderer.injectStyles()` call shown above acquires them and its returned owner releases them.

The VitePress guide documents renderer ownership, inline widget reconstruction, styles, cleanup, and security boundaries.
