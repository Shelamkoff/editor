---
title: "Gallery renderer"
outline: deep
editLink: false
---

# Gallery renderer

Renderer for the `gallery` block. It converts persisted block data into renderer-owned DOM.
The Gallery renderer opens its viewer with `@shelamkoff/expose` 2.x and declares its `exposeStylesUrl` export. Its `masonry` layout uses `@shelamkoff/masonry` and is disposed together with renderer-owned output.

Installing Rector also installs the dependencies of its synchronous renderer preset, including `@shelamkoff/carousel`, `@shelamkoff/expose`, and `@shelamkoff/masonry`. With `blockTypes: []`, importing `@shelamkoff/rector/renderer` still resolves the preset's modules and skips constructing its default renderers.

## Usage

```js
import { EditorRenderer } from '@shelamkoff/rector/renderer'
import { createGalleryRenderer } from '@shelamkoff/rector/renderer/renderers/gallery'

const renderer = new EditorRenderer({ classPrefix: 'article', blockTypes: [] })
renderer.registerRenderer(createGalleryRenderer('article', {}))
const rendererStyles = renderer.injectStyles()
renderer.renderTo(documentData, document.querySelector('#article'))

// When the mounted output is removed:
renderer.destroy()
rendererStyles.destroy()
```

## Typical data

```json
{
  "images": [
    {
      "id": "image-1",
      "url": "https://cdn.example/a.jpg",
      "caption": "A"
    }
  ],
  "layout": "auto",
  "styles": {
    "gap": "8px",
    "borderRadius": "8px",
    "height": "420px"
  },
  "options": {
    "loop": true,
    "zoom": true,
    "navigation": true,
    "captions": true,
    "thumbnails": true,
    "fullscreen": true,
    "autoplayInterval": 3000
  }
}
```

The complete persisted-data contract, including layouts, defaults, and validation constraints, is defined by the matching [Gallery plugin](/reference/editor/plugins/gallery#field-reference).

Image sources use the media URL policy. The renderer owns its Expose viewers and image-readiness listeners; `destroy()` releases them. It declares gallery and Expose styles.

In a foreign document or under enforcing Trusted Types, the renderer uses an owned native dialog. It preserves navigation, looping, captions, thumbnails, zoom, fullscreen, autoplay, image transforms and downloads without a global default policy. Closing or destroying the output releases its timers and controls.

The explicit `EditorRenderer.injectStyles()` call shown above acquires the declared styles and its returned owner releases them. To bundle the styles in the host, import `@shelamkoff/rector/renderer/renderers/gallery/styles.css`, which includes the Gallery and Expose styles.

The VitePress guide documents renderer ownership, inline widget reconstruction, styles, cleanup, and security boundaries.
