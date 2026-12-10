import test from 'node:test'
import assert from 'node:assert/strict'
import { HistoryStore } from './HistoryStore.js'

const block = (id, url, title = '', description = '') => ({
  id, type: 'linkPreview', dataVersion: 1,
  data: { url, title, description, template: 'notion' },
})

const changed = (before, after) => ({
  kind: 'block.update', id: before.id, before, after,
})

function record(id, before, after, origin = 'native-input', name = 'native-input') {
  return {
    id, origin, name, changes: [changed(before, after)],
    selectionBefore: { blockId: before.id, fieldKey: 'url', offset: 0 },
    selectionAfter: { blockId: after.id, fieldKey: 'url', offset: after.data.url.length },
    historyGroup: 'native:url:gesture',
  }
}
const continuation = (revision, blockId = 'a', fieldKey = 'url') => ({
  baseRevision: revision, blockId, fieldKey,
})

for (const selectionMode of ['distinct', 'omitted']) {
  test('async metadata preserves the complete authoring record through Undo/Redo (' + selectionMode + ')', () => {
    const history = new HistoryStore()
    const first = record(2, block('a', 'https://before.example'), block('a', 'https://after.example'))
    first.selectionBefore = { blockId: 'a', fieldKey: 'url', offset: 2 }
    first.selectionAfter = { blockId: 'a', fieldKey: 'url', offset: 7 }
    first.historyGroup = 'authoring-gesture'
    first.metadata = { source: 'original author', tags: ['keep'] }
    const second = record(3, block('a', 'https://after.example'),
      block('a', 'https://after.example', 'Fetched title'), 'external', 'block.update')
    second.selectionBefore = { blockId: 'a', fieldKey: 'title', offset: 1 }
    if (selectionMode === 'distinct') second.selectionAfter = { blockId: 'a', fieldKey: 'title', offset: 5 }
    else delete second.selectionAfter
    second.historyGroup = 'metadata-gesture'
    second.metadata = { source: 'completion' }

    // The full expected retained record comes from the authoring contract,
    // not from a production snapshot or a spread of the completion record.
    const expected = {
      id: 3, origin: 'native-input', name: 'native-input',
      changes: [{ kind: 'block.update', id: 'a',
        before: block('a', 'https://before.example'),
        after: block('a', 'https://after.example', 'Fetched title') }],
      selectionBefore: { blockId: 'a', fieldKey: 'url', offset: 2 },
      selectionAfter: selectionMode === 'distinct' ? { blockId: 'a', fieldKey: 'title', offset: 5 } : null,
      historyGroup: 'authoring-gesture',
      metadata: { source: 'original author', tags: ['keep'] },
    }
    const initial = structuredClone(first)
    history.push(first)
    const prepared = history.prepareRecord(second, { continuation: continuation(2) })
    assert.equal(prepared.coalesced, true)
    assert.deepEqual(prepared.history, { canUndo: true, canRedo: false })
    assert.equal(history.undoDepth, 1, 'preparing must not mutate the live history')
    assert.deepEqual(history.peekUndo(), initial)
    assert.equal(history.redoDepth, 0)

    // The preparation owns both the prior record and the completion input.
    first.changes[0].before.data.url = 'caller mutation'
    first.metadata.tags.push('caller mutation')
    second.changes[0].after.data.title = 'caller mutation'
    if (second.selectionAfter) second.selectionAfter.offset = 99
    prepared.commit()
    assert.equal(history.undoDepth, 1)
    assert.deepEqual(history.peekUndo(), expected)

    const undo = history.prepareReplay('undo')
    assert.deepEqual(undo.record, expected)
    assert.deepEqual(undo.history, { canUndo: false, canRedo: true })
    // Returned replay records are detached from the retained history.
    undo.record.changes[0].before.data.url = 'replay mutation'
    undo.record.metadata.tags.push('replay mutation')
    undo.commit()
    assert.equal(history.undoDepth, 0)
    assert.equal(history.redoDepth, 1)
    assert.deepEqual(history.peekRedo(), expected)
    assert.equal(history.prepareReplay('undo'), null)

    const redo = history.prepareReplay('redo')
    assert.deepEqual(redo.record, expected)
    assert.deepEqual(redo.history, { canUndo: true, canRedo: false })
    redo.commit()
    assert.equal(history.undoDepth, 1)
    assert.equal(history.redoDepth, 0)
    assert.deepEqual(history.peekUndo(), expected)
    assert.equal(history.prepareReplay('redo'), null)
  })
}

test('interleaved actions on another block prevent URL metadata history continuation', () => {
  const history = new HistoryStore()
  const before = block('a', 'https://before.example')
  const url = block('a', 'https://after.example')
  const otherBefore = block('b', 'https://unrelated.example')
  const otherAfter = block('b', 'https://unrelated.example', 'Host change')
  const fetched = block('a', 'https://after.example', 'Fetched title')
  history.push(record(2, before, url))
  history.push(record(3, otherBefore, otherAfter, 'external', 'block.update'))
  const prepared = history.prepareRecord(record(4, url, fetched, 'external', 'block.update'),
    { continuation: continuation(2) })
  assert.equal(prepared.coalesced, false)
  prepared.commit()
  assert.equal(history.undoDepth, 3)
  assert.equal(history.peekUndo().changes[0].before.id, 'a')
})

test('a no-op URL edit or metadata operation changing URL cannot merge', () => {
  const input = block('a', 'https://same.example')
  const changedTitle = block('a', 'https://same.example', 'Author title')
  const metadata = block('a', 'https://same.example', 'Fetched title')
  for (const [firstBefore, firstAfter, secondAfter] of [
    [input, changedTitle, metadata],
    [block('a', 'https://before.example'), input, block('a', 'https://other.example')],
  ]) {
    const h = new HistoryStore()
    h.push(record(2, firstBefore, firstAfter))
    const outcome = h.prepareRecord(record(3, firstAfter, secondAfter, 'external', 'block.update'),
      { continuation: continuation(2) })
    assert.equal(outcome.coalesced, false)
    outcome.commit()
    assert.equal(h.undoDepth, 2)
  }
})

test('history continuation cannot merge after Undo, or with wrong token, field or block', () => {
  const before = block('a', 'https://before.example')
  const url = block('a', 'https://after.example')
  const enriched = block('a', 'https://after.example', 'Fetched title')
  for (const token of [
    continuation(1), continuation(2, 'b'), continuation(2, 'title'),
  ]) {
    const h = new HistoryStore()
    h.push(record(2, before, url))
    const prepared = h.prepareRecord(record(3, url, enriched, 'external', 'block.update'),
      { continuation: token })
    assert.equal(prepared.coalesced, false)
    prepared.commit()
    assert.equal(h.undoDepth, 2)
  }
  const history = new HistoryStore()
  history.push(record(2, before, url))
  history.commitUndo()
  const newer = history.prepareRecord(record(4, url, enriched, 'external', 'block.update'),
    { continuation: continuation(2) })
  assert.equal(newer.coalesced, false)
})

test('a continuation closes the old native typing group', () => {
  const before = block('a', 'https://before.example')
  const url = block('a', 'https://after.example')
  const enriched = block('a', 'https://after.example', 'Fetched title')
  const typed = block('a', 'https://after.example/x', 'Fetched title')
  const h = new HistoryStore()
  h.push(record(2, before, url))
  h.prepareRecord(record(3, url, enriched, 'external', 'block.update'),
    { continuation: continuation(2) }).commit()
  const followup = h.prepareRecord(record(4, enriched, typed), { coalesce: true })
  assert.equal(followup.coalesced, false,
    'future native edits must not silently join an already completed async action')
  followup.commit()
  assert.equal(h.undoDepth, 2)
})


test('host-origin URL update cannot be coalesced with a later user-triggered metadata refresh', () => {
  const h = new HistoryStore()
  const before = block('a', 'https://old.example')
  const newUrl = block('a', 'https://host.example')
  const fetched = block('a', 'https://host.example', 'Refresh title')
  // A host changed the document; pressing Enter on that unchanged URL later
  // does not make the older host action part of the user's fetch gesture.
  h.push(record(2, before, newUrl, 'external', 'block.update'))
  const prepared = h.prepareRecord(record(3, newUrl, fetched, 'external', 'block.update'), {
    continuation: continuation(2),
  })
  assert.equal(prepared.coalesced, false,
    'an externally authored URL mutation was adopted into the metadata gesture')
  prepared.commit()
  assert.equal(h.undoDepth, 2)
  const replay = h.prepareReplay('undo')
  assert.deepEqual(replay.record.changes[0].before, newUrl)
  assert.deepEqual(replay.record.changes[0].after, fetched)
})

test('a plugin-authored URL action can be continued, unlike an unrelated host update', () => {
  const h = new HistoryStore()
  const before = block('a', 'https://old.example')
  const newUrl = block('a', 'https://plugin.example')
  const fetched = block('a', 'https://plugin.example', 'Fetched title')
  h.push(record(2, before, newUrl, 'plugin', 'block.update'))
  const prepared = h.prepareRecord(record(3, newUrl, fetched, 'plugin', 'block.update'), {
    continuation: continuation(2),
  })
  assert.equal(prepared.coalesced, true,
    'a genuine plugin URL authoring gesture lost its one-step history continuation')
  prepared.commit()
  assert.equal(h.undoDepth, 1)
  assert.deepEqual(h.peekUndo().changes[0].before, before)
  assert.deepEqual(h.peekUndo().changes[0].after, fetched)
})

test('URL metadata remains one Undo step when only JSON key order differs', () => {
  const history = new HistoryStore()
  const before = block('a', 'https://before.example')
  const authored = block('a', 'https://after.example')
  const reordered = {
    data: {
      template: authored.data.template,
      description: authored.data.description,
      title: authored.data.title,
      url: authored.data.url,
    },
    dataVersion: authored.dataVersion,
    type: authored.type,
    id: authored.id,
  }
  const enriched = block('a', 'https://after.example', 'Metadata title')

  history.push(record(2, before, authored))
  const prepared = history.prepareRecord(
    record(3, reordered, enriched, 'external', 'block.update'),
    { continuation: continuation(2) },
  )
  assert.equal(prepared.coalesced, true,
    'semantically equal snapshots with reordered object keys created a second Undo step')
  prepared.commit()
  assert.equal(history.undoDepth, 1)
  const undo = history.prepareReplay('undo')
  assert.deepEqual(undo.record.changes[0].before, before)
  assert.deepEqual(undo.record.changes[0].after, enriched)
})

test('URL metadata cannot absorb a different prior snapshot even when its URL matches', () => {
  const history = new HistoryStore()
  const before = block('a', 'https://before.example')
  const authored = block('a', 'https://after.example')
  const stale = block('a', 'https://after.example', '', 'changed separately')
  const enriched = block('a', 'https://after.example', 'Metadata title', 'changed separately')

  history.push(record(2, before, authored))
  const prepared = history.prepareRecord(
    record(3, stale, enriched, 'external', 'block.update'),
    { continuation: continuation(2) },
  )
  assert.equal(prepared.coalesced, false,
    'a semantic change unrelated to the URL was treated as the same historical revision')
  prepared.commit()
  assert.equal(history.undoDepth, 2)
})
