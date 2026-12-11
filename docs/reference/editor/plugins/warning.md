---
title: "Warning block plugin"
outline: deep
editLink: false
---

# Warning block plugin

Callout block with editable title and message fields.

## Install and register

```bash
npm install @shelamkoff/rector
```

```js
import { createEditor } from '@shelamkoff/rector'
import { createWarningPlugin } from '@shelamkoff/rector/plugins/warning'

const editor = createEditor({
  holder: document.querySelector('#editor'),
  plugins: [createWarningPlugin()],
})
```

The registered block type is `warning`. Its factory is also exported by the complete `@shelamkoff/rector/plugins` preset and can be loaded through `@shelamkoff/rector/plugins/async`.

## Data

```json
{ "title": "Note", "message": "Important details" }
```

### Field reference

| Field | Required | Meaning and constraints |
| --- | --- | --- |
| `title` | yes | String containing sanitized inline HTML; it may be empty. |
| `message` | yes | String containing sanitized inline HTML; it may be empty. |

Both fields support inline widgets. A warning draft can be saved and reloaded with both fields empty.

## Configuration

Every built-in block plugin accepts two style ownership options: `injectStyles?: boolean` defaults to `true`; set it to `false` when the host bundles that plugin's CSS. `css?: string` adds one host-provided stylesheet URL after the plugin default, or acts as the replacement URL when default injection is disabled.

## Capabilities

Inline formatting; editable title/message; merge; validation; export for conversion.

Cut removes the source Warning when both its title and message are visually empty; markup-only residuals such as `<br>` do not count as authored text. A nonempty field prevents removal.

## Undo, lifecycle, and styles

Native input in registered editable fields and data changes through `context.updateData()` or `context.commitDomMutation()` enter the editor's canonical transaction pipeline. One completed document edit is one undo/redo step; view-only controls do not create history. The editor reference-counts the plugin's declared stylesheet URLs. Removing a block calls its cleanup hook; removing the editor calls `destroy()` for every remaining block and then releases shared plugin resources.

Do not remove the editor holder without first calling `editor.destroy()`.

## Document output

Use the matching renderer from `@shelamkoff/rector/renderer/renderers/warning`. The VitePress guide documents configuration, commands and history, extension contracts, the current document format, styling, security, and lifecycle in a sequential form.
