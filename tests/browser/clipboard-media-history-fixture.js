import { createEditor } from '@shelamkoff/rector-core'
import { createVersionedDataSchema } from '@shelamkoff/rector-model/shared/versionedDataSchema.js'

const text = {
  type: 'text',
  label: { key: 'title', fallback: 'Text' },
  icon: '',
  schema: createVersionedDataSchema({
    currentVersion: 1,
    createDefault: () => ({ text: '' }),
    normalize: data => ({ text: data.text }),
    mapRichText(data, transform) { data.text = transform(data.text, 'text') },
  }),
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
          setReadOnly(readOnly) { element.contentEditable = String(!readOnly) },
          destroy() {},
        }
      },
      destroy() {},
    }
  },
}

const media = {
  type: 'media',
  label: { key: 'title', fallback: 'Media' },
  icon: '',
  schema: createVersionedDataSchema({
    currentVersion: 1,
    createDefault: () => ({ url: '' }),
    normalize: data => ({ url: data.url }),
  }),
  capabilities: {
    paste: {
      accepts: input => input.kind === 'file' && input.file.type === 'text/plain',
      resolve: ({ file }, context) => ({ kind: 'block', data: { url: context.createObjectURL(file) } }),
    },
  },
  setup({ ownerDocument }) {
    return {
      create(data) {
        const element = ownerDocument.createElement('div')
        element.textContent = 'File attachment'
        return {
          element,
          read: () => data,
          setReadOnly() {},
          destroy() {},
        }
      },
      destroy() {},
    }
  },
}

async function readFile(url) {
  const response = await fetch(url)
  if (!response.ok) throw new Error('Blob URL returned ' + response.status)
  return response.text()
}

globalThis.observeMediaHistory = async function () {
  const holder = document.getElementById('editor')
  const editor = createEditor({
    holder,
    plugins: [text, media],
    injectStyles: false,
    historyMaxStack: 1,
    data: {
      version: '2.0.0',
      blocks: [{ id: 'target', type: text.type, dataVersion: 1, data: { text: 'Start' } }],
    },
  })
  const blocks = () => editor.save().blocks
  try {
    const committed = new Promise(resolve => {
      const dispose = editor.on('transaction:committed', event => { dispose(); resolve(event) })
    })
    const field = holder.querySelector('p')
    field.focus()
    document.getSelection().collapse(field.firstChild, field.firstChild.length)
    const clipboardData = new DataTransfer()
    clipboardData.items.add(new File(['file from editor paste'], 'sample.txt', { type: 'text/plain' }))
    const paste = new ClipboardEvent('paste', { clipboardData, bubbles: true, cancelable: true })
    field.dispatchEvent(paste)
    const commit = await committed
    const savedTypes = blocks().map(block => block.type)
    const url = blocks().find(block => block.type === media.type)?.data.url
    const initial = await readFile(url)

    const undo = editor.undo()
    const afterUndo = blocks().map(block => block.type)
    const redoAvailable = editor.canRedo
    await Promise.resolve()
    const retainedByRedo = await readFile(url)

    const redo = editor.redo()
    const sameAfterRedo = blocks().find(block => block.type === media.type)?.data.url === url
    const restored = await readFile(url)

    const secondUndo = editor.undo()
    editor.blocks.update('target', () => ({ data: { text: 'Independent edit' } }))
    await Promise.resolve()
    const inaccessibleAfterBranch = await fetch(url).then(() => false, error => error instanceof TypeError)
    return {
      prevented: paste.defaultPrevented,
      commit: { action: commit.action, origin: commit.origin },
      savedTypes,
      initial,
      undo,
      afterUndo,
      redoAvailable,
      retainedByRedo,
      redo,
      sameAfterRedo,
      restored,
      secondUndo,
      branchText: blocks()[0].data.text,
      canRedoAfterBranch: editor.canRedo,
      inaccessibleAfterBranch,
    }
  } finally { editor.destroy() }
}
