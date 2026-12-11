---
title: "Spoiler block plugin"
outline: deep
editLink: false
---

# Spoiler block plugin

User-revealed hidden content with an editable label.

## Install and register

```bash
npm install @shelamkoff/rector
```

```js
import { createEditor } from '@shelamkoff/rector'
import { createSpoilerPlugin } from '@shelamkoff/rector/plugins/spoiler'

const editor = createEditor({
  holder: document.querySelector('#editor'),
  plugins: [createSpoilerPlugin()],
})
```

The registered block type is `spoiler`. Its factory is also exported by the complete `@shelamkoff/rector/plugins` preset and can be loaded through `@shelamkoff/rector/plugins/async`.

## Data

```json
{ "label": "Reveal", "content": "Spoiler text" }
```

### Field reference

| Field | Required | Meaning and constraints |
| --- | --- | --- |
| `label` | yes | String containing sanitized inline HTML; it may be empty. |
| `content` | yes | String containing sanitized inline HTML. It may be empty. |

The expanded state is transient and is not stored in block data. The renderer supplies keyboard and `aria-expanded` disclosure semantics.

## Configuration

Every built-in block plugin accepts two style ownership options: `injectStyles?: boolean` defaults to `true`; set it to `false` when the host bundles that plugin's CSS. `css?: string` adds one host-provided stylesheet URL after the plugin default, or acts as the replacement URL when default injection is disabled.

## Capabilities

Inline formatting; editable label/content; merge; accessible disclosure.

Cut removes the source Spoiler when neither its label nor content has visible text; empty formatting-only HTML does not keep a stale block. Nonempty text in either field is preserved.

## Undo, lifecycle, and styles

Native input in registered editable fields and data changes through `context.updateData()` or `context.commitDomMutation()` enter the editor's canonical transaction pipeline. One completed document edit is one undo/redo step; view-only controls do not create history. The editor reference-counts the plugin's declared stylesheet URLs. Removing a block calls its cleanup hook; removing the editor calls `destroy()` for every remaining block and then releases shared plugin resources.

Do not remove the editor holder without first calling `editor.destroy()`.

## Document output

Use the matching renderer from `@shelamkoff/rector/renderer/renderers/spoiler`. The VitePress guide documents configuration, commands and history, extension contracts, the current document format, styling, security, and lifecycle in a sequential form.
