import { createEditor } from '../../core/index.js'
import { createParagraphPlugin } from '../../plugins/paragraph/index.js'
import { CLIPBOARD_FRAGMENT_MIME } from '../../core/ClipboardFragment.js'

const sourceHolder = document.querySelector('#source')
const destinationHolder = document.querySelector('#destination')
const create = (holder, id, text) => createEditor({
  holder, injectStyles: true, plugins: [createParagraphPlugin()],
  data: { version: '2.0.0', blocks: [{ id, type: 'paragraph', dataVersion: 2, data: { text } }] },
})
const source = create(sourceHolder, 'source', '<b>Alpha</b> Bravo')
const destination = create(destinationHolder, 'destination', '')
const events = []
const controller = new AbortController()
// An independent application publishes only the standard formats through a
// genuine copy event. It does not use Rector, its fragment codec or a mock
// ClipboardData implementation. The user must actually select the source.
const htmlSource = document.querySelector('#outside-html-source')
htmlSource.addEventListener('copy', event => {
  const selected = htmlSource.value.slice(htmlSource.selectionStart, htmlSource.selectionEnd)
  if (!event.isTrusted || selected !== 'External bold and italic' || !event.clipboardData) return
  event.clipboardData.setData('text/plain', selected)
  event.clipboardData.setData('text/html', '<b>External bold</b> and <i>italic</i>')
  event.preventDefault()
}, { signal: controller.signal })
for (const type of ['copy', 'cut', 'paste']) {
  document.addEventListener(type, event => {
    // Cut can replace the source block before the event reaches document.
    // The dispatch path preserves the original owner even after detachment.
    const target = event.composedPath().find(node => node === sourceHolder || node === destinationHolder
      || node === document.querySelector('#outside-source') || node === htmlSource
      || node === document.querySelector('#outside-destination'))
    const data = event.clipboardData
    events.push({ type, target: target?.id ?? null, trusted: event.isTrusted,
      prevented: event.defaultPrevented, text: data?.getData('text/plain') ?? null,
      html: data?.getData('text/html') ?? null, fragment: data?.getData(CLIPBOARD_FRAGMENT_MIME) ?? null,
      formats: Array.from(data?.types ?? []) })
  }, { signal: controller.signal })
}
const state = editor => ({ blocks: editor.save().blocks, undo: editor.canUndo, redo: editor.canRedo })
window.__clipboardAudit = {
  read: () => ({ source: state(source), destination: state(destination),
    outside: document.querySelector('#outside-destination').value,
    selection: window.getSelection()?.toString(), events: structuredClone(events) }),
  destroy() { controller.abort(); try { destination.destroy() } finally { source.destroy() } },
}
