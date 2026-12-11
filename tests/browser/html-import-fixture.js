import { createEditor } from '@shelamkoff/rector-core'
import { setSanitizedHtml } from '@shelamkoff/rector-model/plugin-kit'
import { createVersionedDataSchema } from '@shelamkoff/rector-model/shared/versionedDataSchema.js'

function defineBlock(type, tag, capabilities) {
  return {
    type,
    label: { key: 'title', fallback: type },
    icon: '',
    schema: createVersionedDataSchema({
      currentVersion: 1,
      createDefault: () => ({ html: '' }),
      normalize: data => ({ html: data.html }),
      mapRichText(data, transform) { data.html = transform(data.html, 'body') },
    }),
    capabilities,
    setup({ ownerDocument }) {
      return {
        create(data) {
          const element = ownerDocument.createElement(tag)
          element.dataset.fixtureField = ''
          const update = value => setSanitizedHtml(element, value.html)
          update(data)
          return {
            element,
            read: () => ({ html: element.innerHTML }),
            update,
            editableFields: () => [{ key: 'body', element, mode: 'rich-text' }],
            setReadOnly(readOnly) { element.contentEditable = String(!readOnly) },
            destroy() {},
          }
        },
        destroy() {},
      }
    },
  }
}

const text = defineBlock('text', 'p', {
  conversion: {
    export: data => ({ kind: 'rich-text', data: { text: data.html } }),
    canImport: payload => payload.kind === 'rich-text',
    import: payload => ({ html: payload.data.text }),
  },
})
const quote = defineBlock('quote', 'blockquote', {
  htmlImport: {
    matchesRoot: node => node.localName === 'blockquote',
    importRoot: (node, context) => ({ html: context.serializeRichText(node) }),
  },
})

function visible(node) {
  return [...node.childNodes]
    .filter(child => child.nodeType !== Node.TEXT_NODE || child.data !== '')
    .map(child => child.nodeType === Node.ELEMENT_NODE ? [child.localName, ...visible(child)] : child.data)
}

function save(editor) {
  return editor.save().blocks.map(block => {
    const template = document.createElement('template')
    template.innerHTML = block.data.html
    return { type: block.type, content: visible(template.content) }
  })
}

function observePaste() {
  const holder = document.getElementById('editor')
  const editor = createEditor({
    holder,
    plugins: [text, quote],
    defaultBlock: text.type,
    injectStyles: false,
    data: {
      version: '2.0.0',
      blocks: [
        { id: 'target', type: text.type, dataVersion: 1, data: { html: 'LoldR' } },
        { id: 'sibling', type: text.type, dataVersion: 1, data: { html: 'Sibling' } },
      ],
    },
  })
  try {
    const field = holder.querySelector('[data-fixture-field]')
    field.focus()
    const selection = document.getSelection()
    selection.setBaseAndExtent(field.firstChild, 1, field.firstChild, 4)
    const selected = selection.toString()
    const clipboardData = new DataTransfer()
    clipboardData.setData('text/html', '<div><p><strong>Lead</strong></p><blockquote><em>Excerpt</em></blockquote></div>')
    clipboardData.setData('text/plain', 'Unformatted fallback')
    const paste = new ClipboardEvent('paste', { clipboardData, bubbles: true, cancelable: true })
    field.dispatchEvent(paste)
    const pasted = save(editor)
    const live = [...holder.querySelectorAll('[data-fixture-field]')]
      .map(node => [node.localName, ...visible(node)])
    const undo = editor.undo()
    return {
      selected,
      formats: [...clipboardData.types],
      pastePrevented: paste.defaultPrevented,
      pasted,
      live,
      undo,
      restored: save(editor),
      canUndoAfterUndo: editor.canUndo,
    }
  } finally { editor.destroy() }
}

const result = document.getElementById('result')
try { result.textContent = JSON.stringify(observePaste()) }
catch (error) { result.textContent = JSON.stringify({ fixtureError: String(error) }) }
