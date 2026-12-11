# Rendering documents

`EditorRenderer` converts saved Rector documents into DOM without mounting editing controls, history, selection, or toolbars. Use it for article pages, previews, exports, and any view that only needs the document result.

Use `@shelamkoff/rector-renderer` for read-only pages. It registers the paragraph renderer by default. Add the renderer packages for any other block types your documents contain.

## Basic usage

This example renders a document containing paragraphs.

```js
import { EditorRenderer } from '@shelamkoff/rector-renderer'

const renderer = new EditorRenderer({ theme: 'dark' })
renderer.renderTo(documentData, document.querySelector('#article'))

// When the view is removed:
renderer.destroy()
```

The renderer accepts the current document returned by `editor.save()` directly. The document `version: '2.0.0'` and `blocks` are required; every block needs a unique non-empty `id`, `type`, exact `dataVersion`, and valid plugin `data`. Only `time` is optional. See [Document format](/guide/document-format) for the complete contract.

## Configuration

```ts
import type { DocumentValidationIssue } from '@shelamkoff/rector-model/types'
import type { InlineWidgetRenderer, LocaleValue } from '@shelamkoff/rector-renderer/types'

interface RendererConfig {
  injectStyles?: boolean
  contentStyles?: readonly string[]
  classPrefix?: string
  throwOnUnknown?: boolean
  theme?: 'dark' | 'light' | 'graphite'
  onValidationError?: (
    issue: DocumentValidationIssue & { readonly type: string }
  ) => void | Promise<void>
  locale?: Record<string, LocaleValue>
  inlineRenderers?: InlineWidgetRenderer[]
}
```

| Option | Default | Meaning |
| --- | --- | --- |
| `injectStyles` | `true` | automatically load base and registered-renderer styles on first render |
| `contentStyles` | `[]` | copied application-owned CSS text for rich text, derived author views, Raw and HTML Carousel content; independent of automatic UI styles |
| `classPrefix` | `editor` | namespace used by generated renderer classes |
| `throwOnUnknown` | `true` | throw for an unregistered block instead of rendering a placeholder |
| `theme` | `dark` | choose `graphite` to match the editor, or select `light` or `dark` |
| `onValidationError` | none | receive an immutable, content-free `{ blockId?, type, reason }` notice for invalid registered block data |
| `locale` | built-in English | flat `renderer.*` message dictionary |
| `inlineRenderers` | none | read-only inline widget projections validated through the same widget schemas as the editor |

`InlineWidgetRenderer.schema` is the same versioned inline-widget schema used by the editor definition. The renderer decodes and validates the canonical payload through that schema before calling `InlineWidgetRenderer.render()`; unknown, malformed, or unsupported widget data is never activated as markup.

Every registered block renderer is likewise a `BlockRendererDefinition` with a `schema`. Built-in definitions are bound to the exact `BlockDataSchema` used by the matching editor plugin, so the current `dataVersion`, validation, and rich-text field traversal have one source of truth.

At registration, Rector reads each schema member once and captures its version and methods with their original receiver. Later method replacement does not change the registered contract; the application still owns mutable receiver state. Every decoded result must preserve the exact version and contain JSON object data. Inline style lists are also copied at registration.

The default fails explicitly when a renderer is missing. Set `throwOnUnknown: false` only when the host intentionally accepts an inert placeholder for an unregistered current-format block. The placeholder has the class `<classPrefix>-unknown` and a `data-block-type` attribute; it does not reproduce the missing content.

Before any registered renderer runs, Rector validates the current block envelope and exact `dataVersion`, then decodes the block through that renderer definition's schema. Malformed data or a version mismatch calls the content-free `onValidationError` observer and throws `InvalidBlockDataError`; it is never converted into an inert known block. `onValidationError` may return a Promise; synchronous throws and rejected Promises are isolated from rendering and do not change rejection. Custom renderers must provide an exact-version schema, so replacing a built-in renderer cannot bypass validation.

Pass `dataSource`, `compareRevisions`, `onError`, and `maxVoters` as options in the third argument to `createPollRenderer(classPrefix, locale, options)` from `@shelamkoff/rector-renderer-poll`. `onError` may return a Promise; callback failures are isolated from renderer state. `compareRevisions(next, current)` must return a positive value only when `next` is newer; without it, unequal opaque revisions follow arrival order. The renderer loads and subscribes to current results without changing the supplied document. Call `destroy()` to abort requests and unsubscribe.

## TypeScript contracts

Import runtime values from `@shelamkoff/rector-renderer`, shared document types from `@shelamkoff/rector-model/types`, and renderer contracts from `@shelamkoff/rector-renderer/types`.

```ts
import { EditorRenderer } from '@shelamkoff/rector-renderer'
import type {
  EditorOutputData,
  EditorBlockData,
  EditorInlineWidget,
} from '@shelamkoff/rector-model/types'
import type { ParagraphBlock } from '@shelamkoff/rector-model/shared/blockDataTypes.js'
import type {
  BlockRenderer,
  BlockRendererDefinition,
  RendererConfig,
  InlineWidgetRenderer,
} from '@shelamkoff/rector-renderer/types'
```

The model's type entry exports the document envelope `EditorOutputData`, generic block `EditorBlockData`, and inline record `EditorInlineWidget`. Named block types such as `ParagraphBlock`, `ImageBlock`, and `PollBlock` are available from `@shelamkoff/rector-model/shared/blockDataTypes.js`. Editor applications can also import the block types from `@shelamkoff/rector-core/types`.

`editor.save()` returns `EditorOutputData`, which can be passed directly to `renderer.render()` or `renderer.renderTo()`. Use a named block alias for a known built-in payload or `EditorBlockData<'callout', CalloutData>` for an application-defined type. `EditorOutputData<ParagraphBlock>` can describe a document restricted to paragraphs; the generic default also supports custom block types.

The renderer type entry exports `BlockRenderer`, schema-bound `BlockRendererDefinition`, `InlineParser`, `RendererContext`, `InlineWidgetRenderer`, and `RendererConfig`. Import `PollDataSource` and `PollRendererConfig` from `@shelamkoff/rector-renderer-poll/types`. The data types `PollData`, `PollResults`, and `PollVoter` are available from `@shelamkoff/rector-model/shared/blockDataTypes.js`.

When updating existing imports, use the canonical names below. These former aliases are removed from the current API:

| Former type | Current type in `@shelamkoff/rector-model/types` |
| --- | --- |
| `EditorDocument`, renderer `OutputData` | `EditorOutputData` |
| renderer `OutputBlockData<T, D>` | `EditorBlockData<T, D>` |
| renderer `InlineWidget<T, D>` | `EditorInlineWidget<T, D>` |

## Rendering methods

`renderBlock(block)` returns one block element or follows the unknown-block policy. The returned element is owned by this renderer instance; release it with `renderer.destroy(element)` before discarding it.

`render(data)` returns a wrapper containing all rendered blocks. The caller chooses where to mount it, while the renderer retains cleanup ownership; release that result with `renderer.destroy(wrapper)`.

`renderTo(data, container)` replaces renderer-owned output in a container and records the mounted block elements for later cleanup.

```js
const wrapper = renderer.render(documentData)
preview.replaceChildren(wrapper)
```

Prefer `renderTo()` for a container that will be updated repeatedly because its cleanup ownership is explicit.

## Incremental updates and block revisions

`renderTo()` matches blocks by stable `id` and current order. An unchanged block keeps the same DOM element and renderer-owned resources; a changed block alone is replaced. Re-registering or unregistering a renderer invalidates reuse for that block type.

When a block has no `revision`, Rector compares a deep signature of its `type`, `data`, `tunes`, and `inline` values. A producer that already maintains an authoritative content revision or stable hash may supply it as `block.revision`. Rector then compares that value in constant time instead of serializing the block data:

```js
const block = {
  id: 'intro',
  revision: 'sha256:9f4c…',
  type: 'paragraph',
  dataVersion: 2,
  data: { text: 'Hello' },
}
```

Use a string or finite number for `revision`, and change it whenever `data`, `tunes`, or `inline` changes. Reusing a revision for different content deliberately tells the renderer that the block is unchanged. The editor preserves an incoming revision while the block remains untouched and removes it after the first local mutation because it cannot mint the producer's next revision.

## Registering renderers

Import the package for a block type and pass the result of its factory to `registerRenderer()`. This example adds headings to the default paragraph support.

```js
import { EditorRenderer } from '@shelamkoff/rector-renderer'
import { createHeaderRenderer } from '@shelamkoff/rector-renderer-heading'

const locale = {}
const renderer = new EditorRenderer({ locale })
renderer.registerRenderer(createHeaderRenderer(renderer.getClassPrefix(), locale))
renderer.renderTo(documentData, container)
```

Supply the canonical block schema when registering a custom renderer.

```js
renderer.registerRenderer({
  type: 'callout',
  schema: calloutDataSchema,
  render(block, parseInline, context) {
    const element = context.ownerDocument.createElement('aside')
    element.append(parseInline(block.data.text))
    return element
  },
})

renderer.hasRenderer('callout')       // true
renderer.getRegisteredTypes()         // string[]
renderer.unregisterRenderer('callout')
```

The schema is mandatory and is evaluated before `render()`. Registering the same type replaces the previous renderer for future output.

A block renderer must return a **fresh `HTMLElement` in `context.ownerDocument`** for each live result. The element must be disconnected when returned; do not borrow an element already mounted elsewhere in the application. Reusing one element across blocks or renderer instances is rejected; a renderer-owned result can be reused only after its previous result has been destroyed. If decorating the returned element fails, its `destroy(element)` hook releases the created resource. Release already mounted output before removing a renderer whose `destroy(element)` method owns resources.

## Loading only used block types

Use a dynamic import to load an installed renderer package only when the document contains that block type. Register the renderer before calling `renderTo()`.

```js
import { EditorRenderer } from '@shelamkoff/rector-renderer'

const locale = {}
const renderer = new EditorRenderer({ locale })

if (documentData.blocks.some(block => block.type === 'heading')) {
  const { createHeaderRenderer } = await import('@shelamkoff/rector-renderer-heading')
  renderer.registerRenderer(createHeaderRenderer(renderer.getClassPrefix(), locale))
}

renderer.renderTo(documentData, container)
```

## Inline formatting and widgets

Every block renderer receives `parseInline(text)`. It sanitizes supported inline markup and returns a `DocumentFragment`; append the fragment instead of assigning `innerHTML`.

Persistent widgets use an `InlineWidgetRenderer` with `type`, the same canonical widget `schema` as the editor extension, and `render(id, data, context)`. Each call must return a fresh, detached `HTMLElement` belonging to `context.ownerDocument`. Returning connected, previously parented, foreign-document, or reused nodes is rejected so an inline projection cannot steal another UI's content.

HTML-bearing block fields are traversed by `BlockDataSchema.mapRichText()`. Rector therefore expands <code>&#123;&#123;id&#125;&#125;</code> placeholders through the same field map used by the editor instead of maintaining a second renderer-specific field contract.

## Styles

With the default `injectStyles: true`, the first render automatically acquires the deduplicated base and registered-renderer stylesheet URLs. Destroying the last owned result or calling a full `renderer.destroy()` releases that automatic owner. `getStyleUrls()` exposes the URLs, and `injectStyles()` remains available for explicit preloading; it returns an independent release handle.

```js
import { EditorRenderer } from '@shelamkoff/rector-renderer'
import { createGalleryRenderer } from '@shelamkoff/rector-renderer-gallery'
import '@shelamkoff/rector-renderer/styles.css'
import '@shelamkoff/rector-renderer-gallery/styles.css'

const locale = {}
const renderer = new EditorRenderer({ injectStyles: false, locale })
renderer.registerRenderer(createGalleryRenderer(renderer.getClassPrefix(), locale))
renderer.renderTo(galleryDocument, container)
```

With `injectStyles: false`, import the base renderer styles and each renderer's `styles.css`. Include `@shelamkoff/rector-renderer-paragraph/styles.css` when rendering paragraphs.

## Cleanup

`destroy(target)` accepts a container previously passed to `renderTo()`, a wrapper returned by `render()`, or an element returned by `renderBlock()`. It invokes the owning block renderer's optional `destroy(element)`, empties renderer-owned output, and forgets that result. `destroy()` without an argument releases every result owned by the instance.

Cleanup does not remove a container supplied by the application. It releases renderer-owned observers, listeners, and third-party instances and forgets the mount. Automatic styles are released when no owned result remains. A separate handle returned by an explicit `injectStyles()` call has its own lifetime and must still be released with its own `destroy()`.

## Security boundary

Renderer input may come from storage or another service and remains untrusted. Built-in renderers use the shared sanitizers for HTML, URLs, and styles. A custom renderer must use `textContent`, `parseInline()`, safe attribute setters, and explicit allowlists. Never assume that content was safe because it previously passed through an editor.

See the [renderer catalog](/reference/editor/renderers/index) for exact block data and feature-specific dependencies.
