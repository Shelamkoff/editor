---
title: "Mention inline plugin"
outline: deep
editLink: false
---

# Mention inline plugin

Trigger-driven entity search with keyboard navigation, cursor pagination, custom result rendering, and stable saved widget identities.

## Register in the editor

```bash
npm install @shelamkoff/rector-core @shelamkoff/rector-plugin-paragraph @shelamkoff/rector-plugin-mention
```

```js
import { createEditor } from '@shelamkoff/rector-core'
import { createParagraphPlugin } from '@shelamkoff/rector-plugin-paragraph'
import { createMentionPlugin } from '@shelamkoff/rector-plugin-mention'

const mention = createMentionPlugin({
  async searchFunction(query, nextPageUrl, { signal }) {
    const url = nextPageUrl ?? `/api/people?q=${encodeURIComponent(query)}`
    const response = await fetch(url, { signal })
    if (!response.ok) throw new Error(`Mention search failed: ${response.status}`)
    return response.json()
  },
})

const editor = createEditor({
  holder: document.querySelector('#editor'),
  plugins: [createParagraphPlugin()],
  inlinePlugins: [mention],
})
```

The `createMentionPlugin` factory creates a definition of type `mention`. The trigger must be exactly one Unicode code point. Typing it at the beginning of a text node or after a regular or non-breaking space opens search. `query` excludes the trigger. Arrow keys move the active result, Enter or Tab commits it, Escape closes the popup, and scrolling near the end requests `nextPageUrl` when supplied.

Suggestions follow the caret while typing and open next to the mention when editing an existing label. If the list cannot fit below, it uses the side with more room.

The factory captures own enumerable options once, including `trigger`; inherited option getters are ignored. Later changes to the supplied options do not alter the definition, and the caller’s object remains mutable.

## Search contract

`searchFunction` returns either `MentionItem[]` or `{ items: MentionItem[], nextPageUrl?: string | null }`:

```ts
interface MentionItem {
  id: string | number
  name: string
  avatar?: string
  details?: string
  [applicationField: string]: unknown
}
```

For the first page, `nextPageUrl` passed to the callback is `null`. For later pages it is the opaque cursor previously returned by the application. Pass the supplied `AbortSignal` to the network or data client. A newer query, popup closure, or `editor.destroy()` aborts the current signal and stale responses are ignored even if the underlying client cannot cancel.

An omitted `searchFunction` is valid but yields no suggestions. Errors other than cancellation are written to `console.warn` and leave the current session without replacement results.

## Options

| Option | Type | Default and behavior |
| --- | --- | --- |
| `trigger` | `string` | `@`. Exactly one Unicode code point that starts and visually prefixes a mention; any other value throws during plugin creation. Multi-code-point grapheme clusters such as a flag are therefore rejected. |
| `searchFunction` | `MentionSearchFunction \| null` | `null`; no results until the host supplies a source. |
| `debounceDelay` | `number` | `300` ms for non-empty first-page queries. Empty and subsequent-page queries run immediately. |
| `noResultsText` | `string` | Current locale message (`No results found` in English). |
| `dropdownClass` | `string` | Empty string. Extra class on the popup root. |
| `onMentionSelect` | `({ id, name }) => void` | No callback. Observes a committed selection; callback exceptions do not roll back the commit. |
| `renderItem` | `(item, index, isActive) => HTMLElement \| null` | Built-in item with optional avatar and details. Return `null` or `undefined` to use it. |
| `renderNoResults` | `(text) => HTMLElement \| null` | Built-in empty-result row. |
| `renderLoading` | `() => HTMLElement \| null` | Built-in loading row. |

Extra item fields are available only to `renderItem`. They are not persisted and are not passed to `onMentionSelect`.

Each renderer must return a fresh, detached `HTMLElement` for that call. Rector adds the listbox classes, indices, ids, and ARIA attributes required for keyboard navigation to custom result rows. It also marks custom empty and loading rows as live status content. Returning `null`, `undefined`, or a non-element value selects the built-in row.

## Stored data and editing

The text field stores `{{widgetId}}`, while the block-level `inline` map stores only the stable entity identity and display name:

```json
{
  "text": "Owner: {{w_owner}}",
  "inline": {
    "w_owner": {
      "type": "mention",
      "dataVersion": 1,
      "data": { "id": "42", "name": "Ada Lovelace" }
    }
  }
}
```

The saved `id` is normalized to a string. `onMentionSelect` receives the source item's original string or number id. Editing an existing pill starts a new query. Choosing a result updates the widget atomically; leaving without a choice converts the edited pill to ordinary visible text. If autosave occurs while that query is still in progress, the transient pill is likewise serialized as text rather than as an invalid mention.

## History, lifecycle, and styles

Word deletion and local Cut/Paste within a mention label update its saved data in one undoable operation. Copying a label substring exports that text; clipboard gestures selecting the widget from its surrounding field retain the normal structured clipboard behavior. Removing the trigger converts the remaining label to plain text.

Browser text replacement uses the explicit target range even when the caret is collapsed elsewhere. Label input, clipboard and composition handlers retain ownership of the mention's authoring field; unrelated native controls keep their own events.

An input method editor (IME) composition belongs to the mention where it began. Removing or replacing the widget, entering read-only mode, or destroying the editor discards unfinished composition without adding a history step.

A fresh commit or replacement of an existing mention is one undo/redo step. Search text, active-row movement, loading state, and opening or closing the popup are transient UI state and do not create commands.

The plugin owns one popup, its document/window listeners, debounce timer, and request controller. Its `styles` declaration is owned centrally by the editor, and `editor.destroy()` releases all runtime resources and automatic style references. When bundling CSS, set `injectStyles: false` on `createEditor()` and import the core and registered block styles along with `@shelamkoff/rector-plugin-mention/styles.css`. Register the mention type once per editor. A definition can be reused across editors; each editor owns a separate runtime.

Use `.oe-ip--mention` for saved pills and `.oe-mention-dropdown` plus its child classes for the suggestion UI. `avatar` URLs pass the shared media URL policy, and built-in rows assign names/details through text-safe DOM operations.

## Document output

```bash
npm install @shelamkoff/rector-renderer @shelamkoff/rector-renderer-mention
```

```js
import { EditorRenderer } from '@shelamkoff/rector-renderer'
import { createMentionRenderer } from '@shelamkoff/rector-renderer-mention'

const renderer = new EditorRenderer({
  inlineRenderers: [createMentionRenderer()],
})
```

The renderer validates saved mentions against the same schema as the editor. The plugin owns search, popups, and editor event listeners. Pass the configured trigger to the renderer factory, for example `createMentionRenderer('#')`. The trigger comes from presentation configuration.

When bundling CSS, include `@shelamkoff/rector-renderer-mention/styles.css` with the [renderer styles](/reference/editor/renderers/).

The sequential VitePress guide documents the complete inline-widget contract, storage format, history boundaries, custom plugin creation, security, and cleanup.
