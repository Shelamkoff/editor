import { createEditor } from '../../index.js'
import { textBlock } from './text-block.js'

const matchMedia = window.matchMedia.bind(window)
window.matchMedia = query => query === '(prefers-reduced-motion: reduce)'
  ? { matches: false }
  : matchMedia(query)

const holder = document.getElementById('editor')
const result = document.getElementById('result')
const heights = { A: 20, B: 30, C: 40, D: 50, E: 60 }

try {
  const editor = createEditor({
    holder,
    plugins: [textBlock],
    injectStyles: false,
    blockInsertAnimationMs: 0,
    blockMoveAnimationMs: 0,
    data: {
      version: '2.0.0',
      blocks: Object.keys(heights).map(text => ({
        id: text.toLowerCase(), type: 'text', dataVersion: 1, data: { text },
      })),
    },
  })
  try {
    const container = holder.querySelector('.oe-blocks')
    for (const shell of container.children) shell.style.height = heights[shell.textContent] + 'px'
    const snapshot = () => ({
      document: editor.save().blocks.map(block => block.id),
      rendered: [...container.children].map(element => element.inert
        ? 'spacer:' + element.style.height
        : element.textContent),
      canUndo: editor.canUndo,
    })

    editor.blocks.update('a', () => {
      editor.blocks.remove('d')
      editor.blocks.remove('b')
      return {}
    })
    const afterRemoval = snapshot()
    const undone = editor.undo()
    result.textContent = JSON.stringify({ afterRemoval, undone, afterUndo: snapshot() })
  } finally { editor.destroy() }
} catch (error) {
  result.textContent = JSON.stringify({ fixtureError: String(error) })
}
