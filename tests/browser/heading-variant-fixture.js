import { createEditor } from '../../index.js'
import { headingDataSchema } from '../../shared/blockSchemas/heading.js'
import { textBlock } from './text-block.js'

const heading = {
  ...textBlock,
  type: 'heading',
  schema: headingDataSchema,
  toolbox: [2, 3].map(level => ({
    id: 'h' + level,
    icon: '',
    label: { key: 'h' + level, fallback: 'Heading ' + level },
    configure: data => ({ ...data, level }),
  })),
}

const result = document.getElementById('result')
const editor = createEditor({
  holder: document.getElementById('editor'),
  plugins: [heading],
  injectStyles: false,
  data: {
    version: '2.0.0',
    blocks: [{ id: 'h', type: 'heading', dataVersion: 2, data: { text: 'Original', level: 2 } }],
  },
})

try {
  const events = []
  editor.on('transaction:committed', event => events.push(event.action))
  const state = () => {
    const { data, tunes } = editor.save().blocks[0]
    return { data, tunes, events: [...events], canUndo: editor.canUndo }
  }
  let converted, rejected = false
  try {
    editor.blocks.update('h', current => {
      converted = editor.blocks.convert('h', { type: 'heading', toolboxItemId: 'h3' }).data.level
      return { data: { ...current.data, text: 'Stale' } }
    })
  } catch (error) {
    rejected = /target changed during its producer/.test(error.message)
  }
  const afterAttempt = state()
  editor.blocks.update('h', () => {
    editor.blocks.convert('h', { type: 'heading', toolboxItemId: 'h2' })
    editor.blocks.update('h', current => ({ data: { ...current.data, text: 'Updated' } }))
    return { tunes: { textAlign: 'right' } }
  })
  result.textContent = JSON.stringify({
    converted, rejected, afterAttempt, edited: state(),
    undone: editor.undo(), restored: state(),
    redone: editor.redo(), replayed: state(),
  })
} catch (error) {
  result.textContent = JSON.stringify({ fixtureError: String(error) })
} finally {
  editor.destroy()
}
