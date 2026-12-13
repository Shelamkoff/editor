import { createEditor } from '../../index.js'
import { createVersionedDataSchema } from '../../shared/versionedDataSchema.js'

const paragraph = {
  type: 'paragraph',
  label: { key: 'name', fallback: 'Paragraph' },
  icon: '',
  schema: createVersionedDataSchema({
    currentVersion: 1,
    createDefault: () => ({ text: '' }),
    normalize: data => ({ text: data.text }),
    mapRichText(data, transform) { data.text = transform(data.text, 'text') },
  }),
  capabilities: {
    empty: { isEmpty: data => data.text === '' },
    settings: {
      kind: 'actions',
      actions: () => [{ id: 'apply', label: { key: 'apply', fallback: 'Apply plugin setting' } }],
      apply: () => ({ text: 'Updated by plugin' }),
    },
  },
  setup({ ownerDocument }) {
    return {
      create({ text }) {
        const element = ownerDocument.createElement('p')
        element.contentEditable = 'true'
        element.style.minHeight = '24px'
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

const heading = {
  ...paragraph,
  type: 'heading',
  label: { key: 'name', fallback: 'Heading' },
  toolbox: [{
    id: 'h2',
    label: { key: 'h2', fallback: 'Heading 2' },
    icon: '',
    configure: () => ({ text: 'New heading' }),
  }],
}

const media = {
  type: 'media',
  label: { key: 'name', fallback: 'Media' },
  icon: '',
  schema: createVersionedDataSchema({
    currentVersion: 1,
    createDefault: () => ({ url: '' }),
    normalize: data => ({ url: data.url }),
  }),
  capabilities: {
    empty: { isEmpty: data => data.url === '' },
  },
  setup({ ownerDocument }) {
    return {
      create({ url }) {
        const element = ownerDocument.createElement('input')
        element.type = 'url'
        element.value = url
        element.setAttribute('aria-label', 'Media URL')
        return {
          element,
          editableFields: () => [],
          read: () => ({ url: element.value }),
          focus() { element.focus() },
          setReadOnly(readOnly) { element.readOnly = readOnly },
          destroy() {},
        }
      },
      destroy() {},
    }
  },
}

const separator = {
  type: 'separator',
  label: { key: 'name', fallback: 'Separator' },
  icon: '',
  schema: createVersionedDataSchema({
    currentVersion: 1,
    createDefault: () => ({}),
    normalize: () => ({}),
  }),
  setup({ ownerDocument }) {
    return {
      create() {
        return {
          element: ownerDocument.createElement('hr'),
          read: () => ({}),
          setReadOnly() {},
          destroy() {},
        }
      },
      destroy() {},
    }
  },
}

const holder = document.getElementById('editor')
holder.style.cssText = 'max-width:760px;margin:80px auto'
const afterPaint = () => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))
let editor
let settingsPanelUpdateError
const unhandledSettingsErrors = []
window.addEventListener('unhandledrejection', event => {
  if (event.reason?.message === 'Rejected settings update') {
    unhandledSettingsErrors.push(event.reason.message)
    event.preventDefault()
  }
})

const updatePanel = {
  kind: 'panel',
  render(context) {
    const panel = context.ownerDocument.createElement('div')
    const invalid = context.ownerDocument.createElement('button')
    invalid.type = 'button'
    invalid.textContent = 'Try asynchronous update'
    invalid.addEventListener('click', () => {
      try {
        context.updateData(async () => { throw new Error('Rejected settings update') })
      } catch (error) {
        settingsPanelUpdateError = error.name
      }
    })
    const valid = context.ownerDocument.createElement('button')
    valid.type = 'button'
    valid.textContent = 'Save settings update'
    valid.addEventListener('click', () => context.updateData(() => ({ text: 'Updated by settings panel' })))
    panel.append(invalid, valid)
    return panel
  },
}

globalThis.blockToolbox = {
  async prepare(text = '', settingsPresentation) {
    editor?.destroy()
    const plugin = settingsPresentation ? {
      ...paragraph,
      capabilities: {
        ...paragraph.capabilities,
        settings: settingsPresentation === 'update-panel'
          ? updatePanel
          : { ...paragraph.capabilities.settings, presentation: settingsPresentation },
      },
    } : paragraph
    editor = createEditor({
      holder,
      plugins: [plugin, heading, media, separator],
      blockInsertAnimationMs: 0,
      data: {
        version: '2.0.0',
        blocks: [['before', 'Before'], ['anchor', text], ['after', 'After']].map(([id, value]) => ({
          id, type: 'paragraph', dataVersion: 1, data: { text: value },
        })),
      },
    })
    await Promise.all([...document.querySelectorAll('link[rel="stylesheet"]')].map(link => {
      if (link.sheet) return Promise.resolve()
      return new Promise((resolve, reject) => {
        link.addEventListener('load', resolve, { once: true })
        link.addEventListener('error', () => reject(new Error('Could not load a fixture stylesheet')), { once: true })
      })
    }))
    if (!editor.blocks.focus('anchor', { fieldKey: 'text', offset: 'start' })) throw new Error('Rejected focus')
  },

  async position(label, blockId) {
    await afterPaint()
    const container = blockId ? holder.querySelector('[data-block-id=' + JSON.stringify(blockId) + ']') : holder
    const control = [...container.querySelectorAll('button, input, [role="menuitem"]')].find(element =>
      (element.getAttribute('aria-label') ?? element.textContent.trim()) === label &&
      element.getClientRects().length > 0
    )
    if (!control) throw new Error('Missing visible control: ' + label)
    const { left, top, width, height } = control.getBoundingClientRect()
    const x = Math.round(left + width / 2)
    const y = Math.round(top + height / 2)
    if (!control.contains(document.elementFromPoint(x, y))) throw new Error('Control is not clickable: ' + label)
    return { x, y }
  },

  async prepareMediaTap() {
    await afterPaint()
    editor.blocks.focus('anchor', { fieldKey: 'text', offset: 'start' })
    const input = holder.querySelector('input[type="url"]')
    input.addEventListener('click', event => {
      if (event.isTrusted) input.dataset.taps = String(Number(input.dataset.taps ?? 0) + 1)
    })
    return this.position('Media URL')
  },
  mediaTaps: () => Number(holder.querySelector('input[type="url"]').dataset.taps ?? 0),
  toolbarBlock: () => holder.querySelector('.oe-toolbar').parentElement.dataset.blockId,

  pluginSettingsPlacement: () => {
    const toolbar = holder.querySelector('.oe-toolbar')
    const block = holder.querySelector('[data-block-id=anchor]')
    const trigger = block.querySelector('button[aria-label="Plugin settings"]')
    const panel = holder.querySelector('.oe-plugin-settings')
    const [add, tune] = toolbar.children
    return {
      toolbarButtons: toolbar.querySelectorAll('button').length,
      near: Math.abs(add.getBoundingClientRect().right - tune.getBoundingClientRect().left) <= 1,
      triggerBelow: !!trigger && trigger.getBoundingClientRect().top >= block.firstElementChild.getBoundingClientRect().bottom,
      panelBelow: !!trigger && !!panel && block.contains(panel) && panel.getBoundingClientRect().top >= trigger.getBoundingClientRect().bottom,
    }
  },
  visibleActions: () => [...holder.querySelectorAll('[data-action-id]')]
    .filter(element => element.getClientRects().length > 0).map(element => element.textContent.trim()),
  settingsBlocks: () => [...holder.querySelectorAll('button[aria-label="Plugin settings"]')]
    .filter(button => button.getBoundingClientRect().height > 0)
    .map(button => button.closest('[data-block-id]').dataset.blockId),
  async settingsUpdateResult() {
    await afterPaint()
    return { error: settingsPanelUpdateError, unhandled: unhandledSettingsErrors, canUndo: editor.canUndo }
  },
  setReadOnly: value => editor.setReadOnly(value),
  current: () => editor.blocks.currentId,
  focusedLabel: () => holder.ownerDocument.activeElement?.getAttribute('aria-label'),
  save: () => editor.save().blocks,
  undo: () => editor.undo(),
  redo: () => editor.redo(),
  dispose: () => editor.destroy(),
}
