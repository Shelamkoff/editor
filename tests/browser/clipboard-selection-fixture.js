import { createEditor } from '@shelamkoff/rector-core'
import { createVersionedDataSchema } from '@shelamkoff/rector-model/shared/versionedDataSchema.js'

const block = {
  type: 'text',
  label: { key: 'title', fallback: 'Text' },
  icon: '',
  schema: createVersionedDataSchema({
    currentVersion: 1,
    createDefault: () => ({ text: '' }),
    normalize: data => ({ text: data.text }),
    mapRichText(data, transform) { data.text = transform(data.text, 'text') },
  }),
  capabilities: {
    conversion: {
      export: data => ({ kind: 'rich-text', data: { text: data.text } }),
      canImport: payload => payload.kind === 'rich-text',
      import: payload => ({ text: payload.data.text }),
    },
  },
  setup({ ownerDocument }) {
    return {
      create(initial) {
        const element = ownerDocument.createElement('p')
        const update = data => { element.textContent = data.text }
        update(initial)
        return {
          element,
          editableFields: () => [{ key: 'text', element, mode: 'rich-text' }],
          read: () => ({ text: element.innerHTML }),
          update,
          setReadOnly(readOnly) {
            element.contentEditable = readOnly ? 'false' : 'true'
          },
          destroy() {},
        }
      },
      destroy() {},
    }
  },
}

function observePaste() {
  const holder = document.getElementById('editor')
  const editor = createEditor({
    holder,
    plugins: [block],
    defaultBlock: block.type,
    injectStyles: false,
    data: {
      version: '2.0.0',
      blocks: [
        { id: 'before', type: block.type, dataVersion: 1, data: { text: 'Before' } },
        { id: 'first', type: block.type, dataVersion: 1, data: { text: 'First selected' } },
        { id: 'second', type: block.type, dataVersion: 1, data: { text: 'Second selected' } },
        { id: 'after', type: block.type, dataVersion: 1, data: { text: 'After' } },
      ],
    },
  })
  try {
    editor.blocks.select(['first', 'second'])
    const selected = editor.blocks.selectedIds()
    const canUndoBeforePaste = editor.canUndo
    const clipboardData = new DataTransfer()
    clipboardData.setData('text/plain', 'Replacement')
    const paste = new ClipboardEvent('paste', { clipboardData, bubbles: true, cancelable: true })
    holder.firstElementChild.dispatchEvent(paste)
    const pasted = editor.save().blocks
    const undo = editor.undo()
    return {
      selected,
      canUndoBeforePaste,
      pastePrevented: paste.defaultPrevented,
      pasted,
      undo,
      restored: editor.save().blocks,
      canUndoAfterUndo: editor.canUndo,
    }
  } finally { editor.destroy() }
}

const result = document.getElementById('result')
try { result.textContent = JSON.stringify(observePaste()) }
catch (error) { result.textContent = JSON.stringify({ fixtureError: String(error) }) }
