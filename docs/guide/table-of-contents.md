# Table of contents

The TOC plugin creates an outline of the document's H2–H6 headings. Entries update as you edit or reorder headings, including after undo and redo. You can set the title, heading range, and list numbering for each TOC block.

[Try it in the live demo](/#demo)

## Install

```bash
npm install @shelamkoff/rector-core @shelamkoff/rector-plugin-paragraph @shelamkoff/rector-plugin-heading @shelamkoff/rector-toc-plugin
```

## Add a TOC block

Use one source per editor. Register the TOC plugin with your other block plugins, then bind the source so it follows committed edits.

```js
import { createEditor } from '@shelamkoff/rector-core'
import { createHeadingPlugin } from '@shelamkoff/rector-plugin-heading'
import { createParagraphPlugin } from '@shelamkoff/rector-plugin-paragraph'
import { createTocPlugin, createTocSource } from '@shelamkoff/rector-toc-plugin'

const source = createTocSource()
const editor = createEditor({
  holder: document.querySelector('#editor'),
  plugins: [
    createParagraphPlugin(),
    createHeadingPlugin(),
    createTocPlugin({ source }),
  ],
})
source.bindEditor(editor)
editor.blocks.insert({ type: 'toc' })
```

You can also insert the block from the toolbox and configure it in the block settings. Pass the same `inlinePlugins` array to Rector and `createTocSource()` if your headings contain inline widgets. Call `editor.destroy()` and `source.destroy()` when removing the editor.

## Render a saved document

Use the saved result of `editor.save()` as `documentData`. Create a separate source for each rendered article. Use the same `anchorPrefix` for registering the TOC renderer and mounting the document. Choose a different prefix for each independent article on a page. Heading anchors use block IDs and survive title changes.

Install the rendering packages for the viewer. `EditorRenderer` registers Paragraph by default.

```bash
npm install @shelamkoff/rector-renderer @shelamkoff/rector-renderer-heading @shelamkoff/rector-renderer-paragraph @shelamkoff/rector-renderer-toc
```

```js
import { EditorRenderer } from '@shelamkoff/rector-renderer'
import { createHeaderRenderer } from '@shelamkoff/rector-renderer-heading'
import { createTocRenderer, createTocSource, renderTocDocument } from '@shelamkoff/rector-renderer-toc'

const publicationSource = createTocSource()
const renderer = new EditorRenderer()
const anchorPrefix = 'article-'
renderer.registerRenderer(createHeaderRenderer(renderer.getClassPrefix(), {}))
renderer.registerRenderer(createTocRenderer({ source: publicationSource, anchorPrefix }))
renderTocDocument(renderer, documentData, document.querySelector('#article'), {
  source: publicationSource,
  anchorPrefix,
})
```

Call `renderer.destroy()` and `publicationSource.destroy()` when removing the article. For bundler-managed styles, set `injectStyles: false` on the renderer and add these imports. [TOC renderer](https://github.com/Shelamkoff/rector-renderer-toc#readme)

```js
import '@shelamkoff/rector-renderer/styles.css'
import '@shelamkoff/rector-renderer-paragraph/styles.css'
import '@shelamkoff/rector-renderer-heading/styles.css'
import '@shelamkoff/rector-renderer-toc/styles.css'
```
