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
      blocks: [{ id: 'text', type: 'text', dataVersion: 1, data: { text: 'A' } }],
    },
  })
  try {
    const savedText = () => editor.save().blocks[0].data.text
    editor.blocks.update('text', () => ({ data: { text: 'B' } }))
    editor.blocks.update('text', () => ({ data: { text: 'C' } }))
    result.textContent = JSON.stringify({
      afterEdits: savedText(),
      undo: [editor.undo(), savedText()],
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
