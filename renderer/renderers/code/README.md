# Code renderer

Renderer for the `code` block. It converts persisted block data into renderer-owned DOM.

The `@shelamkoff/rector/renderer` entry contains the synchronous built-in preset, so `@shelamkoff/carousel` and `@shelamkoff/expose` must be installed before importing it. Passing `blockTypes: []` prevents default renderer construction but does not change ESM module resolution.

## Usage

```js
import { EditorRenderer } from '@shelamkoff/rector/renderer'
import { createCodeRenderer } from '@shelamkoff/rector/renderer/renderers/code'

const renderer = new EditorRenderer({ classPrefix: 'article', blockTypes: [] })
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
