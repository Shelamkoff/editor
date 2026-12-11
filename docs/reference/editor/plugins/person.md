---
title: "Person block plugin"
outline: deep
editLink: false
---

# Person block plugin

One or more profile cards with cropped avatars, biography, role, and social links.

## Install and register

```bash
npm install @shelamkoff/rector @shelamkoff/cropper
```

```js
import { createEditor } from '@shelamkoff/rector'
import { createPersonPlugin } from '@shelamkoff/rector/plugins/person'

const editor = createEditor({
  holder: document.querySelector('#editor'),
  plugins: [createPersonPlugin()],
})
```

The registered block type is `person`. Its factory is also exported by the complete `@shelamkoff/rector/plugins` preset and can be loaded through `@shelamkoff/rector/plugins/async`.

## Data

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

### Field reference

| Field | Required | Meaning and constraints |
| --- | --- | --- |
| `persons` | yes | Non-empty array of profile cards. The saved order is the display order. |
| `persons[].avatar` | yes | Empty string or canonical media URL. Cropping and uploading replace this value. |
| `persons[].name` | yes | Profile name string. An unnamed profile is retained when its avatar, role, biography, or a valid social link has content. |
| `persons[].role`, `persons[].bio` | yes | Role and biography strings; empty values are allowed. |
| `persons[].links` | yes | Array of social links; it may be empty. Every item needs a string `type` and a canonical link-policy `url`. |

All fields are present in normalized saved data even when their values are empty. Unknown application fields are not part of the contract and should be stored outside the block.

The active profile tab is view state, not document data: `save()` persists all profiles in their current order but does not persist which tab was open. Tab switching therefore remains available in read-only mode so a reader can inspect every profile; it does not create a history entry. Adding, removing, reordering, or editing profiles is disabled in read-only mode.

Tab labels include Mention and Color text even before a profile has been opened. They use canonical field text without mounting hidden widgets or starting mention searches. A custom inline definition can provide its pure `toText(data)` value; definitions without that capability keep their token text in an unopened tab. The active tab follows the completed visible name field, including its actual widget labels. Label updates do not create a separate history action.

Callback avatar URLs must pass the shared media URL policy. The editor plugin requires `@shelamkoff/cropper`. The multi-card renderer requires `@shelamkoff/carousel`.

## Configuration

Every built-in block plugin accepts two style ownership options: `injectStyles?: boolean` defaults to `true`; set it to `false` when the host bundles that plugin's CSS. `css?: string` adds one host-provided stylesheet URL after the plugin default, or acts as the replacement URL when default injection is disabled.

`uploadFile?: (file: File, context: { signal: AbortSignal }) => Promise<{ url: string }>` uploads the cropped avatar as `avatar.webp` and must stop work when the supplied signal is aborted. Without it, the cropped avatar is embedded in `persons[].avatar` as a data URL, which increases document size. `socialResolvers?: Array<{ test: RegExp | ((url: string) => boolean); type: string; icon?: string }>` extends social-link icon resolution.

When the editor is mounted in a different document from the cropper module, or Trusted Types enforcement blocks the cropper toolbar, the interactive crop step is skipped. The original image is used instead, preserving its filename and MIME type for `uploadFile`. No default Trusted Types policy is installed.

Selecting a new avatar for the same person cancels the pending avatar request. Uploads already underway for other cards can finish independently. The result applies only to its original card. Removing the card or the block discards any late result.

## Capabilities

Multiple profiles; tab reordering; avatar crop/upload; social links; read-only profile navigation; deterministic dialog cleanup.

## Undo, lifecycle, and styles

Each mounted block receives a scoped context. Use `context.updateData(producer)` for data changes, `context.commitDomMutation(operation)` for protected rich-text edits, and `context.beginTask()` for asynchronous results. Each completed action creates one history step. The block instance and its per-editor runtime release their resources through `destroy()`; Rector releases owned styles when their final owner is removed.

Do not remove the editor holder without first calling `editor.destroy()`.

## Document output

Use the matching renderer from `@shelamkoff/rector/renderer/renderers/person`. The VitePress guide documents configuration, commands and history, extension contracts, the current document format, styling, security, and lifecycle in a sequential form.
