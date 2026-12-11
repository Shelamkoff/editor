---
title: "Block plugins"
outline: deep
editLink: false
---

# Block plugins

The package ships 21 editable block plugins. Import a single plugin from `@shelamkoff/rector/plugins/<path>`, the complete synchronous preset from `@shelamkoff/rector/plugins`, or a document-driven subset from `@shelamkoff/rector/plugins/async`.

| Plugin | Block type | Purpose |
| --- | --- | --- |
| [Paragraph](/reference/editor/plugins/paragraph) | `paragraph` | Editable rich-text paragraph with alignment, inline tools, inline widgets, merge, and block conversion support. |
| [Heading](/reference/editor/plugins/heading) | `heading` | Heading levels 2-6 with alignment, inline formatting, inline widgets, paste handling, and level controls. |
| [List](/reference/editor/plugins/list) | `list` | Ordered and unordered rich-text lists with item splitting, merging, block exit, and conversion of selected items. |
| [Quote](/reference/editor/plugins/quote) | `quote` | Quotation text with an optional caption. |
| [Code](/reference/editor/plugins/code) | `code` | Code block with a language selector and optional syntax highlighting. |
| [Image](/reference/editor/plugins/image) | `image` | Uploadable image with caption, sizing, border, background, and object-fit controls. |
| [Delimiter](/reference/editor/plugins/delimiter) | `delimiter` | A visual section separator with no content payload. |
| [Table](/reference/editor/plugins/table) | `table` | Editable table with an optional heading row. |
| [Checklist](/reference/editor/plugins/checklist) | `checklist` | Checklist with independently checked rich-text items. |
| [Warning](/reference/editor/plugins/warning) | `warning` | Callout block with editable title and message fields. |
| [Embed](/reference/editor/plugins/embed) | `embed` | YouTube and Vimeo embed block with caption, cover image, and preview metadata. |
| [Raw](/reference/editor/plugins/raw) | `raw` | Raw HTML authoring block. |
| [Gallery](/reference/editor/plugins/gallery) | `gallery` | Multi-image gallery with layouts, captions, appearance settings, reordering, and viewer options. |
| [Carousel](/reference/editor/plugins/carousel) | `carousel` | Mixed image, video, and sanitized HTML slides with navigation, pagination, thumbnails, autoplay, and ordering controls. |
| [Attaches](/reference/editor/plugins/attaches) | `attaches` | One or more downloadable files with selectable presentation variants. |
| [LinkPreview](/reference/editor/plugins/link-preview) | `linkPreview` | Link preview card with seven visual templates and optional application-provided metadata. |
| [Toggle](/reference/editor/plugins/toggle) | `toggle` | Collapsible block with editable title, rich content, and persistent open state. |
| [Columns](/reference/editor/plugins/columns) | `columns` | Two- or three-column rich-content layouts. |
| [Spoiler](/reference/editor/plugins/spoiler) | `spoiler` | User-revealed hidden content with an editable label. |
| [Poll](/reference/editor/plugins/poll) | `poll` | Single- or multiple-choice poll with local results or an application-provided live data source. |
| [Person](/reference/editor/plugins/person) | `person` | One or more profile cards with cropped avatars, biography, role, and social links. |

Live, nested tables of contents are available through an external `toc` block and its matching renderer. [Rector TOC integration](https://github.com/Shelamkoff/rector-toc-plugin#readme)

## Loading only document types

```js
import { createBlockPluginsAsync } from '@shelamkoff/rector/plugins/async'

const plugins = await createBlockPluginsAsync(documentData, {
  image: { uploadFile },
  gallery: { uploadFile },
})
```

The async loader deduplicates imports and preserves the first-occurrence order from the supplied type list or document. When no source is supplied, it uses the built-in catalog order. A document selects its built-in types, and an explicit list rejects unknown names. Register custom plugins separately. Before mounting the editor, include its default block plugin even when the document contains no block of that type.

## Configuration ownership

Factories capture their own enumerable configuration properties once and ignore inherited options. Accessor-backed values are validated and used from that capture. Built-in source `actions` and Person `socialResolvers` are copied into owned immutable arrays and records; the caller objects stay mutable. Changing those original lists or records does not change an existing definition. Used record members are captured once, including prototype or non-enumerable accessors. Function callbacks keep their captured implementation and original receiver; RegExp values retain identity, and callbacks may still read live application state.

Poll source methods `load`, `vote` and optional `subscribe` follow the same ownership rule: capture once with the original receiver, preserve live service state, and capture before an asynchronous import.


Async plugin loading captures these values before awaiting a dynamic import. A definition can be reused across editors; each editor owns separate runtime resources, operation signals, document data and history.

## Authoring

The VitePress extension guide documents the required contract, optional capabilities, command boundaries, text-field mapping, styles, localization, lifecycle, security, and the matching renderer contract.
