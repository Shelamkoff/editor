# Embed block plugin

YouTube and Vimeo embed block with caption, cover image, and preview metadata.

## Install and register

```bash
npm install @shelamkoff/rector
```

```js
import { createEditor } from '@shelamkoff/rector'
import { createEmbedPlugin } from '@shelamkoff/rector/plugins/embed'

const editor = createEditor({
  holder: document.querySelector('#editor'),
  plugins: [createEmbedPlugin()],
})
```

The registered block type is `embed`. Its factory is also exported by the complete `@shelamkoff/rector/plugins` preset and can be loaded through `@shelamkoff/rector/plugins/async`.

## Data

```json
{ "service": "youtube", "videoId": "dQw4w9WgXcQ", "caption": "Caption", "cover": "", "title": "", "duration": "" }
```

### Field reference

| Field | Required | Meaning and constraints |
| --- | --- | --- |
| `service` | yes | `youtube` or `vimeo`. |
| `videoId` | yes | Eleven-character YouTube id or numeric Vimeo id, according to `service`. |
| `caption`, `title`, `duration` | no | Display strings; normalized saved data uses empty strings when absent. |
| `cover` | no | Empty string or canonical media-policy URL. It may come from upload or an application action. Resolved Vimeo previews remain presentation-only. |

Observe the supplied `AbortSignal` when uploading a cover or requesting video details.

## Configuration

Every built-in block plugin accepts two style ownership options: `injectStyles?: boolean` defaults to `true`; set it to `false` when the host bundles that plugin's CSS. `css?: string` adds one host-provided stylesheet URL after the plugin default, or acts as the replacement URL when default injection is disabled.

`uploadFile?: (file: File, context: { signal: AbortSignal }) => Promise<{ url: string }>` persists a cover. Without it, a selected cover uses a temporary object URL that stops working after editor disposal or page reload. `actions?: Array<{ icon?; label; handler(context: { signal: AbortSignal }): Promise<{ url: string } | null> }>` adds application cover sources.

## Video details

To replace a video, edit the existing URL and press Enter or pause for half a second. An incomplete address leaves the current video in place. The URL in the Cover menu changes only the image.

The editor and renderer use [Vimeo oEmbed](https://developer.vimeo.com/api/oembed/videos) to fill in a missing title, duration and preview image. YouTube oEmbed supplies a title. To show a duration before playback, an application can use [YouTube Data API](https://developers.google.com/youtube/v3/docs/videos#contentDetails.duration) on its server and return the duration in seconds.

Author values take precedence. Clear a field to use the source default again. Lookups only affect the display and the settings fields. They leave the saved JSON and undo history unchanged. When a lookup fails, the player remains available.

- `resolvePreview` overrides the Vimeo lookup. Set it to `false` to disable preview metadata requests for both providers.
- `resolveYouTubePreview` overrides YouTube lookup. Set it to `false` to disable only the YouTube lookup.
- Both callbacks receive `{ service, videoId, url, signal }` and return a promise of `{ title?, duration?, thumbnailUrl? }` or `null`. Use a string for the title and either seconds or a time such as `1:23` or `1:02:03` for duration. Vimeo uses `thumbnailUrl` when no cover is set.
- `previewTimeoutMs` defaults to 5000. Negative values become zero and non-finite values use the default. The deadline aborts the request with a `TimeoutError`. Respect the signal when changing videos or removing the block. The player ignores late responses.

Pass the same options to `createEmbedPlugin(options)` and `createEmbedRenderer(classPrefix, locale, options)` to use the same provider in both views. The example expects an endpoint supplied by your application.

```js
const options = {
  async resolveYouTubePreview({ videoId, signal }) {
    const response = await fetch('/api/videos/' + encodeURIComponent(videoId), { signal })
    if (!response.ok) return null
    const { title, seconds } = await response.json()
    return { title, duration: seconds }
  },
}
```

## Application cover sources

`uploadFile` and `actions` apply to the video cover only; the video itself is selected with a supported YouTube or Vimeo URL. Use an action to add a media library, cloud drive, or another application-owned image source.

```js
const embed = createEmbedPlugin({
  actions: [{
    label: 'Media library',
    async handler({ signal }) {
      const asset = await openMediaLibrary({
        accept: ['image/*'],
        multiple: false,
        signal,
      })
      return asset ? { url: asset.url } : null
    },
  }],
})
```

Return `null` when selection is cancelled. A valid result replaces the cover in one undo/redo step. Multiple independent cover sources may be added as separate `actions` entries. See [File sources and media libraries](https://shelamkoff.github.io/editor/guide/file-sources) for upload, cancellation, validation, and reusable adapter guidance.

Starting a new cover upload or source request cancels the previous one. Removing the block or destroying the editor discards any late cover response.

## Capabilities

YouTube/Vimeo URL paste; cover upload; cancellable preview resolution; settings and cleanup.

## Undo, lifecycle, and styles

Each mounted block receives a scoped context. Use `context.updateData(producer)` for data changes, `context.commitDomMutation(operation)` for protected rich-text edits, and `context.beginTask()` for asynchronous results. Each completed action creates one history step. The block instance and its per-editor runtime release their resources through `destroy()`; Rector releases owned styles when their final owner is removed.

Do not remove the editor holder without first calling `editor.destroy()`.

## Document output

Use the matching renderer from `@shelamkoff/rector/renderer/renderers/embed`. The VitePress guide documents configuration, commands and history, extension contracts, the current document format, styling, security, and lifecycle in a sequential form.
