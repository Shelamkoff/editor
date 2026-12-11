import { createEditor } from '@shelamkoff/rector-core'
import { createVersionedDataSchema } from '@shelamkoff/rector-model/shared/versionedDataSchema.js'

function textBlock(type, mode) {
  const rich = mode === 'rich-text'
  return {
    type,
    label: { key: 'title', fallback: type },
    icon: '',
    schema: createVersionedDataSchema({
      currentVersion: 1,
      createDefault: () => ({ text: '' }),
      normalize: data => ({ text: data.text }),
      ...(rich ? { mapRichText(data, transform) { data.text = transform(data.text, 'text') } } : {}),
    }),
    setup({ ownerDocument }) {
      return {
        create({ text }) {
          const element = ownerDocument.createElement(rich ? 'p' : 'textarea')
          element.id = type + '-field'
          const write = value => {
            if (rich) element.textContent = value
            else element.value = value
          }
          write(text)
          return {
            element,
            read: () => ({ text: rich ? element.innerHTML : element.value }),
            update: data => write(data.text),
            editableFields: () => [{ key: 'text', element, mode }],
            setReadOnly(readOnly) {
              if (rich) element.contentEditable = readOnly ? 'false' : 'true'
              else element.readOnly = readOnly
            },
            destroy() {},
          }
        },
        destroy() {},
      }
    },
  }
}

function observePaste() {
  const editor = createEditor({
    holder: document.getElementById('editor'),
    plugins: [textBlock('rich', 'rich-text'), textBlock('plain', 'plain-text')],
    injectStyles: false,
    data: {
      version: '2.0.0',
      blocks: [
        { id: 'rich', type: 'rich', dataVersion: 1, data: { text: 'AB' } },
        { id: 'plain', type: 'plain', dataVersion: 1, data: { text: 'Native' } },
      ],
    },
  })
  try {
    const rich = document.getElementById('rich-field')
    const plain = document.getElementById('plain-field')
    rich.focus()
    window.getSelection().collapse(rich.firstChild, 1)
    const inputData = new DataTransfer()
    inputData.setData('text/plain', 'nested')
    const nested = new ClipboardEvent('paste', { clipboardData: inputData, bubbles: true, cancelable: true })
    const editorData = new DataTransfer()
    editorData.setData('text/plain', 'X')
    const read = editorData.getData.bind(editorData)
    let nestedDispatched = false
    editorData.getData = type => {
      if (type === 'text/plain' && !nestedDispatched) {
        nestedDispatched = true
        plain.dispatchEvent(nested)
      }
      return read(type)
    }
    const outer = new ClipboardEvent('paste', { clipboardData: editorData, bubbles: true, cancelable: true })
    rich.dispatchEvent(outer)
    return {
      nestedDispatched,
      nestedPrevented: nested.defaultPrevented,
      outerPrevented: outer.defaultPrevented,
      data: editor.save().blocks.map(block => block.data.text),
      canUndo: editor.canUndo,
    }
  } finally { editor.destroy() }
}

const result = document.getElementById('result')
try { result.textContent = JSON.stringify(observePaste()) }
catch (error) { result.textContent = JSON.stringify({ fixtureError: String(error) }) }
