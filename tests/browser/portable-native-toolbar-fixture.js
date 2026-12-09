import { createEditor } from '../../core/index.js'
import { createParagraphPlugin } from '../../plugins/paragraph/index.js'
import { createHeadingPlugin } from '../../plugins/heading/index.js'
import { createBoldTool } from '../../inline-tools/bold.js'
import { createAlignTool } from '../../inline-tools/align.js'

const holder = document.querySelector('#toolbar-owner')
const editor = createEditor({
  holder, injectStyles: true, plugins: [createParagraphPlugin(), createHeadingPlugin()],
  inlineTools: [createBoldTool('Bold'), createAlignTool({ left: 'Align left', center: 'Align center', right: 'Align right', justify: 'Align justify' })],
  data: { version: '2.0.0', blocks: [
    { id: 'a', type: 'heading', dataVersion: 2, data: { text: 'Alpha bravo', level: 2 } },
  ] },
})
const field = () => holder.querySelector('[data-block-id="a"] [contenteditable="true"]')
const events = []
const scope = new AbortController()
for (const type of ['keydown', 'focusin']) document.addEventListener(type, event => {
  events.push({ type, trusted: event.isTrusted, key: event.key ?? null,
    owner: event.target === field() ? 'author' : event.target.className ?? null })
}, { capture: true, signal: scope.signal })

// Read the actual browser's author interval. Do not install or reconstruct a
// Selection for the user gesture, or reuse Rector's offset conversion code.
const offset = (node, position) => {
  const element = field()
  if (!node || !element?.contains(node)) return null
  const range = document.createRange()
  range.selectNodeContents(element)
  range.setEnd(node, position)
  return range.toString().length
}
window.__toolbarAudit = {
  async ready() {
    const deadline = performance.now() + 10000
    while ([...document.querySelectorAll('link[rel="stylesheet"]')].some(link => !link.disabled && !link.sheet)) {
      if (performance.now() > deadline) throw new Error('Stylesheets did not load')
      await new Promise(resolve => setTimeout(resolve, 20))
    }
    await document.fonts?.ready
    await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))
  },
  read() {
    const native = document.getSelection()
    const active = document.activeElement
    return { blocks: editor.save().blocks, undo: editor.canUndo, redo: editor.canRedo,
      authorFocused: active === field(), focus: active?.className ?? null,
      levelFocused: active === holder.querySelector('.oe-inline-toolbar__level-select'),
      actionFocused: active?.dataset.actionId ?? null,
      toolFocused: active?.dataset.tool ?? null,
      alignFocused: active?.closest('.oe-inline-toolbar__align-panel') ? active.getAttribute('aria-label') : null,
      expanded: holder.querySelector('.oe-inline-toolbar__level-select')?.getAttribute('aria-expanded'),
      levels: [...holder.querySelectorAll('.oe-inline-toolbar__level-dropdown [data-action-id]')].map(item => ({
        id: item.dataset.actionId, checked: item.getAttribute('aria-checked'),
      })),
      native: { rangeCount: native.rangeCount, text: native.toString(),
        anchor: offset(native.anchorNode, native.anchorOffset), focus: offset(native.focusNode, native.focusOffset) },
      events: structuredClone(events) }
  },
  destroy() { scope.abort(); editor.destroy() },
}
