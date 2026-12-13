import { test, make, equal, assert } from './harness.js'
import { createHeadingPlugin } from '../../../plugins/heading/index.js'

function mountHeading() {
  const block = { id: 'h', type: 'heading', dataVersion: 2, data: { text: 'Original', level: 2 } }
  return make([block], { plugins: [createHeadingPlugin()] })
}

test('a producer cannot overwrite its own nested heading variant conversion', () => {
  const editor = mountHeading()
  const events = []
  editor.on('transaction:committed', event => events.push(event.action))
  let converted, error
  try {
    editor.blocks.update('h', current => {
      converted = editor.blocks.convert('h', { type: 'heading', toolboxItemId: 'h3' }).data.level
      return { data: { ...current.data, text: 'Stale' } }
    })
  } catch (reason) { error = reason }
  equal(converted, 3)
  assert(/target changed during its producer/.test(error?.message), 'The stale update must be rejected')
  equal(editor.save().blocks[0].data, { text: 'Original', level: 2 })
  equal(events, [])
  equal(editor.canUndo, false)
})

test('an unchanged heading variant and nested data update share one undoable edit', () => {
  const editor = mountHeading()
  const before = editor.save().blocks
  editor.blocks.update('h', () => {
    editor.blocks.convert('h', { type: 'heading', toolboxItemId: 'h2' })
    editor.blocks.update('h', current => ({ data: { ...current.data, text: 'Updated' } }))
    return { tunes: { textAlign: 'right' } }
  })
  const after = [{ ...before[0], data: { text: 'Updated', level: 2 }, tunes: { textAlign: 'right' } }]
  equal(editor.save().blocks, after)
  equal(editor.undo(), true)
  equal(editor.save().blocks, before)
  equal(editor.canUndo, false)
  equal(editor.redo(), true)
  equal(editor.save().blocks, after)
})
