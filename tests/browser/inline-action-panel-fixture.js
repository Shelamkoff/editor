import { createEditor } from '@shelamkoff/rector-core'
import { createVersionedDataSchema } from '@shelamkoff/rector-model/shared/versionedDataSchema.js'

const block = {
  type: 'text',
  label: { key: 'title', fallback: 'Text' },
  icon: '',
  capabilities: { formatting: { inlineTools: ['audit-format'] } },
  schema: createVersionedDataSchema({
    currentVersion: 1,
    createDefault: () => ({ text: '' }),
    normalize(data) {
      if (typeof data.text !== 'string') throw new TypeError('Expected text')
      return { text: data.text }
    },
    mapRichText(data, transform) { data.text = transform(data.text, 'text') },
  }),
  setup({ ownerDocument }) {
    return {
      create({ text }) {
        const element = ownerDocument.createElement('p')
        element.id = 'inline-panel-author'
        element.contentEditable = 'true'
        element.innerHTML = text
        return {
          element,
          editableFields: () => [{ key: 'text', element, mode: 'rich-text' }],
          read: () => ({ text: element.innerHTML }),
          update(data) {
            if (element.innerHTML !== data.text) element.innerHTML = data.text
          },
          setReadOnly(readOnly) { element.contentEditable = String(!readOnly) },
          destroy() {},
        }
      },
      destroy() {},
    }
  },
}

const panels = []
const applications = []
const tool = {
  type: 'audit-format',
  title: 'Format selection',
  icon: 'F',
  isActive: () => false,
  toggle() {},
  renderActions(context) {
    const element = document.createElement('div')
    const input = document.createElement('input')
    input.setAttribute('aria-label', 'Formatting input')
    const apply = document.createElement('button')
    apply.type = 'button'
    apply.textContent = 'Apply'
    apply.addEventListener('click', event => {
      context.mutate(range => {
        applications.push({ trusted: event.isTrusted, text: range.toString() })
        range.surroundContents(document.createElement('b'))
      })
    })
    element.append(input, apply)
    panels.push({ context, element, input, apply })
    return element
  },
}

const holder = document.getElementById('editor')
const editor = createEditor({
  holder,
  plugins: [block],
  inlineTools: [tool],
  injectStyles: false,
  data: {
    version: '2.0.0',
    blocks: [{ id: 'author', type: 'text', dataVersion: 1, data: { text: 'Alpha tail' } }],
  },
})

const author = () => document.getElementById('inline-panel-author')
const saved = () => editor.save().blocks[0].data.text
const history = () => [editor.canUndo, editor.canRedo]

function authorSelection() {
  const field = author()
  const selection = document.getSelection()
  const offset = (node, position) => {
    if (!field.contains(node)) return null
    const prefix = document.createRange()
    prefix.selectNodeContents(field)
    prefix.setEnd(node, position)
    return prefix.toString().length
  }
  return {
    focused: document.activeElement === field,
    text: selection.toString(),
    offsets: [offset(selection.anchorNode, selection.anchorOffset), offset(selection.focusNode, selection.focusOffset)],
  }
}

let escape
globalThis.inlineActionPanelFixture = {
  prepare() {
    editor.blocks.focus('author', { fieldKey: 'text', offset: 'start' })
    const text = author().firstChild
    document.getSelection().setBaseAndExtent(text, 4, text, 1)
    holder.addEventListener('keydown', event => { escape = event }, { capture: true, once: true })
    return authorSelection()
  },

  async buttonPoint(kind) {
    const limit = performance.now() + 2000
    while (performance.now() < limit) {
      const button = kind === 'toolbar' ? holder.querySelector('button[data-tool="audit-format"]') : panels.at(-1)?.apply
      const bounds = button?.getBoundingClientRect()
      if (bounds?.width && bounds.height) {
        const x = bounds.x + bounds.width / 2
        const y = bounds.y + bounds.height / 2
        if (button.contains(document.elementFromPoint(x, y))) return { x, y }
      }
      await new Promise(resolve => requestAnimationFrame(resolve))
    }
    throw new Error('No visible ' + kind + ' button')
  },

  opened() {
    const panel = panels.at(-1)
    return {
      total: panels.length,
      attached: panel?.element.isConnected,
      focused: document.activeElement === panel?.input,
      text: panel?.context.range?.toString(),
    }
  },

  dismissed() {
    return {
      panelGone: panels[0]?.element.isConnected === false,
      escape: escape && { key: escape.key, trusted: escape.isTrusted, handled: escape.defaultPrevented },
      author: authorSelection(),
      saved: saved(),
      history: history(),
    }
  },

  tryRetiredPanel() {
    const [retired, successor] = panels
    let staleWrites = 0
    const rangeRetired = retired.context.range === null
    const restored = retired.context.restoreSelection()
    const mutated = retired.context.mutate(() => { staleWrites++ })
    retired.context.close()
    return {
      rangeRetired, restored, mutationDenied: mutated === undefined, staleWrites,
      retiredDetached: !retired.element.isConnected,
      successorAttached: successor.element.isConnected,
      successorFocused: document.activeElement === successor.input,
    }
  },

  finish() {
    try {
      const applied = { text: saved(), history: history() }
      const undone = editor.undo()
      return { applications, applied, undo: { undone, text: saved(), history: history() } }
    } finally { editor.destroy() }
  },
}
