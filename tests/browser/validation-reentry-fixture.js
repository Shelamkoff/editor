import { createEditor } from '../../index.js'
import { createVersionedDataSchema } from '../../shared/versionedDataSchema.js'

const textBlock = {
  type: 'text',
  label: { key: 'text', fallback: 'Text' },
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
        element.id = 'text-field'
        element.contentEditable = 'true'
        element.innerHTML = text
        return {
          element,
          editableFields: () => [{ key: 'text', element, mode: 'rich-text' }],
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

let factoryCalls = 0
const marker = {
  type: 'marker',
  label: { key: 'marker', fallback: 'Marker' },
  icon: '',
  schema: createVersionedDataSchema({
    currentVersion: 1,
    createDefault: () => ({ label: '' }),
    normalize: data => ({ label: data.label }),
  }),
  insertion: {
    createInitial() {
      factoryCalls++
      return { kind: 'text', text: 'X' }
    },
  },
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

const result = document.getElementById('result')
const validation = []
try {
  const editor = createEditor({
    holder: document.getElementById('editor'),
    plugins: [textBlock],
    inlinePlugins: [marker],
    injectStyles: false,
    data: {
      version: '2.0.0',
      blocks: [{ id: 'text', type: 'text', dataVersion: 1, data: { text: 'AB' } }],
    },
    onValidationError({ reason }) {
      let denied = false
      try {
        editor.insertInlinePlugin('marker')
      } catch (error) {
        denied = /validation observation/.test(error.message)
      }
      validation.push({ reason, denied })
    },
  })

  try {
    const snapshot = () => {
      const { version, blocks } = editor.save()
      return { version, blocks }
    }
    const placeCaret = () => {
      const field = document.getElementById('text-field')
      field.focus()
      document.getSelection().collapse(field.firstChild, 1)
    }

    document.getSelection().removeAllRanges()
    const withoutTarget = editor.insertInlinePlugin('marker')
    placeCaret()
    editor.setReadOnly(true)
    const readOnly = editor.insertInlinePlugin('marker')
    editor.setReadOnly(false)
    placeCaret()

    let renderRejected = false
    try {
      editor.render({ version: 'unsupported', blocks: [] })
    } catch {
      renderRejected = true
    }
    const afterReentry = { document: snapshot(), canUndo: editor.canUndo, factoryCalls }
    const inserted = editor.insertInlinePlugin('marker')
    const afterInsertion = { inserted, document: snapshot(), canUndo: editor.canUndo, factoryCalls }

    result.textContent = JSON.stringify({ withoutTarget, readOnly, renderRejected, validation, afterReentry, afterInsertion })
  } finally { editor.destroy() }
} catch (error) {
  result.textContent = JSON.stringify({ fixtureError: String(error) })
}
