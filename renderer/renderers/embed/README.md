# Embed renderer

Renderer for the `embed` block. It converts persisted block data into renderer-owned DOM.

The `@shelamkoff/rector/renderer` entry contains the synchronous built-in preset, so `@shelamkoff/carousel` and `@shelamkoff/expose` must be installed before importing it. Passing `blockTypes: []` prevents default renderer construction but does not change ESM module resolution.

## Usage

```js
import { EditorRenderer } from '@shelamkoff/rector/renderer'
import { createEmbedRenderer } from '@shelamkoff/rector/renderer/renderers/embed'

const renderer = new EditorRenderer({ classPrefix: 'article', blockTypes: [] })
renderer.registerRenderer(createEmbedRenderer('article', {}))
const rendererStyles = renderer.injectStyles()
renderer.renderTo(documentData, document.querySelector('#article'))

// When the mounted output is removed:
renderer.destroy()
rendererStyles.destroy()
```

## Typical data

```json
{ "service": "youtube", "videoId": "dQw4w9WgXcQ", "caption": "Caption", "cover": "", "title": "", "duration": "" }
```

The [embed plugin field reference](../../../plugins/embed/README.md#field-reference) is the canonical persisted-data contract shared by the editor and renderer.

The player can fill missing video details from the source. Vimeo supplies title and duration. YouTube supplies a title. The optional third argument to `createEmbedRenderer(classPrefix, locale, options)` accepts the plugin settings `resolvePreview`, `resolveYouTubePreview` and `previewTimeoutMs`. Pass `{ resolvePreview: false }` to disable metadata requests.

The shared player builds output only for supported providers and the caption uses the inline parser. The play listener is released with the rendered root. The renderer declares one stylesheet.

When styles are declared, the explicit `EditorRenderer.injectStyles()` call shown above acquires them and its returned owner releases them.

The VitePress guide documents renderer ownership, inline widget reconstruction, styles, cleanup, and security boundaries.
