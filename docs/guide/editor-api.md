# Editor API

`createEditor()` returns one `IEditor` handle. The public API exposes canonical data and commands; it does not expose mutable block DOM or internal managers.

## Editor handle

```ts
interface IEditor {
  readonly blocks: EditorBlocksApi
  readonly isReady: boolean
  readonly canUndo: boolean
  readonly canRedo: boolean
  readonly readOnly: boolean

  save(): EditorOutputData
  render(document: EditorOutputData): void
  clear(): void
  undo(): boolean
  redo(): boolean
  focus(): boolean
  setReadOnly(readOnly: boolean): void
  insertInlinePlugin(type: string, data?: Record<string, unknown>): boolean
  on<K extends keyof EditorEventMap>(type: K, listener: (payload: EditorEventMap[K]) => void | Promise<void>): () => void
  destroy(): void
}
```

`save()` returns a detached canonical document. `render()` replaces the document through the same current-format schema boundary used at creation. `clear()` creates one empty default block. `undo()` and `redo()` throw while the editor is read-only.

## Blocks API

`editor.blocks` is identity-based; commands use block IDs, not indexes as mutation handles.

| Member | Meaning |
| --- | --- |
| `count` | Number of canonical blocks. |
| `currentId` | Current interaction block ID, or `null`. |
| `get(id)` | Detached `EditorBlockSnapshot` by ID. |
| `at(index)` | Detached snapshot by current order. |
| `list()` | Detached snapshots in document order. |
| `indexOf(id)` | Current index of an ID, or `-1`. |
| `setCurrent(id)` | Set the interaction target. |
| `selectedIds()` | IDs selected by the transient interaction layer. |
| `select(ids)` | Set transient block selection. |
| `clearSelection()` | Clear transient block selection. |
| `insert(input, index?)` | Insert `InsertBlockInput`; returns the fresh block ID. |
| `update(id, producer)` | Apply a model-first `BlockUpdate`. |
| `remove(id)` | Remove one block. |
| `move(id, to)` | Move one ID to a final index. |
| `convert(id, target)` | Convert through registered conversion capabilities. |
| `focus(id, target?)` | Focus a logical editable field. |
| `Symbol.iterator` | Iterate detached snapshots. |

`blocks.select(ids)` defines a whole-block interaction selection in document order. Delete, Cut, typing, paste and IME replace only those blocks, preserving unselected gaps. `clearSelection()` cancels that intent; `render()` also revokes it when replacing the document, even if IDs are reused. `selectedIds()` may also report blocks touched by a partial text range, so a nonempty result alone does not imply whole-block selection.

## Block snapshots

`EditorBlockSnapshot` contains `id`, `type`, `dataVersion`, `data`, optional `tunes`, optional `inline`, optional `revision`, and activation `status`.

The snapshot is frozen at the top level. Its nested `data`, `inline` and `tunes` are copies. Editing a copy leaves the document unchanged. Use a block ID and the `editor.blocks` commands to apply changes. Snapshots never expose the mounted DOM element.

## Events

Subscribe through `editor.on(type, listener)`. It returns an unsubscribe function.
Unsubscribing takes effect on subsequent emissions. Destroying the editor ends delivery of its current event and emits `editor:destroyed`.

The `EditorEventName` union contains these public event names:

- `editor:ready`
- `editor:destroyed`
- `transaction:committed`
- `document:changed`
- `history:changed`
- `readOnly:changed`
- `currentBlock:changed`
- `selection:changed`

`currentBlock:changed` reports the current block ID only after the interaction target actually changes. `selection:changed` reports selected IDs in document order only when the selected set/order changes.

`transaction:committed` receives one immutable `TransactionCommitted` payload: `{ sequence, origin, action, name, changes, history }`. `sequence` is the committed document revision and increases for commits, undo and redo. `document:changed` exposes only `{ origin, action, changes }` from that same committed event; `history:changed` is the already-committed `{ canUndo, canRedo }` state. Observers run only after model, history cursor and projection have crossed the commit point.

Events are observations. Application and extension code do not emit editor events.

Read-only controls interaction authority, not host ownership. While `readOnly === true`, user/native/clipboard/plugin mutations and undo/redo are blocked, but the host may still call `render()`, `clear()`, and `editor.blocks.insert/update/remove/move/convert()`. Host mutations remain canonical, observable, and undoable once editing is enabled again; `canUndo` and `canRedo` are `false` while read-only.

## Lifetime

`isReady` becomes `true` after successful composition reaches the ready microtask. It is the one handle state that remains readable after `destroy()` and then returns `false`.

`destroy()` is idempotent. It marks the handle destroyed before calling disposers. When the editing runtime begins destruction, mounted instance contexts report `isReadOnly() === true`, including during task abort callbacks. Cleanup aborts owned work, removes the editor's DOM, styles and listeners, and releases the holder lease.

Destruction is available once the runtime has settled after a failure. A call in a protected operation of a live runtime rejects.

Reads, writes and new subscriptions through retained editor and block handles reject as soon as the handle is destroyed. An unsubscribe function obtained before destruction remains safe to call. See [Security and lifecycle](/guide/security-lifecycle) for instance signals and tasks.

## DOM ownership

The host owns `holder`; Rector owns the nodes placed inside it while the editor is live. Do not persist references to projected block nodes across render, conversion, undo/redo, read-only transitions or document replacement.

For advanced TypeScript contracts use `@shelamkoff/rector-core/types`.
