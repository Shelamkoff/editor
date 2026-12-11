---
title: "Carousel renderer"
outline: deep
editLink: false
---

# Carousel renderer

Renderer for the `carousel` block. It converts persisted block data into renderer-owned DOM.
The Carousel renderer uses `@shelamkoff/carousel` 2 and its `carouselStylesUrl` export.

## Usage

```bash
npm install @shelamkoff/rector-renderer @shelamkoff/rector-renderer-carousel
```

```js
import { EditorRenderer } from '@shelamkoff/rector-renderer'
import { createCarouselRenderer } from '@shelamkoff/rector-renderer-carousel'

const renderer = new EditorRenderer({ classPrefix: 'article' })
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

The matching plugin documents responsive options, all built-in transitions,
and the per-slide requirements for the same saved data. [Carousel block fields](/reference/editor/plugins/carousel#field-reference)

## Presentation

Interactive rendering works in the page and in frames of the same origin.
The renderer uses the window of the target document for responsive widths,
input and motion preferences. The settings control how many slides are
visible, how far navigation moves, the layout, and the transition. Short
loops and surface transitions can show decorative snapshots of slide content.
Live media and embedded content stay in the original slides.

Without an active window, the renderer shows the slides in order in a static
layout. A document enforcing `Trusted Types` also uses that layout when stock
arrows, page indicators or thumbnails are enabled. Set `navigation`,
`pagination` and `thumbnails` to `false` to use interactive playback, keyboard
navigation, swiping and the compatible effects under that policy. Disabled
plugins remain disabled in both rendering modes.

## Application presets

Use `options.runtimePreset` in saved data to select a name registered by your
application. The following example applies the `feature-story` preset when
that name is saved in the block.

Install `@shelamkoff/carousel` for this example, which imports its `createFocusEffect` factory.

```bash
npm install @shelamkoff/carousel
```

```js
import { EditorRenderer } from '@shelamkoff/rector-renderer'
import { createCarouselRenderer } from '@shelamkoff/rector-renderer-carousel'
import { createFocusEffect } from '@shelamkoff/carousel'

const runtimePresets = {
  'feature-story': () => ({
    plugins: [createFocusEffect({ scale: 0.9, opacity: 0.7 })],
  }),
}
const renderer = new EditorRenderer({ classPrefix: 'article' })
renderer.registerRenderer(createCarouselRenderer('article', {}, { runtimePresets }))
renderer.renderTo(documentData, document.querySelector('#article'))
renderer.destroy()
```

Pass `{ runtimePresets }` as the third argument to `createCarouselRenderer()`
when registering the block directly. A factory receives `root`,
`ownerDocument`, detached `options` and `slides` snapshots, and a read-only
list of the default `plugins` for this mount. Return an options object
synchronously. Its fields override the saved presentation. In its `plugins`
list, a plugin with the same name replaces the existing plugin and other names
add plugins. Create fresh plugin instances for each carousel. An unregistered
preset name uses the saved settings.

Custom geometry, layouts, effects, transitions, counter formatters and arrow
markup belong in application code. A saved document stores the preset name
and JSON settings. The application supplies the registered functions and
assumes their lifecycle. See the upstream contract for runtime factories.
[Carousel 2 documentation](https://github.com/Shelamkoff/carousel/blob/master/README.md)

## Output ownership

Image and video sources use the media URL policy. HTML slides use the raw HTML
sanitizer and a scriptless content frame. Supply their CSS text through
`new EditorRenderer({ contentStyles: ['body { font: 20px sans-serif; }'] })`.
The output owns the Carousel, subscriptions and embedded HTML. It releases
them in `destroy()` and declares both the renderer stylesheet and the
Carousel stylesheet.

When styles are declared, the explicit `EditorRenderer.injectStyles()` call shown above acquires them and its returned owner releases them.
