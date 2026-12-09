import { createEditor } from '../../core/index.js'
import { createParagraphPlugin } from '../../plugins/paragraph/index.js'
import { createBoldTool } from '../../inline-tools/bold.js'
import { createScriptTool } from '../../inline-tools/scriptTool.js'

const holder = document.querySelector('#selection-owner')
const format = new URL(location.href).searchParams.get('format') ?? 'bold'
if (!['bold', 'script'].includes(format)) throw new Error('Unknown native selection fixture format')
const tool = format === 'script' ? createScriptTool({ sup: 'Superscript', sub: 'Subscript', none: 'Normal' }) : createBoldTool('Bold')
const editor = createEditor({
  holder, injectStyles: true, plugins: [createParagraphPlugin()], inlineTools: [tool],
  data: { version: '2.0.0', blocks: [
    { id: 'a', type: 'paragraph', dataVersion: 2, data: { text: 'Alpha' } },
    { id: 'b', type: 'paragraph', dataVersion: 2, data: { text: 'Bravo' } },
  ] },
})
const field = id => holder.querySelector(`[data-block-id="${id}"] [contenteditable="true"]`)
const events = []
const scope = new AbortController()
for (const type of ['mousedown', 'mousemove', 'mouseup']) {
  document.addEventListener(type, event => {
    if (type !== 'mousemove' || event.buttons === 1) events.push({ type, trusted: event.isTrusted,
      blockId: event.target.closest?.('[data-block-id]')?.dataset.blockId ?? null,
      tool: event.target.closest?.('[data-tool]')?.dataset.tool ?? null,
      action: event.target.closest?.('.oe-inline-toolbar__script-panel button')?.getAttribute('aria-label') ?? null })
  }, { capture: true, signal: scope.signal })
}
const endpoint = (node, offset) => {
  const id = ['a', 'b'].find(id => field(id)?.contains(node))
  // The fixture uses plain Text leaves before the formatting action, so this
  // independent DOM observation does not reuse Rector's logical offset helper.
  return { id: id ?? null, offset, text: node?.textContent ?? null }
}
window.__selectionAudit = {
  async ready() {
    const deadline = performance.now() + 10000
    while ([...document.querySelectorAll('link[rel="stylesheet"]')].some(link => !link.disabled && !link.sheet)) {
      if (performance.now() > deadline) throw new Error('Stylesheets did not load')
      await new Promise(resolve => setTimeout(resolve, 20))
    }
    await document.fonts?.ready
    await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))
  },
  point(id, offset) {
    const range = document.createRange()
    range.setStart(field(id).firstChild, offset)
    range.collapse(true)
    const rect = range.getBoundingClientRect()
    if (!rect.height) throw new Error('The author field has no native caret geometry')
    return { x: Math.ceil(rect.left + 0.1), y: Math.floor(rect.top + rect.height / 2) }
  },
  read() {
    const native = document.getSelection()
    const highlight = globalThis.CSS?.highlights?.get('oe-cross-select-v2')
    return { blocks: editor.save().blocks, selected: editor.blocks.selectedIds(), undo: editor.canUndo, redo: editor.canRedo,
      native: { anchor: endpoint(native.anchorNode, native.anchorOffset), focus: endpoint(native.focusNode, native.focusOffset), text: native.toString() },
      highlight: highlight ? [...highlight].map(range => ({ start: endpoint(range.startContainer, range.startOffset),
        end: endpoint(range.endContainer, range.endOffset), text: range.toString() })) : [],
      events: structuredClone(events) }
  },
  destroy() { scope.abort(); editor.destroy() },
}
