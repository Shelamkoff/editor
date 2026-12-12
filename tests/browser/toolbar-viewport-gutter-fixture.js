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
        const element = ownerDocument.createElement('div')
        element.style.cssText = 'display:flex;justify-content:space-between;align-items:flex-start'
        const field = ownerDocument.createElement('p')
        field.contentEditable = 'true'
        field.textContent = text
        const action = ownerDocument.createElement('button')
        action.type = 'button'
        action.textContent = 'Preview'
        action.dataset.clicks = '0'
        action.addEventListener('click', () => { action.dataset.clicks = String(Number(action.dataset.clicks) + 1) })
        element.append(field, action)
        return {
          element,
          editableFields: () => [{ key: 'text', mode: 'rich-text', element: field }],
          read: () => ({ text: field.innerHTML }),
          setReadOnly(readOnly) { field.contentEditable = readOnly ? 'false' : 'true' },
          destroy() {},
        }
      },
      destroy() {},
    }
  },
}

const holder = document.getElementById('editor')
let editor
const afterPaint = () => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))

globalThis.toolbarGutter = {
  async prepare(width) {
    editor?.destroy()
    holder.style.width = width
    editor = createEditor({
      holder, plugins: [block],
      data: { version: '2.0.0', blocks: [{ id: 'target', type: 'text', dataVersion: 1, data: { text: 'Editable text' } }] },
    })
    await Promise.all(Array.from(document.querySelectorAll('link[rel="stylesheet"]'), link => {
      if (link.sheet) return Promise.resolve()
      return new Promise((resolve, reject) => {
        link.addEventListener('load', resolve, { once: true })
        link.addEventListener('error', () => reject(new Error('Could not load a fixture stylesheet')), { once: true })
      })
    }))
    if (!editor.blocks.focus('target', { fieldKey: 'text', offset: 'start' })) throw new Error('Rejected focus')
    await afterPaint()
    const field = holder.querySelector('[contenteditable="true"]')
    const bounds = field.getBoundingClientRect()
    return { x: Math.round(bounds.left + 4), y: Math.round(bounds.top + bounds.height / 2) }
  },

  async action() {
    await afterPaint()
    const button = [...holder.querySelectorAll('button')].find(element => element.textContent === 'Preview')
    const rect = button.getBoundingClientRect()
    const position = { x: Math.round(rect.left + rect.width / 2), y: Math.round(rect.top + rect.height / 2) }
    const hit = document.elementFromPoint(position.x, position.y)?.closest('button')
    const toolbar = holder.querySelector('.oe-toolbar')
    return {
      position, toolbarVisible: Boolean(toolbar?.getClientRects().length),
      hitsPreview: hit === button, interceptedBy: hit?.getAttribute('aria-label') ?? hit?.textContent ?? '',
    }
  },

  readClicks() {
    return Number(holder.querySelector('button[data-clicks]').dataset.clicks)
  },

  dispose() {
    editor.destroy()
  },
}
