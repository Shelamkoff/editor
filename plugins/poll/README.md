# Poll block plugin

Single- or multiple-choice poll with local results or an application-provided live data source.

## Install and register

```bash
npm install @shelamkoff/rector
```

```js
import { createEditor } from '@shelamkoff/rector'
import { createPollPlugin } from '@shelamkoff/rector/plugins/poll'

const editor = createEditor({
  holder: document.querySelector('#editor'),
  plugins: [createPollPlugin()],
})
```

The registered block type is `poll`. Its factory is also exported by the complete `@shelamkoff/rector/plugins` preset and can be loaded through `@shelamkoff/rector/plugins/async`.

## Data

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

### Field reference

| Field | Required | Meaning and constraints |
| --- | --- | --- |
| `pollId` | with `dataSource` | Non-empty application identity used by a remote `dataSource`. It is not generated automatically. Without it a configured source is not loaded and vote submission reports an error. |
| `question` | yes | String containing the poll question as sanitized inline HTML. It may be empty. |
| `type` | yes | `single` or `multiple`. |
| `options` | yes | At least two options. Each has a unique non-empty `id` and a string `text` that may be empty. IDs remain stable when text or ordering changes. |
| `resultsMode` | yes | `always`, `afterVote`, or `hidden`; normalization defaults to `always`. |
| `initialResults` | no | Optional initial or local result snapshot. When present, both `total` and `options` are required. |
| `initialResults.total` | with `initialResults` | Non-negative integer ballot count used as the percentage denominator before a live source responds or during local voting. |
| `initialResults.options` | with `initialResults` | Exactly one `{ id, votes }` entry for every author option. Every vote count is a non-negative integer. In a multiple-choice poll their sum may exceed `total`. |
| `revision` | runtime | Optional opaque server revision. `compareRevisions` defines its ordering when arrival order is insufficient. |
| `voters`, `votersTotal`, `currentUserVote` | runtime | Optional server result details. Voter ids are required; names, media-policy avatars, and selected option ids are normalized. Live runtime fields are not written into undo/redo history. |

A draft with an empty question and empty option labels can be saved and reloaded.

`type` is `single` or `multiple`; `resultsMode` is `always`, `afterVote`, or `hidden`. Option ids are stable document identities. Without `dataSource`, votes update `initialResults` and enter undo/redo. With `dataSource`, live results, voter details, revisions, and the current user vote remain runtime state and are never serialized into editor history.

## Configuration

The editor builds and configures the poll. Use the Poll renderer to collect responses. For existing integrations that offer voting inside an editable block, pass `allowVoting: true` to `createPollPlugin`.

Every built-in block plugin accepts two style ownership options: `injectStyles?: boolean` defaults to `true`; set it to `false` when the host bundles that plugin's CSS. `css?: string` adds one host-provided stylesheet URL after the plugin default, or acts as the replacement URL when default injection is disabled.

`dataSource?: PollDataSource` supplies required `load` and `vote` callbacks and an optional `subscribe` callback for server-owned results. Every callback receives an `AbortSignal`; `vote` also receives the current `revision`. Every result must contain `total` and one `{ id, votes }` entry for every current option. `total` is the number of ballots and is the percentage denominator; multiple-choice percentages may add up to more than 100%. `compareRevisions?: (next, current) => number` orders opaque revision strings when the backend can deliver updates out of order; without it, unequal revisions follow arrival order. `onError?: (error) => void | Promise<void>` observes data-source failures. Synchronous throws and rejected Promises from the observer are contained and do not alter poll state. `maxVoters?: number` limits retained voter details; finite values are rounded down and clamped to zero, while an omitted or non-finite value uses `50`.

```js
const poll = createPollPlugin({
  dataSource: {
    async load({ pollId, signal }) {
      return api.getPollResults(pollId, { signal })
    },
    async vote({ pollId, optionIds, revision, signal }) {
      return api.submitPollVote(pollId, { optionIds, revision }, { signal })
    },
    subscribe({ pollId, signal, onUpdate, onError }) {
      const connection = api.subscribeToPoll(pollId, { onUpdate, onError })
      signal.addEventListener('abort', () => connection.close(), { once: true })
      return () => connection.close()
    },
  },
  compareRevisions: (next, current) => Number(next) - Number(current),
  onError(error) {
    console.error('Poll data source failed', error)
  },
})
```

`load` provides the initial authoritative snapshot. `vote` submits the complete current selection and returns the new authoritative snapshot. `subscribe` sends snapshots through `onUpdate`. Call `onError` for connection errors and return an idempotent cleanup function. When the block is removed or the editor is destroyed, the plugin aborts the signal and the block's editing and voting controls stop responding.

An accepted subscription snapshot supersedes the initial load. An equal revision or one rejected by `compareRevisions` leaves the initial load eligible to finish. When comparing two different revision strings, return a finite number synchronously. A positive value marks the next revision as newer. If another snapshot is accepted during comparison, that snapshot stays current.

## Capabilities

Question and option editing; result visibility; option ordering; local voting; cancellable load/vote; live subscriptions; revision ordering; voter summaries; duplicate-submission protection and deterministic cleanup.

Question and option fields support persistent inline widgets. Result labels retain the option's allowed author formatting and show each widget's current readable label. Native option edits, widget updates and Undo/Redo refresh that presentation without adding duplicate widget instances or a separate document action. Replacing runtime results keeps the authored fields and their active selection.

Sort orders options by their visible labels, including the text of registered inline widgets. Sorting preserves option IDs and formatting and can be undone in one step.

Deleting a visually empty Poll option with Backspace treats markup-only content (such as `<br>` or an empty formatting mark) as empty, while retaining the required minimum of two options.

## Undo, lifecycle, and styles

Native input in registered editable fields and data changes through `context.updateData()` or `context.commitDomMutation()` enter the editor's canonical transaction pipeline. One completed document edit is one undo/redo step; view-only controls do not create history. The editor reference-counts the plugin's declared stylesheet URLs. Removing a block calls its cleanup hook; removing the editor calls `destroy()` for every remaining block and then releases shared plugin resources.

Do not remove the editor holder without first calling `editor.destroy()`.

## Document output

Use the matching renderer from `@shelamkoff/rector/renderer/renderers/poll`. The VitePress guide documents configuration, commands and history, extension contracts, the current document format, styling, security, and lifecycle in a sequential form.

## Runtime updates and configuration ownership

The factory captures `dataSource.load`, `vote` and optional `subscribe` once, including prototype or non-enumerable accessors. Each captured method keeps its original receiver; service state remains application-owned and mutable. Later method replacement does not change the definition. The async plugin loader captures these methods before importing the plugin.

Live results, selection for voting, loading and localized service errors update runtime controls without replacing the authored question and option fields. Live results keep a pending choice available for submission or retry. Local, backward and cross-block text ranges therefore remain available for the next edit or conversion. These remote updates do not enter author JSON or Undo history. A configured remote source requires a non-empty `pollId` for submission; missing identity reports an error instead of recording a local vote. Voting without a configured source remains one undoable author-data change.
