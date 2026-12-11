---
title: "Person renderer"
outline: deep
editLink: false
---

# Person renderer

Renderer for the `person` block. It converts persisted block data into renderer-owned DOM.
The Person renderer uses `@shelamkoff/carousel` 2 and its `carouselStylesUrl` export.

The `@shelamkoff/rector/renderer` entry contains the synchronous built-in preset, so `@shelamkoff/carousel` and `@shelamkoff/expose` must be installed before importing it. Passing `blockTypes: []` prevents default renderer construction but does not change ESM module resolution.

## Usage

```js
import { EditorRenderer } from '@shelamkoff/rector/renderer'
import { createPersonRenderer } from '@shelamkoff/rector/renderer/renderers/person'

const renderer = new EditorRenderer({ classPrefix: 'article', blockTypes: [] })
renderer.registerRenderer(createPersonRenderer('article', {}))
const rendererStyles = renderer.injectStyles()
renderer.renderTo(documentData, document.querySelector('#article'))

// When the mounted output is removed:
renderer.destroy()
rendererStyles.destroy()
```

## Typical data

```json
{
  "persons": [
    {
      "id": "person-1",
      "avatar": "https://cdn.example/ada.jpg",
      "name": "Ada",
      "role": "Author",
      "bio": "",
      "links": [
        {
          "id": "link-1",
          "type": "website",
          "url": "https://example.com"
        }
      ]
    }
  ]
}
```

The complete persisted-data contract is defined by the matching [Person plugin](/reference/editor/plugins/person#field-reference).

Profiles are available as a list before layout. When the container narrows, profiles switch to a swipeable carousel with navigation buttons. They return to the list when they fit again. Resizing preserves the rendered cards and inline widgets, including in same-origin frames and documents that enforce Trusted Types.

Profile text uses the inline parser. Avatars follow the media URL policy. Profile links follow the link URL policy, including `mailto:` and `tel:`. The `destroy()` method releases the resize observer, Carousel and navigation listeners. The renderer declares profile and Carousel styles.

When styles are declared, the explicit `EditorRenderer.injectStyles()` call shown above acquires them and its returned owner releases them.

The VitePress guide documents renderer ownership, inline widget reconstruction, styles, cleanup, and security boundaries.
