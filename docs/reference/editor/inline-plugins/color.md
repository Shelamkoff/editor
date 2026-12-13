---
title: "Color swatch inline plugin"
outline: deep
editLink: false
---

# Color swatch inline plugin

Persistent, atomic color sample embedded in a text block. It displays a dot and its color value; it does not format the surrounding text.

## Install and register

```bash
npm install @shelamkoff/rector-core @shelamkoff/rector-plugin-paragraph @shelamkoff/rector-plugin-color
```

```js
import { createEditor } from '@shelamkoff/rector-core'
import { createParagraphPlugin } from '@shelamkoff/rector-plugin-paragraph'
import { createColorSwatchPlugin } from '@shelamkoff/rector-plugin-color'

const editor = createEditor({
  holder: document.querySelector('#editor'),
  plugins: [createParagraphPlugin()],
  inlinePlugins: [createColorSwatchPlugin()],
})
```

The plugin type is `color`. Register it only once per editor. Blocks that enable inline plugins can insert it from the inline-plugin menu; a pasted supported color literal can also be converted to a swatch.

## Stored data

The text field stores a stable placeholder while the block-level `inline` map owns the payload:

```json
{
  "text": "Brand color: {{w_brand}}",
  "inline": {
    "w_brand": {
      "type": "color",
      "dataVersion": 1,
      "data": { "value": "#4357b4" }
    }
  }
}
```

| Field | Required | Meaning |
| --- | --- | --- |
| `value` | yes | CSS color displayed by the sample. A fresh menu insertion defaults to `#4357b4`; invalid persisted values are rejected by the shared schema. |

The paste matcher recognizes 3-, 6-, and 8-digit hexadecimal colors and supported comma-separated `rgb()`, `rgba()`, `hsl()`, and `hsla()` forms. In the picker, you can also enter four-digit hex, named colors, modern RGB and HSL syntax, or `oklch()`. The picker maps applied colors to sRGB, using six-digit hex for opaque colors and `rgba()` for colors with transparency. Saved values display as soon as the document opens.

## Interaction and history

Clicking the sample opens `@shelamkoff/color-picker`. Picker movement is a temporary preview. Apply commits one widget-local command and therefore one undo/redo step; closing the popup without applying restores the previous value and creates no history entry. Insertion and removal use the editor's normal inline-widget commands.

The full picker works under Trusted Types when the editor uses the same document as the module. An editor mounted in another document uses color and opacity controls owned by that document.

In read-only mode the widget remains visible but does not open the picker. `editor.destroy()` closes the popup, destroys the picker, removes listeners, and releases reference-counted styles.

## Styles

The plugin declares the color-picker stylesheet to Rector's shared style registry. With the default `injectStyles: true`, no CSS import is needed. When bundling CSS, set `injectStyles: false` on `createEditor()` and import the core and registered block styles along with `@shelamkoff/rector-plugin-color/styles.css`. The widget root uses `.oe-ip.oe-ip--color`; its dot and label use `.oe-ip__dot` and `.oe-ip__label`. Scope host overrides under the editor or renderer container.

## Document output

```bash
npm install @shelamkoff/rector-renderer @shelamkoff/rector-renderer-color
```

```js
import { EditorRenderer } from '@shelamkoff/rector-renderer'
import { createColorSwatchRenderer } from '@shelamkoff/rector-renderer-color'

const renderer = new EditorRenderer({
  inlineRenderers: [createColorSwatchRenderer()],
})
```

The read-only renderer validates the saved payload through the same color widget schema and never mounts the picker. When the Clipboard API is available, clicking the swatch or pressing Enter or Space copies its displayed value. A swatch inside a link remains part of that link.

When bundling CSS, include `@shelamkoff/rector-renderer-color/styles.css` with the [renderer styles](/reference/editor/renderers/).

The sequential VitePress guide explains the complete inline-plugin contract, placeholder storage, security rules, command boundary, and cleanup requirements.
