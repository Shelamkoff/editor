---
title: "Embed renderer"
outline: deep
editLink: false
---

# Embed renderer

Renderer for the `embed` block. It converts persisted block data into renderer-owned DOM.

## Usage

```bash
npm install @shelamkoff/rector-renderer @shelamkoff/rector-renderer-embed
```

```js
import { EditorRenderer } from '@shelamkoff/rector-renderer'
import { createEmbedRenderer } from '@shelamkoff/rector-renderer-embed'

const renderer = new EditorRenderer({ classPrefix: 'article' })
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

The [embed plugin field reference](/reference/editor/plugins/embed#field-reference) is the canonical persisted-data contract shared by the editor and renderer.

The player can fill missing video details from the source. Vimeo supplies title and duration. YouTube supplies a title. The optional third argument to `createEmbedRenderer(classPrefix, locale, options)` accepts the plugin settings `resolvePreview`, `resolveYouTubePreview` and `previewTimeoutMs`. Pass `{ resolvePreview: false }` to disable metadata requests.

The shared player builds output only for supported providers and the caption uses the inline parser. The play listener is released with the rendered root. The renderer declares one stylesheet.

When styles are declared, the explicit `EditorRenderer.injectStyles()` call shown above acquires them and its returned owner releases them.

The VitePress guide documents renderer ownership, inline widget reconstruction, styles, cleanup, and security boundaries.
