import { createEditor } from '@shelamkoff/rector-core'
import { createVersionedDataSchema } from '@shelamkoff/rector-model/shared/versionedDataSchema.js'

const block = {
  type: 'tagged-text',
  label: { key: 'title', fallback: 'Tagged text' },
  icon: '',
  schema: createVersionedDataSchema({
    currentVersion: 1,
    createDefault: () => ({ text: '', marker: 'default' }),
    normalize: data => ({ text: data.text, marker: data.marker }),
    mapRichText(data, transform) { data.text = transform(data.text, 'text') },
  }),
  setup({ ownerDocument }) {
    return {
      create(initial) {
        const element = ownerDocument.createElement('p')
        let marker
        const update = data => {
          element.textContent = data.text
          marker = data.marker
        }
        update(initial)
        return {
          element,
          editableFields: () => [{ key: 'text', element, mode: 'rich-text' }],
          read: () => ({ text: element.innerHTML, marker }),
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

function mount(holder, id, data) {
  return createEditor({
    holder,
    plugins: [block],
    injectStyles: false,
    data: {
      version: '2.0.0',
      blocks: [{ id, type: block.type, dataVersion: 1, data }],
    },
  })
}

function observeFallback() {
  const sourceHolder = document.getElementById('editor')
  const targetHolder = document.createElement('div')
  sourceHolder.after(targetHolder)
  const source = mount(sourceHolder, 'source', { text: 'Visible', marker: 'source-metadata' })
  const target = mount(targetHolder, 'target', { text: 'Destination', marker: 'target-metadata' })
  try {
    source.blocks.select(['source'])
    const copied = new DataTransfer()
    const copy = new ClipboardEvent('copy', { clipboardData: copied, bubbles: true, cancelable: true })
    sourceHolder.firstElementChild.dispatchEvent(copy)

    const standardOnly = new DataTransfer()
    const html = copied.getData('text/html')
    standardOnly.setData('text/html', html)
    const field = targetHolder.querySelector('p')
    field.focus()
    window.getSelection().collapse(field.firstChild, field.firstChild.length)
    const paste = new ClipboardEvent('paste', { clipboardData: standardOnly, bubbles: true, cancelable: true })
    field.dispatchEvent(paste)
    return {
      copyPrevented: copy.defaultPrevented,
      pastePrevented: paste.defaultPrevented,
      privateWritten: copied.types.includes('application/x-rector-fragment'),
      formatsAfterTransport: [...standardOnly.types],
      metadataVisible: html.includes('source-metadata'),
      source: source.save().blocks.map(entry => entry.data),
      destination: target.save().blocks.map(entry => entry.data),
    }
  } finally {
    source.destroy()
    target.destroy()
  }
}

const result = document.getElementById('result')
try { result.textContent = JSON.stringify(observeFallback()) }
catch (error) { result.textContent = JSON.stringify({ fixtureError: String(error) }) }
