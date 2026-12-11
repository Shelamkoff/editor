---
title: "Paragraph renderer"
outline: deep
editLink: false
---

# Paragraph renderer

Renderer for the `paragraph` block. It converts persisted block data into renderer-owned DOM.

## Usage

```bash
npm install @shelamkoff/rector-renderer
```

```js
import { EditorRenderer } from '@shelamkoff/rector-renderer'

const renderer = new EditorRenderer({ classPrefix: 'article' })
const rendererStyles = renderer.injectStyles()
renderer.renderTo(documentData, document.querySelector('#article'))

// When the mounted output is removed:
renderer.destroy()
rendererStyles.destroy()
```

`EditorRenderer` registers the paragraph renderer by default. To create it directly, add `@shelamkoff/rector-renderer-paragraph` as a dependency and import `createParagraphRenderer` from it.

## Typical data

```json
{ "text": "Hello <strong>world</strong>" }
```

The `text` field uses the shared inline parser, including supported inline widgets. The renderer declares one stylesheet and creates no listeners or external instances.

When styles are declared, the explicit `EditorRenderer.injectStyles()` call shown above acquires them and its returned owner releases them.

The VitePress guide documents renderer ownership, inline widget reconstruction, styles, cleanup, and security boundaries.
