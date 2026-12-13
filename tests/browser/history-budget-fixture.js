import { createEditor } from '../../index.js'
import { textBlock } from './text-block.js'

const result = document.getElementById('result')
try {
  const editor = createEditor({
    holder: document.getElementById('editor'),
    plugins: [textBlock],
    injectStyles: false,
    historyMaxStack: 2,
    historyMaxBytes: 1,
    data: {
      version: '2.0.0',
      blocks: [
        { id: 'text', type: 'text', dataVersion: 1, data: { text: 'A' } },
        {
          id: 'other', type: 'text', dataVersion: 1, data: { text: 'Keep' }, revision: 'r1',
          inline: { unused: { type: 'unloaded', dataVersion: 9, data: { label: 'Saved' } } },
        },
      ],
    },
  })
  try {
    const savedText = () => editor.save().blocks[0].data.text
    editor.blocks.update('text', () => ({ data: { text: 'B' } }))
    editor.blocks.update('text', () => ({ data: { text: 'C' } }))
    const afterEdits = savedText()
    const undo = [editor.undo(), savedText()]
    const changes = []
    const stop = editor.on('transaction:committed', event => changes.push(event.name))
    editor.blocks.update('other', () => ({}))
    editor.blocks.update('other', () => ({ data: { text: 'Keep', ignored: true } }))
    stop()
    result.textContent = JSON.stringify({
      afterEdits,
      undo,
      equalUpdates: { changes, block: editor.save().blocks[1] },
      undoAtLimit: [editor.undo(), savedText()],
      redo: [editor.redo(), savedText()],
      redoAtEnd: [editor.redo(), savedText()],
    })
  } finally {
    editor.destroy()
  }
} catch (error) {
  result.textContent = JSON.stringify({ fixtureError: String(error) })
}
