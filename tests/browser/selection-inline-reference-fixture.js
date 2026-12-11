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
const target = {
  ...text,
  type: 'target',
  label: { key: 'name', fallback: 'Target' },
  schema: createVersionedDataSchema({
    currentVersion: 1,
    createDefault: () => ({ text: 'Default target' }),
    normalize: data => ({ text: data.text }),
    mapRichText(data, transform) { data.text = transform(data.text, 'text') },
  }),
}
const marker = {
  type: 'marker',
  label: { key: 'name', fallback: 'Marker' },
  icon: '',
  schema: createVersionedDataSchema({
    currentVersion: 1,
    createDefault: () => ({ label: '' }),
    normalize: data => ({ label: data.label }),
  }),
  setup({ ownerDocument }) {
    return {
      create(_id, { label }) {
        const element = ownerDocument.createElement('span')
        element.textContent = label
        return { element, setReadOnly() {}, destroy() {} }
      },
      destroy() {},
    }
  },
}

const holder = document.getElementById('editor')
const widget = { type: 'marker', dataVersion: 1, data: { label: 'Keep this marker' } }
const editor = createEditor({
  holder,
  plugins: [text, target],
  inlinePlugins: [marker],
  blockInsertAnimationMs: 0,
  blockMoveAnimationMs: 0,
  blockRemoveAnimationMs: 0,
  data: {
    version: '2.0.0',
    blocks: [
      { id: 'a', type: 'text', dataVersion: 1, data: { text: 'First' } },
      { id: 'b', type: 'text', dataVersion: 1, data: { text: 'Middle {{reference}}' }, inline: { reference: widget } },
      { id: 'c', type: 'text', dataVersion: 1, data: { text: 'Last' } },
    ],
  },
})
const conversions = []
editor.on('transaction:committed', ({ name }) => conversions.push(name))
let trustedChoice
const typeSelector = '.oe-inline-toolbar__type-select'
const targetSelector = '.oe-inline-toolbar__type-dropdown [data-plugin-type="target"]'
holder.addEventListener('click', event => {
  if (event.target.closest(targetSelector)) trustedChoice = event.isTrusted
}, true)

function snapshot() {
  const { blocks } = editor.save()
  return { blocks, canUndo: editor.canUndo, conversions: [...conversions],
    marker: holder.querySelector('[data-inline-plugin]')?.textContent ?? null }
}

function buttonAt(selector) {
  const element = holder.querySelector(selector)
  if (!element) return null
  const { left, top, width, height } = element.getBoundingClientRect()
  const x = Math.round(left + width / 2)
  const y = Math.round(top + height / 2)
  return { x, y, hit: document.elementFromPoint(x, y)?.closest(selector) === element }
}

globalThis.conversionReferenceFixture = {
  prepare() {
    const fields = holder.querySelectorAll('p[contenteditable]')
    const character = node => {
      const caret = document.createRange()
      caret.setStart(node, 2)
      caret.collapse(true)
      const bounds = caret.getBoundingClientRect()
      return { x: Math.round(bounds.left), y: Math.round(bounds.top + bounds.height / 2) }
    }
    return { start: character(fields[0].firstChild), end: character(fields[2].firstChild) }
  },
  async selected() {
    await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))
    const visualRanges = [...CSS.highlights.values()].flatMap(highlight => [...highlight].map(range => range.toString()))
    return { ...snapshot(), selection: visualRanges.join('') || document.getSelection().toString(),
      selector: buttonAt(typeSelector) }
  },
  target() { return buttonAt(targetSelector) },
  finish() {
    try { return { ...snapshot(), trustedChoice } }
    finally { editor.destroy() }
  },
}