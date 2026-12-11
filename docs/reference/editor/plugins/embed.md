---
title: "Embed block plugin"
outline: deep
editLink: false
---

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

Upload, action, and preview callbacks receive an `AbortSignal` and must stop work when it is aborted. The preview request is `{ service: "vimeo", videoId, url, signal }`. Only supported provider URLs and media URLs accepted by the shared policy are used.

## Configuration

Every built-in block plugin accepts two style ownership options: `injectStyles?: boolean` defaults to `true`; set it to `false` when the host bundles that plugin's CSS. `css?: string` adds one host-provided stylesheet URL after the plugin default, or acts as the replacement URL when default injection is disabled.

`uploadFile?: (file: File, context: { signal: AbortSignal }) => Promise<{ url: string }>` persists a cover. Without it, a selected cover uses a temporary object URL that stops working after editor disposal or page reload. `actions?: Array<{ icon?; label; handler(context: { signal: AbortSignal }): Promise<{ url: string } | null> }>` adds application cover sources. `resolvePreview?: false | (request) => Promise<{ thumbnailUrl: string; title?: string } | null>` overrides Vimeo preview resolution; `false` disables it. When `resolvePreview` is omitted, the plugin requests Vimeo oEmbed directly from the browser; YouTube does not use this callback. `previewTimeoutMs?: number` defaults to `5000`; finite values are clamped to a minimum of zero and non-finite values use the default. The deadline applies to both custom and built-in resolution and aborts the request with a `TimeoutError`. Late results are ignored; preview resolution does not change saved author data or history.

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
