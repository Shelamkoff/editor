# @shelamkoff/rector

Rector is an extensible browser-native block editor with atomic undo and redo, versioned JSON documents, inline formatting, block plugins, and document rendering.
![Editor demo](https://github.com/Shelamkoff/editor/blob/master/docs/public/editor.png)

## Documentation

The VitePress site contains guides, API reference, extension contracts, a plugin catalog, and a live demo.

- [English documentation](https://shelamkoff.github.io/editor/)
- [Документация на русском](https://shelamkoff.github.io/editor/ru/)
- [Current v2 documentation sources](https://github.com/Shelamkoff/editor/tree/refactor/rector-v2-architecture/docs)
- [Table of contents integration](https://github.com/Shelamkoff/rector-toc-plugin)
- [Live demo](https://shelamkoff.github.io/editor/#demo)

## Installation

As of 2026-12-01, the public npm `latest` tag points to Rector `1.0.5`. Build the v2 package from the source branch with Node.js `^20.19.0 || >=22.12.0`.

```bash
git clone --branch refactor/rector-v2-architecture https://github.com/Shelamkoff/editor.git rector
cd rector
npm ci --ignore-scripts
npm pack
```

In your application directory, install the archive using the path to your Rector checkout.

```bash
npm install "/path/to/rector/shelamkoff-rector-2.0.0.tgz"
```

The installation notes and a complete integration example are in [Getting started](https://github.com/Shelamkoff/editor/blob/refactor/rector-v2-architecture/docs/guide/getting-started.md#install).

## Styles

`createEditor()` and `new EditorRenderer()` use `injectStyles: true` by default. They load only the styles declared by the registered extensions and release their reference-counted `<link>` elements on full destruction.

Bundler-based applications can instead set `injectStyles: false` and import CSS explicitly. Use `@shelamkoff/rector/styles.css` for every built-in style, or combine `styles/editor.css` / `styles/renderer.css` with selected subpaths such as `plugins/image/styles.css`, `inline-plugins/color/styles.css`, and `renderer/renderers/carousel/styles.css`.

## Project

- [Rector v2 source](https://github.com/Shelamkoff/editor/tree/refactor/rector-v2-architecture) · [Issues](https://github.com/Shelamkoff/editor/issues)
- [Final verification on 2026-12-01](https://github.com/Shelamkoff/editor/blob/refactor/rector-v2-architecture/RECTOR_V2_FINAL_VERIFICATION_2026-12-01.md)
- [MIT License](./LICENSE)
