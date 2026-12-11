import { createEditor } from '@shelamkoff/rector-core'
import { createVersionedDataSchema } from '@shelamkoff/rector-model/shared/versionedDataSchema.js'

const block = {
  type: 'text',
  label: { key: 'title', fallback: 'Text' },
  icon: '',
  schema: createVersionedDataSchema({
    currentVersion: 1,
    createDefault: () => ({ html: '' }),
    normalize(data) {
      if (typeof data.html !== 'string') throw new TypeError('Expected HTML text')
      return { html: data.html }
    },
    mapRichText(data, transform) {
      data.html = transform(data.html, 'main')
    },
  }),
  setup({ ownerDocument }) {
    return {
      create({ html }) {
        const element = ownerDocument.createElement('p')
        element.id = 'pre-line'
        element.style.whiteSpace = 'pre-line'
        element.contentEditable = 'true'
        element.innerHTML = html
        return {
          element,
          editableFields: () => [{ key: 'main', element, mode: 'rich-text' }],
          read: () => ({ html: element.innerHTML }),
          setReadOnly(readOnly) { element.contentEditable = String(!readOnly) },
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
    blocks: [{ id: 'text', type: 'text', dataVersion: 1, data: { html: 'A<b><br></b>B' } }],
  },
})

function children(node) {
  return [...node.childNodes]
    .filter(child => child.nodeType !== Node.TEXT_NODE || child.data !== '')
    .map(child => child.nodeType === Node.TEXT_NODE ? child.data : [child.localName, ...children(child)])
}

function contentBefore(field, node, offset) {
  if (!field.contains(node)) return null
  const prefix = document.createRange()
  prefix.selectNodeContents(field)
  prefix.setEnd(node, offset)
  return children(prefix.cloneContents())
}
let beforeInput

globalThis.preLineSelectionFixture = {
  prepare() {
    const field = document.getElementById('pre-line')
    const mark = field.querySelector('b')
    const selection = document.getSelection()
    field.focus()
    selection.collapse(mark, 1)
    holder.addEventListener('beforeinput', event => { beforeInput = event }, { capture: true, once: true })
    return {
      content: children(field),
      whiteSpace: getComputedStyle(mark).whiteSpace,
      focused: document.activeElement === field,
      afterBreak: selection.anchorNode === mark && mark.childNodes[selection.anchorOffset - 1]?.localName === 'br',
      collapsed: selection.isCollapsed,
    }
  },

  finish() {
    try {
      const selection = document.getSelection()
      const field = document.getElementById('pre-line')
      const caret = {
        anchor: contentBefore(field, selection.anchorNode, selection.anchorOffset),
        focus: contentBefore(field, selection.focusNode, selection.focusOffset),
        collapsed: selection.isCollapsed,
      }
      const saved = document.createElement('template')
      saved.innerHTML = editor.save().blocks[0].data.html
      return {
        beforeInput: beforeInput && {
          trusted: beforeInput.isTrusted,
          inputType: beforeInput.inputType,
          data: beforeInput.data,
        },
        live: children(field),
        saved: children(saved.content),
        caret,
      }
    } finally {
      editor.destroy()
    }
  },
}
