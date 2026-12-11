---
title: "Raw block plugin"
outline: deep
editLink: false
---

# Raw block plugin

Raw HTML authoring block.

## Install and register

```bash
npm install @shelamkoff/rector
```

```js
import { createEditor } from '@shelamkoff/rector'
import { createRawPlugin } from '@shelamkoff/rector/plugins/raw'

const editor = createEditor({
  holder: document.querySelector('#editor'),
  plugins: [createRawPlugin()],
})
```

The registered block type is `raw`. Its factory is also exported by the complete `@shelamkoff/rector/plugins` preset and can be loaded through `@shelamkoff/rector/plugins/async`.

## Data

```json
{ "html": "<section>Content</section>" }
```

### Field reference

| Field | Required | Meaning and constraints |
| --- | --- | --- |
| `html` | yes | HTML source string; empty drafts are valid. |

HTML stays inert in the source editor. Tab indents the selected lines and Shift+Tab removes one leading tab or up to two leading spaces; each indentation action is one history step. The preview is shown automatically in read-only mode and can be toggled while editing. Returning from preview focuses the source input and preserves its caret or selection, so the next keystroke continues editing at that position. Switching modes does not change the document or history. Both preview and document output sanitize the source and use scriptless content frames, without rewriting the original HTML. Active elements, unsafe URLs, event attributes, and unsafe CSS are removed, but allowed remote images and other safe resources can still cause browser requests, so the host remains responsible for its network and content policy.

Press `Escape` in the source field to open the preview and move focus to its toggle. This lets `Tab` continue keyboard navigation after the source field.

## Configuration

Every built-in block plugin accepts two style ownership options: `injectStyles?: boolean` defaults to `true`; set it to `false` when the host bundles that plugin's CSS. `css?: string` adds one host-provided stylesheet URL after the plugin default, or acts as the replacement URL when default injection is disabled.

For content typography and classes, pass application-owned CSS text in the editor and renderer's `contentStyles` array, for example `contentStyles: ['body { font: 20px sans-serif; }']`. Page stylesheets are not copied into content. Explicit content styles apply even with `injectStyles:false`; that switch controls automatic interface styles. Preview follows its available width and natural content height, with viewport lengths referenced to the page window.

## Capabilities

Raw text editing; multiline Tab and Shift+Tab indentation; sandboxed editor preview; sanitized document rendering; automatic preview in read-only mode.

## Undo, lifecycle, and styles

Native input in registered editable fields and data changes through `context.updateData()` or `context.commitDomMutation()` enter the editor's canonical transaction pipeline. One completed document edit is one undo/redo step; view-only controls do not create history. The editor reference-counts the plugin's declared stylesheet URLs. Removing a block calls its cleanup hook; removing the editor calls `destroy()` for every remaining block and then releases shared plugin resources.

Do not remove the editor holder without first calling `editor.destroy()`.

## Document output

Use the matching renderer from `@shelamkoff/rector/renderer/renderers/raw`. The VitePress guide documents configuration, commands and history, extension contracts, the current document format, styling, security, and lifecycle in a sequential form.
