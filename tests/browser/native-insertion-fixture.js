import { createEditor } from '@shelamkoff/rector-core'
import { createVersionedDataSchema } from '@shelamkoff/rector-model/shared/versionedDataSchema.js'

const textBlock = {
  type: 'text',
  label: { key: 'title', fallback: 'Text' },
  icon: '',
  schema: createVersionedDataSchema({
    currentVersion: 1,
    createDefault: () => ({ text: '' }),
    normalize(data) {
      if (typeof data.text !== 'string') throw new TypeError('Expected text')
      return { text: data.text }
    },
    mapRichText(data, transform) {
      data.text = transform(data.text, 'text')
    },
  }),
  setup({ ownerDocument }) {
    return {
      create({ text }) {
        const element = ownerDocument.createElement('p')
        element.id = 'text-field'
        element.contentEditable = 'true'
        element.textContent = text
        return {
          element,
          editableFields: () => [{ key: 'text', element, mode: 'rich-text' }],
          read: () => ({ text: element.innerHTML }),
          update(data) {
            element.textContent = data.text
          },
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

const holder = document.getElementById('editor')
const editor = createEditor({
  holder,
  plugins: [textBlock],
  injectStyles: false,
  data: {
    version: '2.0.0',
    blocks: [{
      id: 'text', type: 'text', dataVersion: 1, data: { text: 'AB' }, revision: 'r1',
      inline: { unused: { type: 'unloaded', dataVersion: 9, data: { label: 'Saved' } } },
    }],
  },
})

const savedText = () => editor.save().blocks[0].data.text
const history = () => [editor.canUndo, editor.canRedo]
const events = []
const compositions = []

globalThis.nativeInsertionFixture = {
  prepare() {
    const field = document.getElementById('text-field')
    field.focus()
    window.getSelection().collapse(field.firstChild, 1)
    for (const type of ['keydown', 'beforeinput', 'input']) {
      holder.addEventListener(type, event => {
        events.push({
          type: event.type,
          trusted: event.isTrusted,
          inputType: event.inputType ?? null,
          data: event.data ?? null,
        })
      })
    }
    for (const type of ['compositionstart', 'compositionupdate', 'compositionend']) {
      holder.addEventListener(type, event => {
        compositions.push({ type, trusted: event.isTrusted, data: event.data })
      })
    }
    return { text: savedText(), history: history() }
  },

  snapshot() {
    return { text: savedText(), history: history(), visible: document.getElementById('text-field').textContent }
  },

  selectFirstCharacter() {
    const text = document.getElementById('text-field').firstChild
    window.getSelection().setBaseAndExtent(text, 0, text, 1)
  },

  block() { return editor.save().blocks[0] },

  cancelNativeUndo() {
    holder.addEventListener('beforeinput', event => event.preventDefault(), { capture: true, once: true })
    const event = new InputEvent('beforeinput', {
      bubbles: true,
      cancelable: true,
      inputType: 'historyUndo',
    })
    const dispatched = document.getElementById('text-field').dispatchEvent(event)
    return { dispatched, defaultPrevented: event.defaultPrevented }
  },


  finish() {
    try {
      const afterInput = { text: savedText(), history: history() }
      const undone = editor.undo()
      const afterUndo = { undone, text: savedText(), history: history() }
      const redone = editor.redo()
      const afterRedo = { redone, text: savedText(), history: history() }
      return { afterInput, afterUndo, afterRedo, events, compositions }
    } finally {
      editor.destroy()
    }
  },
}
