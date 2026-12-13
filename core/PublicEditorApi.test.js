import test from 'node:test'
import assert from 'node:assert/strict'
import { EditorBlocksApi, EditorHandle } from './PublicEditorApi.js'
import { DocumentRuntime } from './DocumentRuntime.js'
import { InteractionState } from './InteractionState.js'
import { EditorViewModel } from './EditorViewModel.js'
import { createVersionedDataSchema } from '../shared/versionedDataSchema.js'

function setup({ revision } = {}) {
  const schema = createVersionedDataSchema({ currentVersion: 1, createDefault: () => ({ text: '' }), normalize: data => ({ text: data.text }) })
  const definition = { type: 'paragraph', schema }
  const block = { id: 'a', type: 'paragraph', dataVersion: 1, data: { text: 'A' } }
  if (revision !== undefined) block.revision = revision
  const runtime = new DocumentRuntime({
    registry: { defaultBlockType: 'paragraph', hasBlock: type => type === 'paragraph', getBlockDefinition: type => type === 'paragraph' ? definition : undefined },
    data: { version: '2.0.0', blocks: [block] },
  })
  const controls = []
  const view = {
    insert(type, data, index, authority, options) {
      return runtime.insert(type, data, index, options, authority)
    },
    setCurrent: value => controls.push(['current', value]),
    select: value => controls.push(['select', value]),
    clearSelection: () => controls.push(['clear']),
    focus() {
      controls.push(['focus'])
      return true
    },
    reconcileInteraction() {},
  }
  let destroyed = false
  const api = new EditorBlocksApi({ runtime, view, isDestroyed: () => destroyed })
  const handle = new EditorHandle({ runtime, view, blocks: api,
    destroy() { if (!destroyed) { controls.push(['destroy']); destroyed = true; runtime.destroy() } },
    isDestroyed: () => destroyed,
  })
  return { runtime, api, handle, controls, view }
}

for (const producerRevision of [undefined, 'upstream-v7']) {
  test(`nested public update restoring the original content preserves Redo (${producerRevision ?? 'no producer revision'})`, () => {
    const { runtime, api, handle } = setup({ revision: producerRevision })
    try {
      assert.equal(api.get('a').revision, producerRevision)
      api.update('a', () => ({ data: { text: 'Real change' } }))
      assert.equal(api.get('a').revision, undefined)
      assert.equal(handle.undo(), true)
      const revision = runtime.revision
      const generation = runtime.generation

      api.update('a', original => {
        api.update('a', () => ({ data: { text: 'Temporary' } }))
        return { data: original.data }
      })

      assert.equal(api.get('a').data.text, 'A')
      assert.equal(api.get('a').revision, producerRevision)
      assert.equal(runtime.revision, revision)
      assert.equal(runtime.generation, generation)
      assert.equal(handle.canUndo, false)
      assert.equal(handle.canRedo, true)
      assert.equal(handle.redo(), true)
      assert.equal(api.get('a').data.text, 'Real change')
      assert.equal(api.get('a').revision, undefined)
    } finally {
      handle.destroy()
    }
  })
}

test('a nested content round trip keeps the producer revision when another block changes', () => {
  const { runtime, api, handle } = setup({ revision: 'upstream-v7' })
  try {
    const sibling = api.insert({ type: 'paragraph', data: { text: 'Before' } })
    const before = handle.save().blocks
    const revision = runtime.revision

    api.update('a', original => {
      api.update('a', () => ({ data: { text: 'Temporary' } }))
      api.update(sibling, () => ({ data: { text: 'After' } }))
      return { data: original.data }
    })

    assert.equal(runtime.revision, revision + 1)
    assert.equal(api.get('a').revision, 'upstream-v7')
    const after = [before[0], { ...before[1], data: { text: 'After' } }]
    assert.deepEqual(handle.save().blocks, after)
    assert.equal(handle.undo(), true)
    assert.deepEqual(handle.save().blocks, before)
    assert.equal(handle.redo(), true)
    assert.deepEqual(handle.save().blocks, after)
  } finally {
    handle.destroy()
  }
})

test('a document replacement uses only the replacement producer revision during nested updates', () => {
  const { runtime, api, handle } = setup({ revision: 'upstream-v7' })
  try {
    const before = handle.save().blocks
    const replacement = { ...before[0], revision: 'upstream-v8' }

    runtime.interact('replace and edit', () => {
      api.update('a', () => ({ data: { text: 'Old draft' } }))
      handle.render({ version: '2.0.0', blocks: [replacement] })
      api.update('a', original => {
        api.update('a', () => ({ data: { text: 'New draft' } }))
        return { data: original.data }
      })
    })

    assert.deepEqual(handle.save().blocks, [replacement])
    assert.equal(handle.undo(), true)
    assert.deepEqual(handle.save().blocks, before)
    assert.equal(handle.redo(), true)
    assert.deepEqual(handle.save().blocks, [replacement])
  } finally {
    handle.destroy()
  }
})

test('public insert captures supported fields once under preparation before dispatch', () => {
  const { runtime, api } = setup()
  let producers = 0
  const reads = []
  const input = Object.fromEntries(['type', 'data', 'tunes', 'inline'].map(key => [key, undefined]))
  for (const key of Object.keys(input)) Object.defineProperty(input, key, {
    get() {
      reads.push(key)
      assert.throws(() => runtime.update('a', () => { producers++; return {} }), /prepar/)
      return key === 'type' ? 'paragraph' : key === 'data' ? { text: 'Inserted' } : undefined
    },
  })
  Object.defineProperty(input, 'unrelated', { get() { throw new Error('Unrelated property observed') } })
  const id = api.insert(input)
  assert.deepEqual(reads, ['type', 'data', 'tunes', 'inline'])
  assert.equal(producers, 0)
  assert.equal(runtime.get(id).data.text, 'Inserted')
  runtime.destroy()
})

test('public controls reject protected dispatch before view and teardown effects', () => {
  const { runtime, api, handle, controls } = setup()
  runtime.prepareExtensionValue(() => {
    for (const operation of [
      () => api.setCurrent('a'), () => api.select(['a']), () => api.clearSelection(),
      () => api.focus('a'), () => handle.focus(), () => handle.destroy(),
    ]) assert.throws(operation, /prepar/)
    assert.equal(handle.isReady, true)
  })
  assert.deepEqual(controls, [])
  handle.focus()
  handle.destroy()
  handle.destroy()
  assert.deepEqual(controls, [['focus'], ['destroy']])
})

test('caught public insert pre-dispatch rejection preserves an ordinary outer draft', () => {
  const { runtime, api } = setup()
  runtime.interact('outer', () => {
    runtime.update('a', () => ({ data: { text: 'Kept' } }))
    assert.throws(() => api.insert({ type: 'paragraph', data: { invalid: undefined } }), /non-JSON/)
  })
  assert.equal(runtime.get('a').data.text, 'Kept')
  assert.equal(runtime.canUndo, true)
  runtime.undo()
  assert.equal(runtime.get('a').data.text, 'A')
  runtime.destroy()
})

test('caught insertion preparation failure after dispatch poisons the outer draft', () => {
  const { runtime, api } = setup()
  assert.throws(() => runtime.interact('outer', () => {
    runtime.update('a', () => ({ data: { text: 'Rolled back' } }))
    try { api.insert({ type: 'missing' }) } catch {}
  }), /Unknown block/)
  assert.equal(runtime.get('a').data.text, 'A')
  assert.equal(runtime.canUndo, false)
  runtime.destroy()
})


test('public block selection iterable cannot destroy editor during input capture', () => {
  const { api, handle, controls } = setup()
  const ids = {
    *[Symbol.iterator]() {
      handle.destroy()
      yield 'a'
    },
  }
  assert.throws(() => api.select(ids), /prepar|destroy/i,
    'iterating external IDs destroyed the editor before selection dispatch')
  assert.equal(handle.isReady, true, 'invalid control reentry destroyed a healthy editor')
  assert.deepEqual(controls, [], 'selection reached the view after ownership was revoked')
  handle.destroy()
})

test('public block selection iterable cannot replace canonical document during input capture', () => {
  const { api, runtime, handle, controls } = setup()
  const before = runtime.save().blocks
  const ids = {
    *[Symbol.iterator]() {
      runtime.clear()
      yield 'a'
    },
  }
  assert.throws(() => api.select(ids), /prepar/i,
    'a control input iterator replaced the document outside a protected preparation')
  assert.deepEqual(runtime.save().blocks, before,
    'failed selected-ID capture changed committed content')
  assert.deepEqual(controls, [], 'failed selection capture touched the view')
  handle.destroy()
})

test('public block selection snapshots ordinary iterable IDs without borrowing the source array', () => {
  const { api, handle, controls } = setup()
  const selected = ['a']
  api.select(selected)
  selected[0] = 'mutated'
  assert.deepEqual(controls, [['select', ['a']]])
  handle.destroy()
})

test('public focus target getter is read once before dispatch', () => {
  const { api, handle, controls, view } = setup()
  let reads = 0
  const seen = []
  view.focus = (_id, target) => {
    // Real view focus passes the target into both plugin and logical caret
    // operations. Both must receive the same author-supplied field identity.
    seen.push(target.fieldKey, target.fieldKey)
    return true
  }
  const target = {
    get fieldKey() { return ++reads === 1 ? 'title' : 'caption' },
    offset: 'end',
  }
  assert.equal(api.focus('a', target), true)
  assert.equal(reads, 1, 'one public focus sampled a mutable target getter more than once')
  assert.deepEqual(seen, ['title', 'title'])
  assert.deepEqual(controls, [])
  handle.destroy()
})

test('public focus target cannot destroy editor while preparing its field selection', () => {
  const { api, handle, controls, view } = setup()
  view.focus = (_id, target) => {
    const field = target.fieldKey
    controls.push(['focus', field])
    return true
  }
  const target = {
    get fieldKey() {
      handle.destroy()
      return 'text'
    },
    offset: 0,
  }
  assert.throws(() => api.focus('a', target), /prepar|destroy/i)
  assert.equal(handle.isReady, true, 'a focus option accessor destroyed its editor before focus')
  assert.deepEqual(controls, [], 'retired focus was still applied')
  handle.destroy()
})

test('public focus without a target remains supported', () => {
  const { api, handle, controls } = setup()
  assert.equal(api.focus('a'), true)
  assert.deepEqual(controls, [['focus']])
  handle.destroy()
})

test('public focus honors a field and its caret exposed by class accessors', () => {
  const { api, handle, view } = setup()
  const reads = []
  class CaptionTarget {
    get fieldKey() { reads.push('fieldKey'); return 'caption' }
    get offset() { reads.push('offset'); return 'end' }
  }
  view.focus = (id, target) => {
    assert.equal(id, 'a')
    assert.equal(target.fieldKey, 'caption')
    assert.equal(target.offset, 'end')
    return true
  }

  try {
    assert.equal(api.focus('a', new CaptionTarget()), true)
    assert.deepEqual(reads, ['fieldKey', 'offset'])
  } finally {
    handle.destroy()
  }
})


test('public conversion target getter cannot mutate a building transaction', () => {
  const { api, runtime, handle, view } = setup()
  view.convert = (id, target, authority) => runtime.convert(id, target, authority)
  let reads = 0, mutations = 0
  const target = {
    get type() {
      reads++
      assert.throws(() => runtime.update('a', () => {
        mutations++
        return { data: { text: 'Unwanted nested update' } }
      }, 'host'), /prepar/i, 'a conversion getter ran nested model commands while a draft was building')
      return 'paragraph'
    },
    toolboxItemId: undefined,
  }
  const record = api.convert('a', target)
  assert.equal(reads, 1)
  assert.equal(mutations, 0)
  assert.equal(record.data.text, 'A')
  assert.equal(runtime.get('a').data.text, 'A')
  assert.equal(runtime.canUndo, false)
  handle.destroy()
})

test('public conversion target getter cannot destroy editor during draft planning', () => {
  const { api, runtime, handle, view } = setup()
  view.convert = (id, target, authority) => runtime.convert(id, target, authority)
  const target = {
    get type() {
      handle.destroy()
      return 'paragraph'
    },
  }
  assert.throws(() => api.convert('a', target), /prepar|destroy/i)
  assert.equal(handle.isReady, true, 'conversion getter destroyed editor during protected capture')
  assert.equal(runtime.get('a').data.text, 'A')
  handle.destroy()
})

test('public conversion snapshots ordinary target fields while retaining optional undefined', () => {
  const { api, runtime, handle, view } = setup()
  const target = { type: 'paragraph', toolboxItemId: undefined }
  view.convert = (id, captured, authority) => {
    target.type = 'other'
    target.toolboxItemId = 'later'
    assert.deepEqual(captured, { type: 'paragraph', toolboxItemId: undefined })
    return runtime.convert(id, captured, authority)
  }
  const result = api.convert('a', target)
  assert.equal(result.type, 'paragraph')
  assert.equal(result.data.text, 'A')
  assert.equal(runtime.canUndo, false)
  handle.destroy()
})

test('public conversion accepts the type exposed by a class accessor', () => {
  const { api, runtime, handle, view } = setup()
  let reads = 0
  class ParagraphTarget {
    get type() { reads++; return 'paragraph' }
  }
  view.convert = (id, target, authority) => runtime.convert(id, target, authority)

  try {
    const result = api.convert('a', new ParagraphTarget())
    assert.equal(result.type, 'paragraph')
    assert.equal(result.data.text, 'A')
    assert.equal(reads, 1)
    assert.equal(handle.canUndo, false)
  } finally {
    handle.destroy()
  }
})

test('public iterator refuses stale reads after editor teardown', () => {
  const { api, handle } = setup()
  api.insert({ type: 'paragraph', data: { text: 'B' } }, 1)
  const iterator = api[Symbol.iterator]()
  assert.equal(iterator.next().value.id, 'a')
  handle.destroy()

  assert.throws(
    () => iterator.next(),
    /Editor is destroyed/,
    'a retained iterator must not expose another block after its editor is destroyed',
  )
})

test('public iterator checks teardown on completion after its final yielded block', () => {
  const { api, handle } = setup()
  const iterator = api[Symbol.iterator]()
  assert.equal(iterator.next().value.id, 'a')
  handle.destroy()

  assert.throws(
    () => iterator.next(),
    /Editor is destroyed/,
    'finishing a previously live iterator must observe terminal editor ownership',
  )
})

test('public block iterator still returns independent snapshots while editor is live', () => {
  const { api, handle } = setup()
  api.insert({ type: 'paragraph', data: { text: 'B' } }, 1)
  const blocks = [...api]
  assert.deepEqual(blocks.map(block => block.data.text), ['A', 'B'])
  blocks[0].data.text = 'changed only in caller snapshot'
  assert.equal(api.get('a').data.text, 'A')
  handle.destroy()
})
function publicInsertCurrentHarness(reentrantSelection = false) {
  const records = [
    { id: 'a', type: 'paragraph', dataVersion: 1, data: { text: 'Existing' } },
  ]
  let interaction
  let sequence = 0
  const runtime = {
    generation: 1,
    health: 'ready',
    list: () => records,
    ids: () => records.map(record => record.id),
    has: id => records.some(record => record.id === id),
    get: id => records.find(record => record.id === id),
    assertCommandAuthority: authority => assert.equal(authority, 'host'),
    prepareExtensionValue: operation => operation(),
    insert(type, data, index, options, authority) {
      assert.equal(authority, 'host')
      const id = 'inserted-' + (++sequence)
      const record = {
        id, type, dataVersion: 1, data,
        ...(options.tunes === undefined ? {} : { tunes: options.tunes }),
        ...(options.inline === undefined ? {} : { inline: options.inline }),
      }
      records.splice(index ?? records.length, 0, record)
      if (reentrantSelection) {
        // Model the editor's synchronous post-commit observer: the author
        // explicitly reclaims the existing block before insert() returns.
        interaction.setCurrent('a')
      }
      return id
    },
  }
  const reconciler = { getElement: () => null, focus: () => true }
  interaction = new InteractionState({ runtime, reconciler })
  const view = new EditorViewModel({
    runtime, reconciler, interaction,
    selection: { capture: () => null },
  })
  const api = new EditorBlocksApi({ runtime, view })
  return { api, runtime, view }
}

test('public insert preserves a newer current-block decision made during its commit', () => {
  const { api, runtime, view } = publicInsertCurrentHarness(true)
  const id = api.insert({
    type: 'paragraph',
    data: { text: 'New' },
    tunes: { textAlign: 'right' },
  })
  assert.equal(id, 'inserted-1')
  assert.equal(runtime.get(id).data.text, 'New')
  assert.equal(runtime.get(id).tunes.textAlign, 'right')
  assert.equal(view.currentId, 'a',
    'public insert reclaimed focus after a newer explicit author selection')
})

test('public insert selects its inserted block when no later author decision exists', () => {
  const { api, view } = publicInsertCurrentHarness()
  const id = api.insert({ type: 'paragraph', data: { text: 'New' } })
  assert.equal(view.currentId, id)
})

// Exercise the actual runtime, view and interaction state through the public
// handle. Only DOM reconciliation/focus and composition lifetime are ports.
function integratedPublicApi(t, { onChange, selection } = {}) {
  const schema = createVersionedDataSchema({ currentVersion: 1,
    createDefault: () => ({ text: '' }), normalize: data => ({ text: data.text }) })
  const definition = { type: 'paragraph', schema }
  const makeBlock = (id, text) => ({ id, type: 'paragraph', dataVersion: 1, data: { text } })
  const blocks = [makeBlock('a', 'A'), makeBlock('b', 'B'), makeBlock('c', 'C')]
  let serial = 0, destroyed = false
  const runtime = new DocumentRuntime({
    registry: { defaultBlockType: 'paragraph', hasBlock: type => type === 'paragraph',
      getBlockDefinition: type => type === 'paragraph' ? definition : undefined },
    data: { version: '2.0.0', blocks }, createId: () => `fresh-${++serial}`,
    selection: selection && {
      ...selection,
      get interactionVersion() { return interaction.explicitCurrentVersion },
    },
    onCommit: event => interaction.reconcile({ changes: event.changes }),
  })
  const reconciler = { getElement: () => null, focus: () => false }
  const interaction = new InteractionState({ runtime, reconciler, onChange })
  const view = new EditorViewModel({ runtime, reconciler, interaction, selection: {} })
  const api = new EditorBlocksApi({ runtime, view, isDestroyed: () => destroyed })
  const editor = new EditorHandle({ runtime, view, blocks: api,
    isDestroyed: () => destroyed, setReadOnly: value => runtime.setReadOnly(value),
    destroy() { destroyed = true; runtime.destroy() },
  })
  t.after(() => editor.destroy())
  return { editor, api, blocks, makeBlock }
}

test('read-only public handle preserves host authoring and its history while denying interaction replay', t => {
  const { editor, api, blocks, makeBlock } = integratedPublicApi(t)
  editor.setReadOnly(true)
  assert.equal(editor.readOnly, true)
  const id = api.insert({ type: 'paragraph', data: { text: 'Host inserted' } }, 1)
  assert.deepEqual(editor.save().blocks, [blocks[0], makeBlock(id, 'Host inserted'), blocks[1], blocks[2]])
  api.move('c', 0)
  api.update('a', current => ({ data: { text: current.data.text + ' updated' } }))
  api.remove('b')
  const after = [blocks[2], makeBlock('a', 'A updated'), makeBlock(id, 'Host inserted')]
  assert.deepEqual(editor.save().blocks, after)
  assert.equal(editor.canUndo, false)
  assert.equal(editor.canRedo, false)
  assert.throws(() => editor.undo(), /read-only/)
  assert.throws(() => editor.redo(), /read-only/)
  assert.deepEqual(editor.save().blocks, after)
  editor.setReadOnly(false)
  assert.equal(editor.canUndo, true)
  for (let i = 0; i < 4; i++) assert.equal(editor.undo(), true)
  assert.deepEqual(editor.save().blocks, blocks)
  assert.equal(editor.canUndo, false)
  assert.equal(editor.canRedo, true)
  for (let i = 0; i < 4; i++) assert.equal(editor.redo(), true)
  assert.deepEqual(editor.save().blocks, after)
  assert.equal(editor.canRedo, false)
})

test('switching modes retires queued Undo and Redo caret writes even if the native range survives', async t => {
  const point = { blockId: 'a', fieldKey: 'text', offset: 1 }
  const bookmark = { anchor: point, focus: point }
  const writes = []
  const { editor, api } = integratedPublicApi(t, { selection: {
    capture: () => bookmark,
    restore(value) { writes.push(value); return true },
  } })
  api.update('a', () => ({ data: { text: 'Edited' } }))
  assert.equal(editor.undo(), true)
  assert.deepEqual(writes, [bookmark])
  editor.setReadOnly(true)
  await Promise.resolve()
  assert.deepEqual(writes, [bookmark], 'Undo wrote a caret into the read-only editor')
  assert.equal(api.get('a').data.text, 'A')
  editor.setReadOnly(false)
  assert.equal(editor.redo(), true)
  assert.deepEqual(writes, [bookmark, bookmark])
  editor.setReadOnly(true)
  editor.setReadOnly(false)
  await Promise.resolve()
  assert.deepEqual(writes, [bookmark, bookmark], 'Redo reclaimed the caret after the mode round trip')
  assert.equal(api.get('a').data.text, 'Edited')
  assert.deepEqual([editor.canUndo, editor.canRedo], [true, false])
})

test('a new block selection supersedes pending history restores even when the native range is unchanged', async t => {
  const bookmark = {
    anchor: { blockId: 'a', fieldKey: 'text', offset: 0 },
    focus: { blockId: 'c', fieldKey: 'text', offset: 1 },
  }
  const writes = []
  const { editor, api } = integratedPublicApi(t, { selection: {
    capture: () => bookmark,
    restore(value) { writes.push(value); return true },
  } })
  api.update('b', () => ({ data: { text: 'Edited' } }))
  assert.equal(editor.undo(), true)
  api.select(['c'])
  await Promise.resolve()
  assert.deepEqual(api.selectedIds(), ['c'])
  assert.deepEqual(writes, [bookmark], 'Undo reapplied its earlier cross-block selection')
  assert.equal(editor.redo(), true)
  api.clearSelection()
  await Promise.resolve()
  assert.deepEqual(api.selectedIds(), [])
  assert.deepEqual(writes, [bookmark, bookmark], 'Redo reapplied a selection the host cleared')
})

test('an update cannot overwrite a replacement document that reuses its block ID and type', t => {
  const { editor, api, blocks, makeBlock } = integratedPublicApi(t)
  const replacement = { version: '2.0.0', blocks: [makeBlock('a', 'Replacement')] }
  assert.throws(() => api.update('a', current => {
    api.remove('a')
    editor.render(replacement)
    return { data: { text: current.data.text + ' stale' } }
  }), /target changed during its producer/)
  assert.deepEqual(editor.save().blocks, blocks)
  assert.equal(editor.canUndo, false)
  editor.render(replacement)
  api.update('a', current => ({ data: { text: current.data.text + ' edited' } }))
  assert.equal(api.get('a').data.text, 'Replacement edited')
  editor.undo()
  assert.deepEqual(editor.save().blocks, replacement.blocks)
})

test('a caught nested failure prevents another producer from running against the rejected draft', t => {
  const { editor, api, blocks } = integratedPublicApi(t)
  api.update('c', () => ({ data: { text: 'Saved' } }))
  editor.undo()
  const failures = []
  let ran = false
  try {
    api.update('a', () => {
      try { api.update('b', () => { throw false }) } catch (error) { failures.push(error) }
      try {
        api.update('c', () => {
          ran = true
          return { data: { text: 'Discard' } }
        })
      } catch (error) { failures.push(error) }
      return { data: { text: 'Discard outer' } }
    })
  } catch (error) { failures.push(error) }
  assert.equal(ran, false)
  assert.deepEqual(failures, [false, false, false])
  assert.deepEqual(editor.save().blocks, blocks)
  assert.equal(editor.redo(), true)
  assert.equal(api.get('c').data.text, 'Saved')
})

test('a nested removal cannot change the current block or notify observers before commit', t => {
  const events = []
  const { editor, api, blocks } = integratedPublicApi(t, { onChange: ({ currentId }) => events.push(currentId) })
  let during
  const stop = new Error('Cancel the outer edit')
  assert.throws(() => api.update('c', () => {
    api.remove('a')
    during = [api.currentId, api.at(0).id]
    throw stop
  }), error => error === stop)
  assert.deepEqual(during, ['a', 'a'])
  assert.deepEqual(editor.save().blocks, blocks)
  assert.equal(api.currentId, 'a')
  assert.deepEqual(events, [])
  assert.equal(editor.canUndo, false)
  api.remove('a')
  assert.equal(api.currentId, 'b')
  assert.deepEqual(events, ['b'])
})

test('removing the current middle block publishes only its surviving neighbor, including on Redo', t => {
  const events = []
  const { editor, api } = integratedPublicApi(t, { onChange: ({ currentId }) => events.push(currentId) })
  api.setCurrent('b')
  api.remove('b')
  assert.equal(api.currentId, 'c')
  assert.deepEqual(events, ['b', 'c'])

  assert.equal(editor.undo(), true)
  api.setCurrent('b')
  assert.equal(editor.redo(), true)
  assert.equal(api.currentId, 'c')
  assert.deepEqual(events, ['b', 'c', 'b', 'c'])
})

test('editing another block in the same action keeps the neighbor of the removed current block', t => {
  const { editor, api, blocks } = integratedPublicApi(t)
  api.setCurrent('b')
  api.update('a', () => {
    api.remove('b')
    assert.equal(api.currentId, 'b')
    return { data: { text: 'Updated A' } }
  })
  assert.equal(api.currentId, 'c')
  assert.deepEqual(api.list().map(block => block.data.text), ['Updated A', 'C'])
  assert.equal(editor.undo(), true)
  assert.deepEqual(editor.save().blocks, blocks)
  assert.equal(editor.canUndo, false)
  api.setCurrent('b')
  assert.equal(editor.redo(), true)
  assert.equal(api.currentId, 'c')
})

test('removing the current block and its predecessor together keeps the next survivor on Redo', t => {
  const events = []
  const { editor, api } = integratedPublicApi(t, { onChange: ({ currentId }) => events.push(currentId) })
  const last = api.insert({ type: 'paragraph', data: { text: 'D' } })
  api.setCurrent('c')
  api.update('a', () => {
    api.remove('c')
    api.remove('b')
    return {}
  })
  assert.equal(api.currentId, last)
  assert.deepEqual(api.list().map(block => block.data.text), ['A', 'D'])
  assert.equal(editor.undo(), true)
  assert.deepEqual(api.list().map(block => block.data.text), ['A', 'B', 'C', 'D'])
  api.setCurrent('c')
  assert.equal(editor.redo(), true)
  assert.equal(api.currentId, last)
  assert.deepEqual(events, [last, 'c', last, 'c', last])
})

test('selection observers receive reordered and removed block IDs through edits and history', t => {
  const events = []
  const { editor, api } = integratedPublicApi(t, { onChange: ({ selectedIds }) => events.push(selectedIds) })
  api.select(['c', 'a', 'c'])
  api.move('c', 0)
  assert.equal(editor.undo(), true)
  assert.equal(editor.redo(), true)
  api.move('b', 0)
  api.remove('c')
  api.clearSelection()
  assert.deepEqual(events, [
    ['a', 'c'], ['c', 'a'], ['a', 'c'], ['c', 'a'], ['a'], [],
  ])
})

test('public structural edits reconcile current and selected block identities across document replacements and history', t => {
  const { editor, api, blocks, makeBlock } = integratedPublicApi(t)
  assert.equal(editor.blocks, api)
  assert.equal(api.count, 3)
  assert.equal(api.currentId, 'a')
  api.setCurrent('b')
  api.select(['c', 'a', 'c'])
  const selected = api.selectedIds()
  assert.deepEqual(selected, ['a', 'c'])
  assert.equal(Object.isFrozen(selected), true)
  api.move('c', 0)
  const moved = [blocks[2], blocks[0], blocks[1]]
  assert.deepEqual(api.list().map(block => block.id), ['c', 'a', 'b'])
  assert.equal(api.at(0).id, 'c')
  assert.equal(api.indexOf('b'), 2)
  assert.deepEqual(api.selectedIds(), ['c', 'a'])
  assert.deepEqual(selected, ['a', 'c'])
  api.clearSelection()
  assert.deepEqual(api.selectedIds(), [])
  api.select(['b', 'c'])
  const replacement = [makeBlock('b', 'Replacement B'), makeBlock('a', 'Replacement A')]
  editor.render({ version: '2.0.0', blocks: replacement })
  assert.deepEqual(editor.save().blocks, replacement)
  assert.equal(api.currentId, 'b')
  assert.deepEqual(api.selectedIds(), [], 'render revokes selection even when the IDs survive')
  api.select(['a'])
  assert.equal(editor.undo(), true)
  assert.deepEqual(editor.save().blocks, moved)
  assert.deepEqual(api.selectedIds(), [])
  api.select(['b'])
  assert.equal(editor.redo(), true)
  assert.deepEqual(editor.save().blocks, replacement)
  assert.deepEqual(api.selectedIds(), [])
  api.select(['b'])
  editor.clear()
  assert.equal(api.count, 1)
  const fresh = api.at(0)
  assert.notEqual(fresh.id, 'a')
  assert.notEqual(fresh.id, 'b')
  assert.deepEqual(fresh.data, { text: '' })
  assert.equal(api.currentId, fresh.id)
  assert.deepEqual(api.selectedIds(), [])
  assert.equal(editor.undo(), true)
  assert.deepEqual(editor.save().blocks, replacement)
  assert.equal(api.currentId, 'b')
  assert.equal(editor.redo(), true)
  assert.equal(api.currentId, fresh.id)
  assert.deepEqual(api.at(0).data, { text: '' })
})

test('all retained public read and command ports reject after destruction before invoking caller code', t => {
  const { editor, api } = integratedPublicApi(t)
  let reads = 0
  const input = { get type() { reads++; return 'paragraph' } }
  const producer = () => { reads++; return {} }
  const ids = { *[Symbol.iterator]() { reads++; yield 'a' } }
  const target = { get type() { reads++; return 'paragraph' }, get fieldKey() { reads++; return 'text' } }
  assert.equal(editor.isReady, true)
  assert.equal(editor.destroy(), undefined)
  assert.equal(editor.destroy(), undefined)
  assert.equal(editor.isReady, false)
  for (const [name, operation] of [
    ['blocks', () => editor.blocks], ['canUndo', () => editor.canUndo], ['canRedo', () => editor.canRedo],
    ['readOnly', () => editor.readOnly], ['save', () => editor.save()], ['render', () => editor.render({})],
    ['clear', () => editor.clear()], ['undo', () => editor.undo()], ['redo', () => editor.redo()],
    ['focus', () => editor.focus()], ['setReadOnly', () => editor.setReadOnly(true)],
    ['insertInlinePlugin', () => editor.insertInlinePlugin('mention', {})], ['on', () => editor.on('document:changed', () => {})],
    ['count', () => api.count], ['currentId', () => api.currentId], ['get', () => api.get('a')],
    ['at', () => api.at(0)], ['list', () => api.list()], ['indexOf', () => api.indexOf('a')],
    ['selectedIds', () => api.selectedIds()], ['setCurrent', () => api.setCurrent('a')], ['select', () => api.select(ids)],
    ['clearSelection', () => api.clearSelection()], ['insert', () => api.insert(input)], ['update', () => api.update('a', producer)],
    ['remove', () => api.remove('a')], ['move', () => api.move('a', 1)], ['convert', () => api.convert('a', target)],
    ['block focus', () => api.focus('a', target)], ['iterate', () => [...api]],
  ]) assert.throws(operation, /destroyed/i, name)
  assert.equal(reads, 0)
})
