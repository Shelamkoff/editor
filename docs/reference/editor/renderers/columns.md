---
title: "Columns renderer"
outline: deep
editLink: false
---

# Columns renderer

Renderer for the `columns` block. It converts persisted block data into renderer-owned DOM.

## Usage

```bash
npm install @shelamkoff/rector-renderer @shelamkoff/rector-renderer-columns
```

```js
import { EditorRenderer } from '@shelamkoff/rector-renderer'
import { createColumnsRenderer } from '@shelamkoff/rector-renderer-columns'

const renderer = new EditorRenderer({ classPrefix: 'article' })
renderer.registerRenderer(createColumnsRenderer('article', {}))
const rendererStyles = renderer.injectStyles()
renderer.renderTo(documentData, document.querySelector('#article'))

// When the mounted output is removed:
renderer.destroy()
rendererStyles.destroy()
```

## Typical data

```json
{
  "columns": [
    {
      "id": "column-1",
      "content": "Left"
    },
    {
      "id": "column-2",
      "content": "Right"
    }
  ],
  "layout": "1-1"
}
```

Every column uses the shared inline parser and the validated layout controls the number and proportions of columns. The renderer declares one stylesheet and creates no listeners or external instances.

When styles are declared, the explicit `EditorRenderer.injectStyles()` call shown above acquires them and its returned owner releases them.

The VitePress guide documents renderer ownership, inline widget reconstruction, styles, cleanup, and security boundaries.
