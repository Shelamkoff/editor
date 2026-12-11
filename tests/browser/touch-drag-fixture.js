import { createEditor } from '../../index.js'
import { createVersionedDataSchema } from '../../shared/versionedDataSchema.js'

const block = {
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
        element.textContent = text
        return {
          element,
          editableFields: () => [{ key: 'text', mode: 'rich-text', element }],
          read: () => ({ text: element.innerHTML }),
          setReadOnly(readOnly) { element.contentEditable = readOnly ? 'false' : 'true' },
          destroy() {},
        }
      },
      destroy() {},
    }
  },
}

const holder = document.getElementById('editor')
document.body.style.minHeight = '1200px'
const editor = createEditor({
  holder,
  plugins: [block],
  blockMoveAnimationMs: 0,
  data: {
    version: '2.0.0',
    blocks: ['A', 'B', 'C', 'D'].map(id => ({ id, type: 'text', dataVersion: 1, data: { text: id } })),
  },
})
const order = () => editor.save().blocks.map(block => block.id)
const commits = []
const pointers = []
editor.on('transaction:committed', ({ name }) => commits.push(name))
for (const type of ['pointerup', 'pointercancel']) {
  document.addEventListener(type, event => {
    pointers.push({ type, trusted: event.isTrusted, pointerType: event.pointerType })
  }, true)
}

globalThis.touchDragFixture = {
  async prepare() {
    await Promise.all(Array.from(document.querySelectorAll('link[rel="stylesheet"]'), link => {
      if (link.sheet) return Promise.resolve()
      return new Promise((resolve, reject) => {
        link.addEventListener('load', resolve, { once: true })
        link.addEventListener('error', () => reject(new Error('Could not load a fixture stylesheet')), { once: true })
      })
    }))
    if (!editor.blocks.focus('A', { fieldKey: 'text', offset: 'start' })) throw new Error('Rejected focus')
    // Let Chromium incorporate the focused toolbar into its hit testing before dispatching touch input.
    await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))
    const handle = holder.querySelector('.oe-toolbar__drag')
    const { left, top, width, height } = handle.getBoundingClientRect()
    const blockBounds = text => [...holder.querySelectorAll('p')]
      .find(element => element.textContent === text).closest('.oe-block').getBoundingClientRect()
    const x = Math.round(left + width / 2)
    const y = Math.round(top + height / 2)
    return {
      start: { x, y },
      drop: { x, y: Math.round((blockBounds('C').bottom + blockBounds('D').top) / 2) },
      hit: document.elementFromPoint(x, y)?.closest('.oe-toolbar__drag') === handle,
      scrollable: document.scrollingElement.scrollHeight > innerHeight,
      order: order(),
    }
  },

  order,

  finish() {
    try {
      const after = { order: order(), currentId: editor.blocks.currentId,
        focus: document.activeElement?.textContent, canUndo: editor.canUndo, commits: [...commits] }
      const undone = editor.undo()
      const afterUndo = order()
      const redone = editor.redo()
      return { after, undone, afterUndo, redone, afterRedo: order(), pointers }
    } finally { editor.destroy() }
  },
}