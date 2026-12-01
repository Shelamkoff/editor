# Carousel renderer

Renderer for the `carousel` block. It converts persisted block data into renderer-owned DOM.
The Carousel renderer uses `@shelamkoff/carousel` 2 and its `carouselStylesUrl` export.

The `@shelamkoff/rector/renderer` entry contains the synchronous built-in preset, so `@shelamkoff/carousel` and `@shelamkoff/expose` must be installed before importing it. Passing `blockTypes: []` prevents default renderer construction but does not change ESM module resolution.

## Usage

```js
import { EditorRenderer } from '@shelamkoff/rector/renderer'
import { createCarouselRenderer } from '@shelamkoff/rector/renderer/renderers/carousel'

const renderer = new EditorRenderer({ classPrefix: 'article', blockTypes: [] })
renderer.registerRenderer(createCarouselRenderer('article', {}))
const rendererStyles = renderer.injectStyles()
renderer.renderTo(documentData, document.querySelector('#article'))

// When the mounted output is removed:
renderer.destroy()
rendererStyles.destroy()
```

## Typical data

```json
{
  "slides": [
    { "id": "cover", "type": "image", "src": "https://cdn.example/cover.jpg", "alt": "Cover", "caption": "Opening slide" },
    { "id": "clip", "type": "video", "src": "https://cdn.example/clip.mp4", "poster": "https://cdn.example/poster.jpg", "caption": "Video" },
    { "id": "note", "type": "html", "html": "<strong>Sanitized HTML</strong>" }
  ],
  "options": { "loop": true, "autoplay": false, "autoplayDelay": 5000, "navigation": true, "pagination": true, "thumbnails": false, "aspectRatio": "16 / 9" }
}
```

The complete persisted-data contract, including per-slide requirements and option defaults, is defined by the matching [Carousel plugin](../../../plugins/carousel/README.md#field-reference).

Interactive rendering works in the page and in same-origin frames. With Trusted Types enforcement, a carousel with `navigation`, `pagination` and `thumbnails` disabled still supports keyboard navigation, swiping and configured autoplay. If any of those three controls is enabled under enforcement, the renderer displays every slide in order in a static layout.

Image and video sources use the media URL policy; HTML slides use the raw-HTML sanitizer and a scriptless content frame. Supply their application-owned CSS text with `EditorRenderer({ contentStyles: ['body { font: 20px sans-serif; }'] })`; page stylesheets are not copied. The output owns both Carousel and HTML resources and releases them in `destroy()`. It declares its own and Carousel styles.

When styles are declared, the explicit `EditorRenderer.injectStyles()` call shown above acquires them and its returned owner releases them.

The VitePress guide documents renderer ownership, inline widget reconstruction, styles, cleanup, and security boundaries.
