---
title: "Block renderers"
outline: deep
editLink: false
---

# Block renderers

`@shelamkoff/rector-renderer` registers the paragraph renderer by default. Import other block factories from their own packages and register them with `renderer.registerRenderer()`. For images, use `@shelamkoff/rector-renderer-image`.

Renderer objects return DOM, declare stylesheet URLs, optionally map inline-widget fields, and expose deterministic per-element cleanup through the owning `EditorRenderer`.

When bundling CSS, import `@shelamkoff/rector-renderer/styles.css` and the styles for the registered block renderers, such as `@shelamkoff/rector-renderer-image/styles.css`. For paragraphs, use `@shelamkoff/rector-renderer-paragraph/styles.css`. Pass `injectStyles: false` to `new EditorRenderer()`.

The VitePress rendering and extension guides document registration, inline parsing, stylesheet ownership, cleanup, and the custom renderer contract.
