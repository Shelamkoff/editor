# Carousel block plugin

Mixed image, video, and sanitized HTML slides with navigation, pagination, thumbnails, autoplay, and ordering controls.

## Install and register

```bash
npm install @shelamkoff/rector
```

```js
import { createEditor } from '@shelamkoff/rector'
import { createCarouselPlugin } from '@shelamkoff/rector/plugins/carousel'

const editor = createEditor({
  holder: document.querySelector('#editor'),
  plugins: [createCarouselPlugin()],
})
```

The registered block type is `carousel`. Its factory is also exported by the complete `@shelamkoff/rector/plugins` preset and can be loaded through `@shelamkoff/rector/plugins/async`.

## Data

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

### Field reference

| Field | Required | Meaning and constraints |
| --- | --- | --- |
| `slides` | yes | Array, empty by default. Every slide needs a non-empty unique `id` and a `type` of `image`, `video`, or `html`. |
| `slides[].src` | image/video | Canonical media URL. Image and video slides cannot omit it. |
| `slides[].html` | HTML | HTML source string; an empty string is valid. Display uses the HTML sanitizer; source actions also validate their input. |
| `slides[].poster` | no | Optional media-policy poster URL for a video. |
| `slides[].alt`, `slides[].caption` | no | Optional strings. `alt` applies to media alternatives; `caption` is visible slide text. |
| `options.loop`, `options.autoplay`, `options.navigation`, `options.pagination`, `options.thumbnails` | yes | Boolean behavior controls. Defaults are respectively `false`, `false`, `true`, `true`, and `false`. |
| `options.autoplayDelay` | yes | Positive finite delay in milliseconds; normalization defaults it to `3000`. |
| `options.aspectRatio` | no | `auto` or a positive numeric ratio written as `width / height`, for example `16 / 9`. |

Every slide requires a stable `id` and a `type` of `image`, `video`, or `html`. Media sources pass the shared URL policy; HTML is sanitized. Without `uploadFile`, images become data URLs and videos use temporary object URLs, so persistent video documents require an uploader. The document renderer requires `@shelamkoff/carousel`.

## Configuration

Every built-in block plugin accepts two style ownership options: `injectStyles?: boolean` defaults to `true`; set it to `false` when the host bundles that plugin's CSS. `css?: string` adds one host-provided stylesheet URL after the plugin default, or acts as the replacement URL when default injection is disabled.

HTML slides in editor and output use scriptless content documents. Supply their theme and classes through the editor and renderer's application-owned `contentStyles` CSS-text array. Page stylesheets are not copied. Explicit content styles remain available with `injectStyles:false`, and viewport lengths refer to the containing page window.

`uploadFile?: (file: File, context: { signal: AbortSignal }) => Promise<{ url: string; poster?: string }>` persists image or video files. `actions?: Array<{ icon?; label; handler({ signal }): Promise<CarouselSlide[] | null> }>` adds application-provided slide sources. Both callbacks must respect the supplied abort signal.

## Application file sources

Use `uploadFile` for image or video `File` objects and `actions` for existing slides selected from a media library, cloud drive, or another application-owned catalog. One action may return mixed image, video, and HTML slides.

```js
const carousel = createCarouselPlugin({
  actions: [{
    label: 'Media library',
    async handler({ signal }) {
      const assets = await openMediaLibrary({
        accept: ['image/*', 'video/*', 'text/html'],
        multiple: true,
        signal,
      })
      return assets?.map(asset => asset.type === 'html'
        ? {
            id: asset.id,
            type: 'html',
            html: asset.html,
            caption: asset.caption,
          }
        : {
            id: asset.id,
            type: asset.type,
            src: asset.url,
            alt: asset.alt,
            poster: asset.poster,
            caption: asset.caption,
          }) ?? null
    },
  }],
})
```

Media slides use `type: 'image' | 'video'` and `src`. HTML slides use `type: 'html'` and `html`. Supply stable `id` values that are unique among the returned and existing slides. The plugin preserves these identifiers and rejects the selection if a duplicate remains after validation. For JavaScript inputs with a missing identifier, it generates one. Unusable entries are ignored. Return `null` when selection is cancelled. The complete selection becomes one undo/redo step. See [File sources and media libraries](https://shelamkoff.github.io/editor/guide/file-sources) for upload, cancellation, validation, and reusable adapter guidance.

**Remove all slides** clears the carousel and cancels source requests already in progress. A new request in the current block can still add slides. Removing the block also discards pending results.

## Capabilities

Image/video upload; URL and sanitized-HTML slides; add/remove/reorder; loop, autoplay, navigation, pagination, thumbnail, delay, and aspect-ratio controls; cancellable application actions and uploads.

## Undo, lifecycle, and styles

Each mounted block receives a scoped context. Use `context.updateData(producer)` for data changes, `context.commitDomMutation(operation)` for protected rich-text edits, and `context.beginTask()` for asynchronous results. Each completed action creates one history step. The block instance and its per-editor runtime release their resources through `destroy()`; Rector releases owned styles when their final owner is removed.

Do not remove the editor holder without first calling `editor.destroy()`.

## Document output

Use the matching renderer from `@shelamkoff/rector/renderer/renderers/carousel`. The VitePress guide documents configuration, commands and history, extension contracts, the current document format, styling, security, and lifecycle in a sequential form.
