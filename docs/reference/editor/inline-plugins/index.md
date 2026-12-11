---
title: "Inline plugins"
outline: deep
editLink: false
---

# Inline plugins

Inline plugins store structured data inside text without turning it into opaque HTML. Rector persists a stable `{{widgetId}}` token in the text field and the corresponding `{ type, data }` record in the block-level `inline` map.

## Built-in plugins

| Plugin | Package entry | Purpose |
| --- | --- | --- |
| [Color](/reference/editor/inline-plugins/color) | `@shelamkoff/rector/inline-plugins/color` | Persisted color sample with an editable value |
| [Mention](/reference/editor/inline-plugins/mention) | `@shelamkoff/rector/inline-plugins/mention` | Searchable entity mention with host-provided data |

## Register in the editor

```js
import { createEditor } from '@shelamkoff/rector'
import { createColorSwatchPlugin } from '@shelamkoff/rector/inline-plugins/color'
import { createMentionPlugin } from '@shelamkoff/rector/inline-plugins/mention'

const editor = createEditor({
  holder,
  plugins,
  inlinePlugins: [
    createColorSwatchPlugin(),
    createMentionPlugin({
      searchFunction: async query => searchPeople(query),
    }),
  ],
})
```

An inline plugin is an immutable `InlinePluginDefinition`: it owns a versioned `schema`, optional `toText`, `paste`, `editing`, `insertion` and trigger capabilities, and a `setup()` factory. The per-editor runtime creates widget instances through `create(id, initial, context)`. Widget mutations use `context.updateData()`, while the stable widget id remains owned by the document model.

Optional pure `toText(data)` supplies canonical plain text for block labels without mounting a widget. Block instances read it through `context.getFieldText(fieldKey)`, which also preserves literal/unknown tokens and one-pass entity decoding. The callback receives an owned, deeply frozen decoded payload and returns a string synchronously. Mention includes its configured trigger and name; Color returns its canonical value. Queries do not create widget instances or search-provider requests.

Mounted changes must use the mutation context supplied by Rector so one completed interaction produces one undo step. Release popup DOM, timers, requests, listeners, and object URLs from the plugin lifecycle.

The VitePress extension guide documents the full contract, security rules, renderer counterpart, history boundary, and lifecycle requirements.
