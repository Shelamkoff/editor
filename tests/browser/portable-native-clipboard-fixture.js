import { createEditor } from '../../core/index.js'
import { createParagraphPlugin } from '../../plugins/paragraph/index.js'
import { createMentionPlugin } from '../../inline-plugins/mention/index.js'
import { CLIPBOARD_FRAGMENT_MIME } from '../../core/ClipboardFragment.js'

const sourceHolder = document.querySelector('#source')
const destinationHolder = document.querySelector('#destination')
const complexHolder = document.querySelector('#complex-source')
const create = (holder, id, text, inline) => createEditor({
  holder, injectStyles: true, plugins: [createParagraphPlugin()],
  inlinePlugins: [createMentionPlugin({ injectStyles: false })],
  data: { version: '2.0.0', blocks: [{ id, type: 'paragraph', dataVersion: 2, data: { text }, ...(inline ? { inline } : {}) }] },
})
const source = create(sourceHolder, 'source', '<b>Alpha</b> Bravo')
const destination = create(destinationHolder, 'destination', '')
const complex = create(complexHolder, 'complex', '<b>Alpha</b> {{who}} Bravo', {
  who: { type: 'mention', dataVersion: 1, data: { id: 'person:42', name: 'Ada' } },
})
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
// An independent source exercises the fallback in every browser, even one
// which normally retains custom MIME. This witness never calls Rector's codec.
const canonicalSource = document.querySelector('#outside-canonical-source')
canonicalSource.addEventListener('copy', event => {
  const selected = canonicalSource.value.slice(canonicalSource.selectionStart, canonicalSource.selectionEnd)
  if (!event.isTrusted || selected !== 'Alpha @Ada Bravo' || !event.clipboardData) return
  const literal = '{"version":2,"parts":[{"kind":"rich-text","html":"<b>Alpha</b> {{who}} Bravo","inline":{"who":{"type":"mention","dataVersion":1,"data":{"id":"person:42","name":"Ada"}}}}]}'
  event.clipboardData.setData('text/plain', selected)
  event.clipboardData.setData('text/html', '<span data-rector-clipboard="' + btoa(literal) + '"></span><b>Alpha</b> @Ada Bravo')
  event.preventDefault()
}, { signal: controller.signal })

// Observe actual native HTML with the browser's parser, independently of
// the production carrier reader. Keep the raw HTML and MIME as evidence.
function carriersIn(html) {
  if (!html || !/data-rector-clipboard/i.test(html)) return []
  const template = document.createElement('template')
  template.innerHTML = html
  return [...template.content.querySelectorAll('[data-rector-clipboard]')].map(element => ({
    value: element.getAttribute('data-rector-clipboard'),
    valid: element.namespaceURI === 'http://www.w3.org/1999/xhtml' && element.localName === 'span' && !element.childNodes.length,
  }))
}
for (const type of ['copy', 'cut', 'paste']) {
  document.addEventListener(type, event => {
    // Cut can replace the source block before the event reaches document.
    // The dispatch path preserves the original owner even after detachment.
    const target = event.composedPath().find(node => node === sourceHolder || node === destinationHolder || node === complexHolder
      || node === document.querySelector('#outside-source') || node === htmlSource || node === canonicalSource
      || node === document.querySelector('#outside-destination'))
    const data = event.clipboardData
    const html = data?.getData('text/html') ?? null
    events.push({ type, target: target?.id ?? null, trusted: event.isTrusted,
      prevented: event.defaultPrevented, text: data?.getData('text/plain') ?? null,
      html, carriers: carriersIn(html), fragment: data?.getData(CLIPBOARD_FRAGMENT_MIME) ?? null,
      formats: Array.from(data?.types ?? []) })
  }, { signal: controller.signal })
}
const state = editor => ({ blocks: editor.save().blocks, undo: editor.canUndo, redo: editor.canRedo })
window.__clipboardAudit = {
  read: () => ({ source: state(source), complex: state(complex), destination: state(destination),
    outside: document.querySelector('#outside-destination').value,
    selection: window.getSelection()?.toString(), events: structuredClone(events) }),
  destroy() { controller.abort(); try { destination.destroy() } finally { try { complex.destroy() } finally { source.destroy() } } },
}
