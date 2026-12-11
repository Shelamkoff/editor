import { createEditor } from '../../index.js'
import { textBlock } from './text-block.js'

const block = {
  ...textBlock,
  setup({ ownerDocument }) {
    return {
      create({ text }) {
        const element = ownerDocument.createElement('textarea')
        element.value = text
        element.setAttribute('aria-label', text)
        return {
          element,
          editableFields: () => [{ key: 'text', mode: 'plain-text', element }],
          read: () => ({ text: element.value }),
          setReadOnly(readOnly) { element.readOnly = readOnly },
          destroy() {},
        }
      },
      destroy() {},
    }
  },
}

const holder = document.getElementById('editor')
const editor = createEditor({
  holder,
  plugins: [block],
  injectStyles: false,
  data: {
    version: '2.0.0',
    blocks: [{ id: 'a', text: 'First' }, { id: 'b', text: 'Middle' }, { id: 'c', text: 'Last' }]
      .map(({ id, text }) => ({ id, type: 'text', dataVersion: 1, data: { text } })),
  },
})

function currentFocus() {
  const field = document.activeElement
  return {
    currentId: editor.blocks.currentId,
    field: field?.getAttribute('aria-label'),
    offsets: [field?.selectionStart, field?.selectionEnd],
  }
}

let unsubscribe
let accepted
let observedKey
holder.addEventListener('keydown', event => {
  observedKey = { key: event.key, trusted: event.isTrusted, handled: event.defaultPrevented }
})

globalThis.keyboardFocusFixture = {
  prepare(id, edge, offset) {
    unsubscribe?.()
    accepted = []
    observedKey = null
    if (!editor.blocks.focus(id, { fieldKey: 'text', offset: edge })) throw new Error('Could not focus starting field')
    unsubscribe = editor.on('currentBlock:changed', ({ currentId }) => {
      if (currentId === 'b') accepted.push(editor.blocks.focus('b', { fieldKey: 'text', offset }))
    })
    return currentFocus()
  },

  result() {
    return {
      ...currentFocus(),
      accepted,
      observedKey,
      blocks: editor.save().blocks.map(block => block.data.text),
      canUndo: editor.canUndo,
    }
  },

  destroy() {
    unsubscribe?.()
    editor.destroy()
  },
}