# Rector Renderer

Render a saved Rector document in a browser. Paragraphs are supported by default. Register a renderer for each additional block type in your document.

```sh
npm install @shelamkoff/rector-renderer
```

Given an article element with the ID `article` and a document returned by `editor.save()`, render its paragraphs with the following code.

```js
import { EditorRenderer } from '@shelamkoff/rector-renderer'

const renderer = new EditorRenderer()
renderer.renderTo(documentData, document.querySelector('#article'))
```

Call `renderer.destroy()` when removing the view to release its resources.

[Rendering guide](https://github.com/Shelamkoff/editor/blob/master/docs/guide/rendering.md) · [MIT license](LICENSE)
