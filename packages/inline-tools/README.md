# Rector Inline Tools

Add formatting tools to a text selection in the [Rector editor](https://github.com/Shelamkoff/editor).

```sh
npm install @shelamkoff/rector-core @shelamkoff/rector-plugin-paragraph @shelamkoff/rector-inline-tools
```

Create a holder element with the ID `editor`. Use `types` to select tools from the preset. The preset keeps its default order.

```js
import { createEditor } from '@shelamkoff/rector-core'
import { createParagraphPlugin } from '@shelamkoff/rector-plugin-paragraph'
import { createDefaultInlineTools } from '@shelamkoff/rector-inline-tools'

const editor = createEditor({
  holder: document.querySelector('#editor'),
  plugins: [createParagraphPlugin()],
  inlineTools: createDefaultInlineTools({ types: ['bold', 'italic'] }),
})
```

Call `createDefaultInlineTools()` without options to enable the full preset.

[Inline tools guide](https://github.com/Shelamkoff/editor/blob/master/docs/guide/inline-extensions.md) · [MIT license](LICENSE)
