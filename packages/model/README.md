# Rector Document Model

Shared document types, block schemas and extension utilities for the [Rector editor](https://github.com/Shelamkoff/editor) and its renderer.

```sh
npm install @shelamkoff/rector-model
```

Import document types from the `types` entry point. The version in a saved document identifies the JSON format and is independent of the npm package version.

```ts
import type { EditorOutputData } from '@shelamkoff/rector-model/types'

const emptyDocument: EditorOutputData = { version: '2.0.0', blocks: [] }
```

Extension authors can import runtime helpers such as `escapeHtml` from `@shelamkoff/rector-model/plugin-kit`.

[Document format](https://github.com/Shelamkoff/editor/blob/master/docs/guide/document-format.md) · [MIT license](LICENSE)
