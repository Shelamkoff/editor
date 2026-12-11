---
title: "Gallery block plugin"
outline: deep
editLink: false
---

# Gallery block plugin

Multi-image gallery with layouts, captions, appearance settings, reordering, and viewer options.

## Install and register

```bash
npm install @shelamkoff/rector
```

```js
import { createEditor } from '@shelamkoff/rector'
import { createGalleryPlugin } from '@shelamkoff/rector/plugins/gallery'

const editor = createEditor({
  holder: document.querySelector('#editor'),
  plugins: [createGalleryPlugin()],
})
```

The registered block type is `gallery`. Its factory is also exported by the complete `@shelamkoff/rector/plugins` preset and can be loaded through `@shelamkoff/rector/plugins/async`.

## Data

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

### Field reference

| Field | Required | Meaning and constraints |
| --- | --- | --- |
| `images` | yes | Image array. `[]` represents an empty gallery. Every item requires a stable `id` unique within the block and a `url` allowed by the media policy. `caption` is an optional string. |
| `layout` | yes | One of `auto`, `1`, `2`, `3a`, `3b`, `3c`, `4a`, `4b`, `4c`, `5a`, `5b`, `5c`, `6a`, `6b`, `6c`, `triptych`, `masonry`, `poly-5`, `poly-3arch`, `poly-5flat`, or `poly-3steps`. |
| `styles` | no | String-valued map. The built-in settings UI uses `gap`, `borderRadius`, and `height`. |
| `options.loop` | no | Wraps viewer navigation from the last image to the first. The new-block default is `true`. |
| `options.zoom`, `navigation`, `captions`, `fullscreen` | no | Boolean viewer controls; new-block defaults are `true`. |
| `options.thumbnails` | no | Shows viewer thumbnails; the new-block default is `false`. |
| `options.autoplayInterval` | no | Positive finite interval in milliseconds. Omit it to disable autoplay. `0` is not valid persisted data. |

Without `uploadFile`, local files become data URLs. Callback results are accepted only when `url` passes the shared media URL policy. The `masonry` layout is measured and positioned by `@shelamkoff/masonry`. Fullscreen viewing takes place in the [Gallery renderer](/reference/editor/renderers/gallery).

## Configuration

Every built-in block plugin accepts two style ownership options: `injectStyles?: boolean` defaults to `true`; set it to `false` when the host bundles that plugin's CSS. `css?: string` adds one host-provided stylesheet URL after the plugin default, or acts as the replacement URL when default injection is disabled.

`uploadFile?: (file: File, context: { signal: AbortSignal }) => Promise<{ url: string; alt?: string }>` uploads each file. `actions?: Array<{ icon?; label; handler(context: { signal: AbortSignal }): Promise<Array<{ url: string; alt?: string }> | null> }>` adds application media sources. Both callbacks must stop work when the supplied signal is aborted.

## Application file sources

Use `uploadFile` for browser `File` objects and `actions` for existing assets selected from a media library, cloud drive, or another application-owned catalog. An action may return several images; the complete selection becomes one undo/redo step.

```js
const gallery = createGalleryPlugin({
  actions: [{
    label: 'Media library',
    async handler({ signal }) {
      const assets = await openMediaLibrary({
        accept: ['image/*'],
        multiple: true,
        signal,
      })
      return assets?.map(asset => ({
        url: asset.url,
        alt: asset.alt,
      })) ?? null
    },
  }],
})
```

Return `null` when selection is cancelled. The optional `alt` value initializes the image caption. Multiple independent sources may be added as separate `actions` entries. See [File sources and media libraries](https://shelamkoff.github.io/editor/guide/file-sources) for upload, cancellation, validation, and reusable adapter guidance.

**Delete all** clears the gallery and cancels source requests already in progress. A new request in the current block can still add images. Removing the block also discards pending results.

## Capabilities

Multi-file upload; image-file paste with an async transaction; layout/style controls; drag reordering; custom media actions.

Open **Settings** on the Gallery block to choose a layout, adjust its appearance, and configure the viewer. Settings are available before and after adding images. Use the block menu to move or delete the Gallery.

## Undo, lifecycle, and styles

Each mounted block receives a scoped context. Use `context.updateData(producer)` for data changes, `context.commitDomMutation(operation)` for protected rich-text edits, and `context.beginTask()` for asynchronous results. Each completed action creates one history step. The block instance and its per-editor runtime release their resources through `destroy()`; Rector releases owned styles when their final owner is removed.

Do not remove the editor holder without first calling `editor.destroy()`.

## Document output

Use the matching renderer from `@shelamkoff/rector/renderer/renderers/gallery`. The VitePress guide documents configuration, commands and history, extension contracts, the current document format, styling, security, and lifecycle in a sequential form.
