import { createEditor } from '../../index.js'
import { createVersionedDataSchema } from '../../shared/versionedDataSchema.js'

const text = {
  type: 'text',
  label: { key: 'name', fallback: 'Text' },
  icon: '',
  schema: createVersionedDataSchema({
    currentVersion: 1,
    createDefault: () => ({ text: '' }),
    normalize: data => ({ text: data.text }),
    mapRichText(data, transform) { data.text = transform(data.text, 'text') },
  }),
  setup({ ownerDocument }) {
    return {
      create({ text }) {
        const element = ownerDocument.createElement('p')
        element.contentEditable = 'true'
        element.innerHTML = text
        return {
          element,
          editableFields: () => [{ key: 'text', mode: 'rich-text', element }],
          read: () => ({ text: element.innerHTML }),
          update(data) { element.innerHTML = data.text },
          setReadOnly(readOnly) { element.contentEditable = readOnly ? 'false' : 'true' },
          destroy() {},
        }
      },
      destroy() {},
    }
  },
}
const quote = { ...text, type: 'old-quote', label: { key: 'name', fallback: 'Old quote' } }
const holder = document.getElementById('editor')
const editor = createEditor({
  holder,
  plugins: [text, quote],
  injectStyles: false,
  data: {
    version: '2.0.0',
    blocks: [{ id: 'a', type: 'text', dataVersion: 1, data: { text: '' } }],
  },
})

const edits = []
editor.on('transaction:committed', ({ name }) => edits.push(name))
let trustedEscape
holder.addEventListener('keydown', event => {
  if (event.key === 'Escape') trustedEscape = event.isTrusted
}, true)

function snapshot() {
  const menu = holder.querySelector('[role="menu"].oe-slash-menu')
  const selection = document.getSelection()
  return {
    text: editor.save().blocks.map(block => block.data.text),
    target: editor.blocks.currentId,
    offset: selection.focusOffset,
    shown: menu.style.display !== 'none',
    entries: [...menu.querySelectorAll('[role="menuitem"]')].map(entry => entry.textContent),
  }
}

globalThis.staleSlashFixture = {
  prepare() {
    if (!editor.blocks.focus('a', { fieldKey: 'text', offset: 'start' })) throw new Error('Focus rejected')
  },
  snapshot,
  replace() {
    editor.blocks.update('a', () => ({ data: { text: 'keep' } }))
    if (!editor.blocks.focus('a', { fieldKey: 'text', offset: 4 })) throw new Error('Replacement focus rejected')
    edits.length = 0
    return snapshot()
  },
  finish() {
    try { return { ...snapshot(), edits, trustedEscape } }
    finally { editor.destroy() }
  },
}