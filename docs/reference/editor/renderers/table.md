---
title: "Table renderer"
outline: deep
editLink: false
---

# Table renderer

Renderer for the `table` block. It converts persisted block data into renderer-owned DOM.

The `@shelamkoff/rector/renderer` entry contains the synchronous built-in preset, so `@shelamkoff/carousel` and `@shelamkoff/expose` must be installed before importing it. Passing `blockTypes: []` prevents default renderer construction but does not change ESM module resolution.

## Usage

```js
import { EditorRenderer } from '@shelamkoff/rector/renderer'
import { createTableRenderer } from '@shelamkoff/rector/renderer/renderers/table'

const renderer = new EditorRenderer({ classPrefix: 'article', blockTypes: [] })
renderer.registerRenderer(createTableRenderer('article', {}))
const rendererStyles = renderer.injectStyles()
renderer.renderTo(documentData, document.querySelector('#article'))

// When the mounted output is removed:
renderer.destroy()
rendererStyles.destroy()
```

## Typical data

```json
{
  "withHeadings": true,
  "rows": [
    {
      "id": "row-1",
      "cells": [
        {
          "id": "cell-1",
          "text": "Name"
        },
        {
          "id": "cell-2",
          "text": "Value"
        }
      ]
    },
    {
      "id": "row-2",
      "cells": [
        {
          "id": "cell-1",
          "text": "A"
        },
        {
          "id": "cell-2",
          "text": "1"
        }
      ]
    }
  ]
}
```

Every cell uses the shared inline parser and the validated rectangular shape controls the rows and columns. The renderer declares one stylesheet and creates no listeners or external instances.

When styles are declared, the explicit `EditorRenderer.injectStyles()` call shown above acquires them and its returned owner releases them.

The VitePress guide documents renderer ownership, inline widget reconstruction, styles, cleanup, and security boundaries.
