---
title: "Poll renderer"
outline: deep
editLink: false
---

# Poll renderer

Renderer for the `poll` block. It converts persisted block data into renderer-owned DOM.

The `@shelamkoff/rector/renderer` entry contains the synchronous built-in preset, so `@shelamkoff/carousel` and `@shelamkoff/expose` must be installed before importing it. Passing `blockTypes: []` prevents default renderer construction but does not change ESM module resolution.

## Usage

```js
import { EditorRenderer } from '@shelamkoff/rector/renderer'
import { createPollRenderer } from '@shelamkoff/rector/renderer/renderers/poll'

const renderer = new EditorRenderer({ classPrefix: 'article', blockTypes: [] })
renderer.registerRenderer(createPollRenderer('article', {}, {
  dataSource: {
    load: ({ pollId, signal }) => api.getPollResults(pollId, { signal }),
    vote: ({ pollId, optionIds, revision, signal }) => (
      api.submitPollVote(pollId, { optionIds, revision }, { signal })
    ),
    subscribe({ pollId, signal, onUpdate, onError }) {
      const connection = api.subscribeToPoll(pollId, { onUpdate, onError })
      signal.addEventListener('abort', () => connection.close(), { once: true })
      return () => connection.close()
    },
  },
  onError: error => console.error('Poll renderer data source failed', error),
}))
const rendererStyles = renderer.injectStyles()
renderer.renderTo(documentData, document.querySelector('#article'))

// When the mounted output is removed:
renderer.destroy()
rendererStyles.destroy()
```

## Typical data

```json
{
  "pollId": "release-survey",
  "question": "Which channel should receive the release?",
  "type": "single",
  "options": [{ "id": "stable", "text": "Stable" }, { "id": "next", "text": "Next" }],
  "resultsMode": "afterVote",
  "initialResults": { "total": 0, "options": [{ "id": "stable", "votes": 0 }, { "id": "next", "votes": 0 }] }
}
```

The complete persisted and live-result contract is defined by the matching [Poll plugin](/reference/editor/plugins/poll#field-reference).

## Configuration

The third argument of `createPollRenderer(classPrefix, locale, config)` accepts the same runtime result source as the editor plugin:

| Field | Meaning |
| --- | --- |
| `dataSource` | Optional server adapter. `load` and `vote` are required; `subscribe` is optional. Without it, voting updates renderer-local state initialized from `initialResults`. |
| `onError` | Optional observer for load, vote, subscription, cleanup, or revision-comparator errors. It may return a Promise; throws and rejected Promises are contained. The renderer still displays its localized error state. |
| `maxVoters` | Maximum number of voter records retained from each result. Finite values are rounded down and clamped to zero; omitted or non-finite values use `50`. |
| `compareRevisions` | Optional synchronous `(next, current) => number` comparator for opaque server revisions. Return a finite number, positive when `next` is newer. Without this callback, unequal revisions follow arrival order. |

`dataSource` is used only when persisted data contains a non-empty `pollId`. `load` obtains the first authoritative snapshot. `vote` receives the complete current selection and the displayed revision and must return another authoritative snapshot. `subscribe` sends later snapshots through `onUpdate`; report connection errors through its `onError` callback and return an idempotent cleanup function. Every callback receives an `AbortSignal`; stop outstanding work when it is aborted. Every result must contain `total` (the ballot-count percentage denominator) and one `{ id, votes }` entry for every current option. Multiple-choice option counts may sum above `total`.

An accepted subscription snapshot supersedes the initial load. An equal revision or one rejected by `compareRevisions` leaves the initial load eligible to finish. If another snapshot is accepted during comparison, that snapshot stays current. Only the current set of controls can select options or submit a vote.

Live results continue to update while a new selection awaits submission. The selection remains available to retry after a failed vote. Once a vote succeeds, accepted results can update the selection through `currentUserVote`.

If displaying a completed asynchronous request fails and the last view is retained intact, the error reaches `onError` and its submit control becomes a localized `renderer.poll.refresh` action. Refreshing only rebuilds the view from the current runtime state; it does not load or vote again. A later successful result also restores the normal control.

Question and option text use the inline parser; voter avatars use the media URL policy. Live results are runtime state and do not change the document passed to `renderTo()`. The renderer owns vote state, cancellation, subscriptions, and controls and releases them in `destroy()`. It declares one stylesheet.

When styles are declared, the explicit `EditorRenderer.injectStyles()` call shown above acquires them and its returned owner releases them.

The VitePress guide documents renderer ownership, inline widget reconstruction, styles, cleanup, and security boundaries.

The direct factory, synchronous presets and asynchronous loader capture configuration and source methods once before construction or import. Prototype and non-enumerable service methods retain their original receiver. The caller's service state stays mutable, while later method replacement does not change the renderer. This ownership rule also applies when registering a definition directly through `registerRenderer()`.
