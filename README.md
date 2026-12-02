# Rector

Rector is a browser-native block editor for structured content. It saves versioned JSON, supports undo and redo for document edits, and renders saved documents without mounting an editor. Register the block plugins, inline widgets, and renderers your application needs.

[Live demo](https://shelamkoff.github.io/editor/#demo) · [Documentation](https://shelamkoff.github.io/editor/) · [Демо](https://shelamkoff.github.io/editor/ru/#demo) · [Документация](https://shelamkoff.github.io/editor/ru/)

![Rector editor with blocks and inline formatting](https://shelamkoff.github.io/editor/editor.png)

## Install

Rector is an ESM package. Use Node.js `^20.19.0 || >=22.12.0` for tooling. The editing runtime is tested in Chrome and Chromium.

```bash
npm install @shelamkoff/rector@2
```

## Edit and save a document

Add a container to your page.

```html
<div id="editor"></div>
```

Register the plugins and pass the container element to `createEditor()`.

```js
import { createEditor } from '@shelamkoff/rector'
import { createHeadingPlugin, createParagraphPlugin } from '@shelamkoff/rector/plugins'

const holder = document.querySelector('#editor')
const data = {
  version: '2.0.0',
  blocks: [
    {
      id: 'intro',
      type: 'heading',
      dataVersion: 2,
      data: { text: 'Start here', level: 2 },
    },
  ],
}
const editor = createEditor({
  holder,
  plugins: [createParagraphPlugin(), createHeadingPlugin()],
  data,
})

const documentData = editor.save()
// Call editor.destroy() when removing the editor.
```

Persist `documentData` using your application’s storage and pass it to the editor or `EditorRenderer` later. [Getting started](https://shelamkoff.github.io/editor/guide/getting-started) · [Rendering documents](https://shelamkoff.github.io/editor/guide/rendering)

## Table of contents

The TOC plugin creates a nested outline and updates it as headings change. Install it alongside Rector 2.

```bash
npm install @shelamkoff/rector-toc-plugin
```

Add these imports and replace the editor initialization above to include the TOC block.

```js
import { createTocPlugin, createTocSource } from '@shelamkoff/rector-toc-plugin'

const tocSource = createTocSource()
const editor = createEditor({
  holder,
  plugins: [
    createParagraphPlugin(),
    createHeadingPlugin(),
    createTocPlugin({ source: tocSource }),
  ],
  data,
})
tocSource.bindEditor(editor)
editor.blocks.insert({ type: 'toc' })

// When removing the editor, call editor.destroy() and tocSource.destroy().
```

Use the same inline definitions in Rector and the TOC source when headings contain inline widgets. The integration guide covers the read-only renderer, stable anchors, and styles. [TOC guide](https://shelamkoff.github.io/editor/guide/table-of-contents) · [npm package](https://www.npmjs.com/package/@shelamkoff/rector-toc-plugin)

## Styles

The editor uses the dark Graphite palette by default. Choose `theme: 'light'` or `theme: 'dark'` to use another built-in palette. Pass `theme: 'graphite'` to `EditorRenderer` to match the editor.

Rector loads styles for registered extensions and releases them on destruction. With a CSS-aware bundler, set `injectStyles: false` on the editor and renderer and import `@shelamkoff/rector/styles.css`. [Styling](https://shelamkoff.github.io/editor/guide/styling)

## Development

```bash
npm ci --ignore-scripts
npm test
npm run docs:dev
```

[Local verification](https://github.com/Shelamkoff/editor/blob/master/LOCAL-VERIFICATION.md) · [Issues](https://github.com/Shelamkoff/editor/issues) · [MIT License](./LICENSE)
