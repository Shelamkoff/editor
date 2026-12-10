import './html-root-parity.js'
import { registerCommitFocusCases } from './regressions/commit-focus-ownership.js'
import { createColorSwatchPlugin } from '../../inline-plugins/color.js'
import { createMentionPlugin } from '../../inline-plugins/mention/index.js'
import { toTrustedHtml } from '../../shared/sanitize/trustedHtml.js'
import { createParagraphPlugin, createTablePlugin } from '../../plugins/index.js'
import { createCodePlugin } from '../../plugins/code/index.js'
import { getTextLength, restoreSelectionByOffsets } from '../../shared/textOffset.js'
import { CLIPBOARD_FRAGMENT_MIME, CLIPBOARD_FRAGMENT_VERSION } from '../../core/ClipboardFragment.js'
import { test, make, para, editableField, editorRoot, select, paste, assert, equal, texts, run } from './regressions/harness.js'
import { dispatchKey, selectAcross, decodeInline } from './native-input-helpers.js'

for (const backwards of [false, true]) {
  test(`physical Ctrl+X cuts the full ${backwards ? 'backward' : 'forward'} cross-block selection`, async () => {
    const editor = make([para('a', 'Alpha'), para('b', 'Bravo')])
    const first = editableField(editor, 'a')
    const last = editableField(editor, 'b')
    await selectAcross(editor, first, 2, last, 3, backwards)
    let cuts = 0
    editorRoot(editor).addEventListener('cut', event => { assert(event.isTrusted, 'native cut event was synthesized'); cuts++ }, { once: true })
    await dispatchKey('x', 'KeyX', 88, 2)
    equal(cuts, 1, 'native cut event was not delivered')
    equal(texts(editor), ['Alvo'])
    editor.undo()
    equal(texts(editor), ['Alpha', 'Bravo'])
    equal(editor.canUndo, false)
    editor.redo()
    equal(texts(editor), ['Alvo'])
  })
}

for (const backwards of [false, true]) {
  for (const operation of ['copy', 'cut']) {
    test(`native ${operation}/paste preserves a ${backwards ? 'backward' : 'forward'} fragment between independent editors`, async () => {
      const source = make([para('a', 'Alpha'), para('b', 'Bravo')])
      const destination = make([para('target', '')])
      await selectAcross(source, editableField(source, 'a'), 2, editableField(source, 'b'), 3, backwards)
      let copied = null
      editorRoot(source).addEventListener(operation, event => {
        assert(event.isTrusted, 'clipboard event was synthesized')
        copied = event.clipboardData.getData(CLIPBOARD_FRAGMENT_MIME)
      }, { once: true })
      await dispatchKey(operation === 'copy' ? 'c' : 'x', operation === 'copy' ? 'KeyC' : 'KeyX', operation === 'copy' ? 67 : 88, 2)
      assert(copied, 'native clipboard did not receive the private fragment')
      equal(texts(source), operation === 'copy' ? ['Alpha', 'Bravo'] : ['Alvo'])
      const target = editableField(destination, 'target')
      select(target, 0)
      let received = null
      editorRoot(destination).addEventListener('paste', event => {
        assert(event.isTrusted, 'paste event was synthesized')
        received = event.clipboardData.getData(CLIPBOARD_FRAGMENT_MIME)
      }, { once: true })
      await dispatchKey('v', 'KeyV', 86, 2)
      equal(received, copied, 'private MIME did not survive native clipboard transfer')
      equal(texts(destination), ['pha', 'Bra'])
      destination.undo()
      equal(texts(destination), [''])
      equal(destination.canUndo, false, 'native paste was not one history entry')
      destination.redo()
      equal(texts(destination), ['pha', 'Bra'])
      if (operation === 'cut') {
        source.undo()
        equal(texts(source), ['Alpha', 'Bravo'])
        equal(source.canUndo, false, 'native cut was not one history entry')
      }
    })
  }
}

test('native private clipboard carries only the selected atomic widget', async () => {
  const options = () => ({ inlinePlugins: [createColorSwatchPlugin()] })
  const source = make([para('widgets', 'A{{selected}}B{{outside}}C', { inline: {
    selected: { type: 'color', dataVersion: 1, data: { value: '#ff0000' } },
    outside: { type: 'color', dataVersion: 1, data: { value: '#00ff00' } },
  } })], options())
  const destination = make([para('target', '')], options())
  const field = editableField(source, 'widgets')
  field.focus()
  restoreSelectionByOffsets(field, 0, 3)
  let copied = null
  editorRoot(source).addEventListener('copy', event => {
    assert(event.isTrusted, 'widget copy event was synthesized')
    copied = JSON.parse(event.clipboardData.getData(CLIPBOARD_FRAGMENT_MIME))
  }, { once: true })
  await dispatchKey('c', 'KeyC', 67, 2)
  assert(copied, 'widget copy did not populate private MIME')
  const values = copied.parts.flatMap(part => Object.values(part.inline ?? {}).map(item => item.data.value))
  equal(values, ['#ff0000'], 'clipboard leaked an unselected widget payload')
  select(editableField(destination, 'target'), 0)
  await dispatchKey('v', 'KeyV', 86, 2)
  equal(decodeInline(destination), ['A#ff0000B'])
  const widget = editorRoot(destination).querySelector('[data-inline-plugin="color"]')
  assert(widget instanceof HTMLElement && widget.contentEditable === 'false', 'pasted widget lost its atomic projection')
  destination.undo()
  equal(texts(destination), [''])
  destination.redo()
  equal(decodeInline(destination), ['A#ff0000B'])
})

test('external multi-paragraph HTML replaces a local selection and is one Undo step', async () => {
  const editor = make([para('a', 'abcDEFghi')])
  const target = editableField(editor, 'a')
  select(target, 3, 6)
  await paste(target, {
    'text/html': '<p>X</p><p>Y</p>',
    'text/plain': 'X\nY',
  })
  equal(texts(editor), ['abcXghi', 'Y'], 'leading paragraph did not replace selected text')
  assert(editor.canUndo, 'HTML paste was not recorded as an authored edit')
  editor.undo()
  equal(texts(editor), ['abcDEFghi'], 'Undo must restore selected author text and remove inserted block')
  equal(editor.canUndo, false, 'the paste created more than one history entry')
  editor.redo()
  equal(texts(editor), ['abcXghi', 'Y'])
})

test('external structural-first HTML does not delete selected paragraph text', async () => {
  const editor = make([para('a', 'abcDEFghi')], {
    plugins: [createParagraphPlugin(), createTablePlugin()],
  })
  const target = editableField(editor, 'a')
  select(target, 3, 6)
  await paste(target, {
    'text/html': '<table><tr><td>Q</td></tr></table>',
    'text/plain': 'Q',
  })
  const blocks = editor.save().blocks
  equal(blocks.length, 2)
  equal(blocks[0].data.text, 'abcDEFghi', 'structural-first HTML erased selected author text')
  equal(blocks[1].type, 'table')
  equal(blocks[1].data.rows[0].cells[0].text, 'Q')
  editor.undo()
  equal(texts(editor), ['abcDEFghi'])
  equal(editor.canUndo, false)
  editor.redo()
  equal(editor.save().blocks[0].data.text, 'abcDEFghi')
  equal(editor.save().blocks[1].type, 'table')
})


test('failed owned Cut preserves both canonical model and native contenteditable text', async () => {
  const paragraph = createParagraphPlugin({ injectStyles: false })
  const failing = Object.freeze({
    ...paragraph,
    type: 'cut-failure',
    capabilities: Object.freeze({
      clipboard: Object.freeze({
        slice() { throw new Error('expected clipboard slice failure') },
      }),
    }),
  })
  const editor = make([{
    id: 'a', type: 'cut-failure', dataVersion: failing.schema.currentVersion,
    data: { text: 'Alpha' },
  }], { plugins: [paragraph, failing] })
  const field = editableField(editor, 'a')
  const before = editor.save().blocks
  select(field, 1, 4)
  let nativeCuts = 0
  editorRoot(editor).addEventListener('cut', event => {
    assert(event.isTrusted, 'Cut rejection was not tested with a native keyboard event')
    nativeCuts++
    assert(event.defaultPrevented, 'Rector failed to cancel destructive native Cut')
  }, { once: true })
  await dispatchKey('x', 'KeyX', 88, 2)
  equal(nativeCuts, 1)
  equal(field.textContent, 'Alpha', 'Browser removed selected text after rejected Cut')
  equal(editor.save().blocks, before, 'Rejected Cut mutated canonical model')
  equal(editor.canUndo, false, 'Rejected Cut created a history entry')
})

test('editor chrome button keeps native clipboard ownership with selected blocks', async () => {
  const editor = make([para('a', 'Alpha'), para('b', 'Bravo')])
  editor.blocks.select(['a'])
  const root = editorRoot(editor)
  const button = document.createElement('button')
  button.textContent = 'Independent auxiliary control'
  root.appendChild(button)
  const before = editor.save().blocks
  try {
    for (const type of ['copy', 'cut', 'paste']) {
      const clipboard = new DataTransfer()
      const event = new ClipboardEvent(type, {
        bubbles: true, cancelable: true, clipboardData: clipboard,
      })
      button.dispatchEvent(event)
      assert(!event.defaultPrevented,
        'editor chrome button lost native ' + type + ' ownership to an old selection')
      equal(clipboard.getData(CLIPBOARD_FRAGMENT_MIME), '',
        'editor exposed selected canonical block data to a toolbar button')
      equal(editor.save().blocks, before)
    }
  } finally {
    button.remove()
    editor.blocks.clearSelection()
  }
})


const externalClipboardFixtures = [
  { name: 'line breaks', text: 'Alpha<br>Bravo', expected: 'Alpha\nBravo' },
  { name: 'terminal authored break without caret padding', text: 'Alpha<br>', expected: 'Alpha\n' },
  { name: 'consecutive authored breaks', text: 'Alpha<br><br>Bravo', expected: 'Alpha\n\nBravo' },
  { name: 'mention label', text: 'A{{who}}B', mention: 'Ada', expected: 'A@AdaB' },
  { name: 'color label', text: 'A{{swatch}}B', color: '#ff0000', expected: 'A#ff0000B' },
  { name: 'visible RGB color', text: 'A{{swatch}}B', color: '#ff0000', expected: 'Argb(255, 0, 0)B',
    prepare(field) { field.querySelector('.oe-ip__label').textContent = 'rgb(255, 0, 0)' } },
  { name: 'escaped visible label', text: 'A{{who}}B', mention: '<b>Ada & Co</b>', expected: 'A@<b>Ada & Co</b>B' },
  { name: 'authored literal beside a widget', text: '{{literal}} A{{who}}B', mention: 'Ada', expected: '{{literal}} A@AdaB' },
]

function clipboardEditor(fixture) {
  const inline = {}
  if (fixture.mention !== undefined) inline.who = { type: 'mention', dataVersion: 1, data: { id: 'ada', name: fixture.mention } }
  if (fixture.color !== undefined) inline.swatch = { type: 'color', dataVersion: 1, data: { value: fixture.color } }
  const editor = make([para('source', fixture.text, { inline })], {
    inlinePlugins: [createMentionPlugin({ injectStyles: false }), createColorSwatchPlugin()],
  })
  const field = editableField(editor, 'source')
  fixture.prepare?.(field)
  return { editor, field }
}

function visibleClipboardText(root) {
  const clone = root.cloneNode(true)
  for (const br of clone.querySelectorAll('br')) br.replaceWith(document.createTextNode('\n'))
  return clone.textContent
}

function inspectStandardClipboard(html, expected) {
  const template = document.createElement('template')
  // Parse the actual output without sanitizing it in the assertion.
  template.innerHTML = toTrustedHtml(html, document)
  const root = template.content
  equal(visibleClipboardText(root), expected, 'Standard HTML changed the selected visible text')
  assert(!root.querySelector('script,style,template,iframe,object,embed,img,svg,math,form,input,textarea,select,option,button'),
    'Active markup or an internal control escaped into the standard clipboard')
  for (const element of root.querySelectorAll('*')) {
    for (const attribute of element.attributes) {
      assert(!/^on/i.test(attribute.name), 'An event handler escaped into the standard clipboard')
      assert(!/^(?:contenteditable|tabindex|role|data-inline-plugin|data-oe-inline-reference)$/i.test(attribute.name),
        'An internal projection attribute escaped into the standard clipboard')
    }
    for (const attribute of ['href', 'src', 'action', 'formaction', 'poster']) {
      if (!element.hasAttribute(attribute)) continue
      const url = new URL(element.getAttribute(attribute), location.href)
      assert(!['javascript:', 'vbscript:', 'data:', 'file:', 'filesystem:'].includes(url.protocol), 'An active URL escaped')
      assert(!url.username && !url.password, 'A credential URL escaped')
    }
  }
  return root
}

async function nativeStandardClipboard(editor, field, expected, { operation = 'copy', start = 0, end = getTextLength(field), backwards = false } = {}) {
  field.focus()
  restoreSelectionByOffsets(field, start, end)
  if (backwards) {
    const selection = window.getSelection()
    selection.setBaseAndExtent(selection.focusNode, selection.focusOffset, selection.anchorNode, selection.anchorOffset)
  }
  let copied = null
  const capture = event => {
    copied = { trusted: event.isTrusted, prevented: event.defaultPrevented,
      text: event.clipboardData.getData('text/plain'), html: event.clipboardData.getData('text/html'),
      fragment: event.clipboardData.getData(CLIPBOARD_FRAGMENT_MIME) }
  }
  const root = editorRoot(editor)
  root.addEventListener(operation, capture, { once: true })
  try {
    await dispatchKey(operation === 'copy' ? 'c' : 'x', operation === 'copy' ? 'KeyC' : 'KeyX', operation === 'copy' ? 67 : 88, 2)
  } finally { root.removeEventListener(operation, capture) }
  assert(copied?.trusted && copied.prevented, 'The editor did not own the real native clipboard event')
  equal(copied.text, expected, 'Standard text/plain changed the selected visible text')
  assert(copied.html, 'Standard text/html is missing')
  assert(copied.fragment, 'Private fragment is missing')
  JSON.parse(copied.fragment)
  return { ...copied, parsed: inspectStandardClipboard(copied.html, expected) }
}

for (const operation of ['copy', 'cut']) for (const fixture of externalClipboardFixtures) {
  test(`external standard clipboard ${operation} preserves ${fixture.name}`, async () => {
    const { editor, field } = clipboardEditor(fixture)
    const before = editor.save().blocks
    await nativeStandardClipboard(editor, field, fixture.expected, { operation })
    if (operation === 'copy') {
      equal(editor.save().blocks, before, 'Copy changed the canonical source')
      equal([editor.canUndo, editor.canRedo], [false, false], 'Copy created history')
    } else {
      const after = editor.save().blocks
      equal(texts(editor), [''], 'Cut did not delete exactly the selected source content')
      equal([editor.canUndo, editor.canRedo], [true, false])
      editor.undo()
      equal(editor.save().blocks, before, 'Cut Undo did not restore the source')
      equal(editor.canUndo, false, 'Cut was not one history entry')
      editor.redo()
      equal(editor.save().blocks, after, 'Cut Redo changed the canonical result')
    }
  })
}

for (const backwards of [false, true]) test(`external standard clipboard preserves marks in a ${backwards ? 'backward' : 'forward'} partial selection`, async () => {
  const { editor, field } = clipboardEditor({ text: '<b>XXAlpha</b><i>BravoYY</i>' })
  const before = editor.save().blocks
  const copied = await nativeStandardClipboard(editor, field, 'AlphaBravo', { start: 2, end: 12, backwards })
  equal(copied.parsed.querySelector('b,strong')?.textContent, 'Alpha')
  equal(copied.parsed.querySelector('i,em')?.textContent, 'Bravo')
  equal(editor.save().blocks, before)
  equal([editor.canUndo, editor.canRedo], [false, false])
})

test('external standard clipboard retains enclosing marks and links when pasted into another editing host', async () => {
  const { editor, field } = clipboardEditor({ text: '<a href="https://example.test/story"><b>XXA</b>{{who}}<i>B<br>TailYY</i></a>', mention: 'Ada' })
  const before = editor.save().blocks
  const expected = 'A@AdaB\nTail'
  const copied = await nativeStandardClipboard(editor, field, expected, { start: 2, end: getTextLength(field) - 2 })
  const inspectMarks = root => {
    equal(root.querySelector('a')?.getAttribute('href'), 'https://example.test/story')
    equal(root.querySelector('b,strong')?.textContent, 'A')
    equal(root.querySelector('i,em')?.textContent, 'BTail')
    equal(root.querySelectorAll('br').length, 1)
  }
  inspectMarks(copied.parsed)
  const external = document.createElement('div')
  external.contentEditable = 'true'
  external.style.cssText = 'min-height:50px;white-space:pre-wrap'
  document.body.append(external)
  try {
    let received = null
    external.addEventListener('paste', event => {
      received = { trusted: event.isTrusted, text: event.clipboardData.getData('text/plain'), html: event.clipboardData.getData('text/html') }
    }, { once: true })
    external.focus(); restoreSelectionByOffsets(external, 0, 0)
    await dispatchKey('v', 'KeyV', 86, 2)
    assert(received?.trusted, 'Paste into the independent editing host was not native')
    equal(received.text, expected)
    inspectStandardClipboard(received.html, expected)
    equal(visibleClipboardText(external), expected)
    inspectMarks(external)
    equal(editor.save().blocks, before)
    equal([editor.canUndo, editor.canRedo], [false, false])
  } finally { external.remove() }
})

test('external standard clipboard excludes controls and nested editing hosts between logical endpoints', async () => {
  const { editor, field } = clipboardEditor({ text: 'A{{who}}B', mention: 'Ada' })
  const widget = field.querySelector('[data-inline-plugin]')
  for (const [tag, attributes] of [['button', {}], ['input', {}], ['textarea', {}], ['select', {}], ['span', { role: 'button' }], ['span', { contenteditable: 'true' }], ['span', { contenteditable: 'false' }], ['span', { hidden: '' }]]) {
    const control = document.createElement(tag)
    for (const [key, value] of Object.entries(attributes)) control.setAttribute(key, value)
    control.textContent = 'DO_NOT_EXPORT'
    widget.after(control)
  }
  const button = document.createElement('button'); button.textContent = 'DO_NOT_EXPORT'; widget.append(button)
  const before = editor.save().blocks
  await nativeStandardClipboard(editor, field, 'A@AdaB')
  equal(editor.save().blocks, before)
  equal([editor.canUndo, editor.canRedo], [false, false])
})

for (const kind of ['inert', 'aria-hidden', 'multiline', 'locked-label']) test(`external standard clipboard preserves a visible ${kind} atomic label`, async () => {
  const { editor, field } = clipboardEditor({ text: 'A{{who}}B', mention: 'Ada' })
  const widget = field.querySelector('[data-inline-plugin]'), label = document.createElement('span')
  label.textContent = '@Ada'
  if (kind === 'inert') label.setAttribute('inert', '')
  if (kind === 'aria-hidden') label.setAttribute('aria-hidden', 'true')
  if (kind === 'locked-label') label.contentEditable = 'false'
  if (kind === 'multiline') label.append(document.createElement('br'), document.createTextNode('Byron'))
  widget.replaceChildren(label)
  const before = editor.save().blocks
  await nativeStandardClipboard(editor, field, kind === 'multiline' ? 'A@Ada\nByronB' : 'A@AdaB')
  equal(editor.save().blocks, before)
  equal([editor.canUndo, editor.canRedo], [false, false])
})

function customCssClipboardWidget(kind) {
  const color = createColorSwatchPlugin()
  return Object.freeze({
    ...color,
    type: 'css-clipboard-label',
    setup(runtimeContext) {
      const runtime = color.setup(runtimeContext)
      return {
        ...runtime,
        create(id, initial, context) {
          const instance = runtime.create(id, initial, context)
          const doc = runtimeContext.ownerDocument
          const hidden = doc.createElement('span')
          hidden.className = 'clipboard-hidden-label'
          hidden.textContent = 'INTERNAL'
          if (kind === 'display:none') hidden.style.display = 'none'
          else {
            hidden.style.visibility = 'hidden'
            // Visibility can be restored by a descendant; dropping the whole
            // hidden ancestor would incorrectly discard this visible text.
            const visible = doc.createElement('span')
            visible.className = 'clipboard-visible-child'
            visible.style.visibility = 'visible'
            visible.textContent = 'VISIBLE'
            hidden.append(visible)
          }
          const control = doc.createElement('button')
          control.type = 'button'
          control.textContent = 'CONTROL'
          control.style.display = 'none'
          instance.element.append(hidden, control)
          return instance
        },
      }
    },
  })
}

async function captureNativeClipboard(element, operation) {
  let observed = null
  const capture = event => {
    observed = { trusted: event.isTrusted, prevented: event.defaultPrevented,
      text: event.clipboardData.getData('text/plain'), html: event.clipboardData.getData('text/html'),
      fragment: event.clipboardData.getData(CLIPBOARD_FRAGMENT_MIME) }
  }
  const [key, code, keyCode] = operation === 'copy' ? ['c', 'KeyC', 67]
    : operation === 'cut' ? ['x', 'KeyX', 88] : ['v', 'KeyV', 86]
  element.addEventListener(operation, capture, { once: true })
  try { await dispatchKey(key, code, keyCode, 2) }
  finally { element.removeEventListener(operation, capture) }
  assert(observed?.trusted, `The ${operation} control did not receive a trusted native clipboard event`)
  return observed
}

function selectNativeHostContents(element) {
  element.focus()
  const range = element.ownerDocument.createRange()
  range.selectNodeContents(element)
  const selection = element.ownerDocument.defaultView.getSelection()
  selection.removeAllRanges()
  selection.addRange(range)
}

for (const kind of ['display:none', 'visibility:hidden']) for (const operation of ['copy', 'cut']) {
  const description = kind === 'display:none' ? 'display:none descendants'
    : 'visibility:hidden text while preserving visible descendants'
  test(`custom widget clipboard ${operation} excludes ${description}`, async () => {
    const expected = kind === 'display:none' ? 'A#ff0000B' : 'A#ff0000VISIBLEB'
    const editor = make([para('source', 'A{{badge}}B', { inline: {
      badge: { type: 'css-clipboard-label', dataVersion: 1, data: { value: '#ff0000' } },
    } })], { inlinePlugins: [customCssClipboardWidget(kind)] })
    const field = editableField(editor, 'source')
    const before = editor.save().blocks
    const control = document.createElement('div'), receiver = document.createElement('div')
    for (const host of [control, receiver]) {
      host.contentEditable = 'true'
      host.style.cssText = 'display:block;min-height:24px;white-space:pre-wrap'
      document.body.append(host)
    }
    control.append(...[...field.childNodes].map(node => node.cloneNode(true)))
    const diagnostics = { kind, operation, expected }
    try {
      const state = host => {
        const hidden = host.querySelector('.clipboard-hidden-label')
        const visible = host.querySelector('.clipboard-visible-child')
        return { visibleText: host.innerText, html: host.innerHTML,
          connected: host.isConnected, width: host.getBoundingClientRect().width,
          hidden: { display: getComputedStyle(hidden).display, visibility: getComputedStyle(hidden).visibility },
          visibleChild: visible ? { visibility: getComputedStyle(visible).visibility, text: visible.textContent } : null,
          controlDisplay: getComputedStyle(host.querySelector('button')).display }
      }
      diagnostics.source = state(field)
      diagnostics.controlBefore = state(control)
      for (const observed of [diagnostics.source, diagnostics.controlBefore]) {
        assert(observed.connected && observed.width > 0, 'CSS clipboard visibility control is not rendered')
        equal(observed.visibleText, expected, 'CSS clipboard source visibility setup differs from the intended label')
        equal(observed.controlDisplay, 'none')
        if (kind === 'display:none') equal(observed.hidden.display, 'none')
        else {
          equal(observed.hidden.visibility, 'hidden')
          equal(observed.visibleChild, { visibility: 'visible', text: 'VISIBLE' })
        }
      }
      selectNativeHostContents(control)
      diagnostics.controlCopy = await captureNativeClipboard(control, operation)
      assert(!diagnostics.controlCopy.prevented, 'The independent clipboard control was intercepted')
      selectNativeHostContents(receiver)
      diagnostics.controlPaste = await captureNativeClipboard(receiver, 'paste')
      diagnostics.controlPastedHtml = receiver.innerHTML
      diagnostics.controlPastedVisibleText = receiver.innerText
      assert(!diagnostics.controlPaste.prevented, 'The independent native paste was intercepted')
      equal(diagnostics.controlPaste.text, expected, 'Native browser clipboard control did not preserve the visible label')
      equal(diagnostics.controlPastedVisibleText, expected, 'Native browser paste control changed visible text')
      equal(diagnostics.controlPaste.fragment, '', 'The independent control acquired editor private MIME')
      equal(editor.save().blocks, before, 'Independent clipboard control changed the source editor')
      equal([editor.canUndo, editor.canRedo], [false, false])

      receiver.replaceChildren()
      field.focus()
      equal(getTextLength(field), 3, 'The custom widget is not one atomic parent-field unit')
      restoreSelectionByOffsets(field, 0, getTextLength(field))
      diagnostics.copied = await captureNativeClipboard(editorRoot(editor), operation)
      assert(diagnostics.copied.prevented, 'The editor did not own the native clipboard event')
      equal(JSON.parse(diagnostics.copied.fragment), { version: CLIPBOARD_FRAGMENT_VERSION,
        parts: [{ kind: 'rich-text', html: before[0].data.text, inline: before[0].inline }] },
      'Custom widget clipboard changed the canonical private fragment')
      selectNativeHostContents(receiver)
      diagnostics.pasted = await captureNativeClipboard(receiver, 'paste')
      diagnostics.pastedHtml = receiver.innerHTML
      diagnostics.pastedVisibleText = receiver.innerText
      assert(!diagnostics.pasted.prevented, 'The external native paste was intercepted')
      equal(diagnostics.pasted.fragment, diagnostics.copied.fragment, 'Private MIME changed during native clipboard transport')
      const after = editor.save().blocks
      diagnostics.after = { blocks: after, canUndo: editor.canUndo, canRedo: editor.canRedo }
      if (operation === 'copy') {
        equal(after, before, 'Custom widget Copy changed canonical source data')
        equal([editor.canUndo, editor.canRedo], [false, false])
      } else {
        equal(after.length, 1)
        equal(after[0].data.text, '', 'Custom widget Cut left selected author text')
        equal(Object.keys(after[0].inline ?? {}), [], 'Custom widget Cut retained selected inline data')
        equal([editor.canUndo, editor.canRedo], [true, false])
        editor.undo()
        equal(editor.save().blocks, before, 'Custom widget Cut Undo changed the original payload')
        equal(editor.canUndo, false, 'Custom widget Cut was not one history entry')
        editor.redo()
        equal(editor.save().blocks, after, 'Custom widget Cut Redo changed its canonical result')
      }
      // Inspect both the captured export and the real browser transport only
      // after recording controls and validating the unchanged private contract.
      equal(diagnostics.copied.text, expected, 'Custom widget standard text/plain exposed CSS-hidden text')
      inspectStandardClipboard(diagnostics.copied.html, expected)
      equal(diagnostics.pasted.text, expected, 'Custom widget native clipboard transport exposed CSS-hidden text')
      equal(diagnostics.pastedVisibleText, expected, 'Custom widget external paste exposed CSS-hidden text')
    } catch (error) {
      diagnostics.failureStack = error?.stack ?? String(error)
      throw new Error(`${error?.message ?? String(error)}\nCustom widget clipboard diagnostics: ${JSON.stringify(diagnostics)}`, { cause: error })
    } finally { control.remove(); receiver.remove() }
  })
}

// The continuation cases exercise two public selection routes independently
// of the single-field cases above. Clipboard delivery is trusted native input;
// selectAcross is only the existing deterministic selection arrangement.
function assertCssClipboardSegments(text, segments, label) {
  assert(!text.includes('INTERNAL') && !text.includes('CONTROL'), `${label} exposed CSS-hidden text`)
  if (segments.length === 1) {
    equal(text, segments[0], `${label} changed the visible selected label`)
    return { before: '', between: '', after: '' }
  }
  // Preserve literal segments exactly. Only paragraph boundaries may contain
  // CR/LF; record them without imposing a new paragraph-separator contract.
  const first = text.indexOf(segments[0])
  assert(first >= 0, `${label} lost the first visible selected segment`)
  const endFirst = first + segments[0].length
  const second = text.indexOf(segments[1], endFirst)
  assert(second >= 0, `${label} lost the last visible selected segment`)
  const separators = { before: text.slice(0, first), between: text.slice(endFirst, second),
    after: text.slice(second + segments[1].length) }
  for (const value of Object.values(separators)) {
    assert(/^[\r\n]*$/.test(value), `${label} added or changed selected content outside paragraph boundaries`)
  }
  return separators
}

function cssClipboardVisibility(host) {
  const hidden = host.querySelector('.clipboard-hidden-label')
  const visible = host.querySelector('.clipboard-visible-child')
  const control = host.querySelector('button')
  assert(hidden && control, 'Custom widget visibility fixture is incomplete')
  return { html: host.innerHTML, visibleText: host.innerText, connected: host.isConnected,
    width: host.getBoundingClientRect().width,
    hidden: { display: getComputedStyle(hidden).display, visibility: getComputedStyle(hidden).visibility },
    visibleChild: visible ? { visibility: getComputedStyle(visible).visibility, text: visible.textContent } : null,
    controlDisplay: getComputedStyle(control).display }
}

function assertCssClipboardHtml(html, segments, label) {
  assert(html, `${label} is missing`)
  assert(!html.includes('INTERNAL') && !html.includes('CONTROL'), `${label} exposed CSS-hidden text`)
  const template = document.createElement('template')
  // Inspect the actual transferred HTML without sanitizing the observation.
  template.innerHTML = toTrustedHtml(html, document)
  return assertCssClipboardSegments(visibleClipboardText(template.content), segments, label)
}

for (const path of ['whole-block', 'cross-field']) {
  for (const kind of ['display:none', 'visibility:hidden']) for (const operation of ['copy', 'cut']) {
    const description = kind === 'display:none' ? 'display:none descendants'
      : 'visibility:hidden text while preserving visible descendants'
    test(`${path} custom widget clipboard ${operation} excludes ${description}`, async () => {
      const crossField = path === 'cross-field'
      const visible = kind === 'display:none' ? '' : 'VISIBLE'
      const segments = [`A#ff0000${visible}B`, ...(crossField ? ['C'] : [])]
      const editor = make([
        para('source', `${crossField ? 'XX' : ''}A{{badge}}B`, { inline: {
          badge: { type: 'css-clipboard-label', dataVersion: 1, data: { value: '#ff0000' } },
        } }),
        ...(crossField ? [para('end', 'CYY')] : []),
        para('outside', 'KEEP{{outside}}TAIL', { inline: {
          outside: { type: 'css-clipboard-label', dataVersion: 1, data: { value: '#00ff00' } },
        } }),
      ], { inlinePlugins: [customCssClipboardWidget(kind)] })
      const field = editableField(editor, 'source')
      const end = crossField ? editableField(editor, 'end') : null
      const before = editor.save().blocks
      const control = document.createElement('div'), receiver = document.createElement('div')
      for (const host of [control, receiver]) {
        host.contentEditable = 'true'
        host.style.cssText = 'display:block;min-height:24px;white-space:pre-wrap'
        document.body.append(host)
      }
      const controlFields = crossField ? [field, end].map(element => {
        const clone = element.cloneNode(true)
        // One independent native editing host, with the same two paragraph
        // projections. Widget atomic contenteditable=false remains intact.
        clone.removeAttribute('contenteditable')
        control.append(clone)
        return clone
      }) : [control]
      if (!crossField) control.append(...[...field.childNodes].map(node => node.cloneNode(true)))
      const diagnostics = { path, kind, operation, segments, sourceBefore: before,
        sourceFields: [field.innerHTML, ...(end ? [end.innerHTML] : [])], controlBefore: control.innerHTML }
      try {
        diagnostics.phase = 'independent-visibility-control'
        diagnostics.sourceVisibility = cssClipboardVisibility(field)
        diagnostics.controlVisibility = cssClipboardVisibility(controlFields[0])
        for (const observed of [diagnostics.sourceVisibility, diagnostics.controlVisibility]) {
          assert(observed.connected && observed.width > 0, 'CSS clipboard presentation is not rendered')
          equal(observed.visibleText, `${crossField ? 'XX' : ''}${segments[0]}`,
            'CSS clipboard visible source setup differs from the selected label')
          equal(observed.controlDisplay, 'none')
          if (kind === 'display:none') equal(observed.hidden.display, 'none')
          else {
            equal(observed.hidden.visibility, 'hidden')
            equal(observed.visibleChild, { visibility: 'visible', text: 'VISIBLE' })
          }
        }
        if (crossField) {
          equal(controlFields[0].firstChild?.nodeType, 3)
          equal(controlFields[0].firstChild.textContent, 'XXA')
          equal(controlFields[1].firstChild?.nodeType, 3)
          equal(controlFields[1].firstChild.textContent, 'CYY')
          control.focus()
          const range = document.createRange()
          range.setStart(controlFields[0].firstChild, 2)
          range.setEnd(controlFields[1].firstChild, 1)
          const native = window.getSelection()
          native.removeAllRanges(); native.addRange(range)
          assert(document.activeElement === control, 'Independent cross-field control did not own focus')
          assert(native.anchorNode === controlFields[0].firstChild && native.anchorOffset === 2
            && native.focusNode === controlFields[1].firstChild && native.focusOffset === 1,
          'Independent native selection did not retain the intended paragraph endpoints')
        } else selectNativeHostContents(control)
        diagnostics.controlCopy = await captureNativeClipboard(control, operation)
        assert(!diagnostics.controlCopy.prevented, 'Independent clipboard control was intercepted')
        selectNativeHostContents(receiver)
        diagnostics.controlPaste = await captureNativeClipboard(receiver, 'paste')
        diagnostics.controlPastedHtml = receiver.innerHTML
        diagnostics.controlPastedVisibleText = receiver.innerText
        assert(!diagnostics.controlPaste.prevented, 'Independent native paste was intercepted')
        equal(diagnostics.controlPaste.fragment, '', 'Independent native control acquired editor private MIME')
        diagnostics.controlSeparators = {
          plain: assertCssClipboardSegments(diagnostics.controlPaste.text, segments, 'Independent native clipboard control'),
          rendered: assertCssClipboardSegments(receiver.innerText, segments, 'Independent native pasted control'),
        }
        equal(editor.save().blocks, before, 'Independent native control changed source data')
        equal([editor.canUndo, editor.canRedo], [false, false])

        diagnostics.phase = 'public-source-selection'
        receiver.replaceChildren()
        if (crossField) {
          equal(getTextLength(field), 5)
          equal(getTextLength(end), 3)
          await selectAcross(editor, field, 2, end, 1)
          const native = window.getSelection()
          assert(native.anchorNode === field.firstChild && native.anchorOffset === 2
            && native.focusNode === end.firstChild && native.focusOffset === 1,
          'Cross-field source selection did not retain the intended logical endpoints')
          equal(editor.blocks.selectedIds(), ['source', 'end'])
        } else {
          editor.blocks.focus('source', { offset: 0 })
          editor.blocks.select(['source'])
          equal(editor.blocks.selectedIds(), ['source'])
          const native = window.getSelection()
          assert(native.rangeCount === 1 && native.isCollapsed && field.contains(native.anchorNode),
            'Whole-block clipboard setup lost the independent collapsed source caret')
        }
        assert(document.activeElement === field, 'Source field did not own native clipboard focus')
        diagnostics.selectedIds = editor.blocks.selectedIds()
        diagnostics.phase = 'source-native-clipboard'
        diagnostics.copied = await captureNativeClipboard(editorRoot(editor), operation)
        assert(diagnostics.copied.prevented, 'Editor did not own the native clipboard event')
        const { type, dataVersion, data, tunes, inline } = before[0]
        const expectedParts = crossField
          ? [{ kind: 'rich-text', html: 'A{{badge}}B', inline }, { kind: 'rich-text', html: 'C' }]
          : [{ kind: 'block', block: { type, dataVersion, data, inline,
            ...(tunes === undefined ? {} : { tunes }) } }]
        equal(JSON.parse(diagnostics.copied.fragment), { version: CLIPBOARD_FRAGMENT_VERSION, parts: expectedParts },
          'CSS clipboard selection changed the exact canonical private fragment')
        selectNativeHostContents(receiver)
        diagnostics.pasted = await captureNativeClipboard(receiver, 'paste')
        diagnostics.pastedHtml = receiver.innerHTML
        diagnostics.pastedVisibleText = receiver.innerText
        assert(!diagnostics.pasted.prevented, 'External native paste was intercepted')
        equal(diagnostics.pasted.fragment, diagnostics.copied.fragment, 'Private MIME changed during native transport')

        diagnostics.phase = 'source-history-contract'
        const after = editor.save().blocks
        diagnostics.sourceAfter = after
        if (operation === 'copy') {
          equal(after, before, 'CSS clipboard Copy changed source data')
          equal([editor.canUndo, editor.canRedo], [false, false])
        } else {
          if (crossField) {
            equal(after.length, 2)
            equal(after[0].id, 'source')
            equal(after[0].data, { ...before[0].data, text: 'XXYY' })
            equal(after[0].tunes, before[0].tunes)
            equal(Object.keys(after[0].inline ?? {}), [], 'Cross-field Cut retained selected inline data')
            equal(after[1], before.at(-1), 'Cross-field Cut changed the unselected block or widget')
          } else equal(after, [before[1]], 'Whole-block Cut changed the unselected block or widget')
          equal([editor.canUndo, editor.canRedo], [true, false])
          editor.undo()
          equal(editor.save().blocks, before, 'CSS clipboard Cut Undo changed the original payload')
          equal([editor.canUndo, editor.canRedo], [false, true], 'CSS clipboard Cut was not one history entry')
          editor.redo()
          equal(editor.save().blocks, after, 'CSS clipboard Cut Redo changed its canonical result')
          equal([editor.canUndo, editor.canRedo], [true, false])
        }
        // Validate ownership/private transport/one-step Cut history before the
        // output regression assertion so a RED cannot hide an arrange failure.
        diagnostics.phase = 'standard-visible-output'
        diagnostics.sourceSeparators = {
          plain: assertCssClipboardSegments(diagnostics.copied.text, segments, `${path} standard text/plain`),
          html: assertCssClipboardHtml(diagnostics.copied.html, segments, `${path} standard text/html`),
          pastedPlain: assertCssClipboardSegments(diagnostics.pasted.text, segments, `${path} native pasted text/plain`),
          pastedHtml: assertCssClipboardHtml(diagnostics.pasted.html, segments, `${path} native pasted text/html`),
          rendered: assertCssClipboardSegments(receiver.innerText, segments, `${path} external pasted visible text`),
          renderedHtml: assertCssClipboardHtml(receiver.innerHTML, segments, `${path} external pasted HTML`),
        }
      } catch (error) {
        diagnostics.failureStack = error?.stack ?? String(error)
        throw new Error(`${error?.message ?? String(error)}\nAdditional clipboard path diagnostics: ${JSON.stringify(diagnostics)}`, { cause: error })
      } finally { control.remove(); receiver.remove() }
    })
  }
}

function classVisibleClipboardWidget() {
  const definition = customCssClipboardWidget('visibility:hidden')
  return Object.freeze({
    ...definition,
    setup(context) {
      const runtime = definition.setup(context)
      return {
        ...runtime,
        create(id, initial, options) {
          const instance = runtime.create(id, initial, options)
          const visible = instance.element.querySelector('.clipboard-visible-child')
          assert(visible, 'Class visibility widget is missing its visible child')
          visible.style.removeProperty('visibility')
          visible.classList.add('clipboard-class-visible-child')
          return instance
        },
      }
    },
  })
}

for (const path of ['whole-block', 'cross-field']) {
  test(path + ' custom widget clipboard copy preserves a class-visible child in HTML-rich Paste', async () => {
    const crossField = path === 'cross-field'
    const segments = ['A#ff0000VISIBLEB', ...(crossField ? ['C'] : [])]
    const style = document.createElement('style')
    style.textContent = '.clipboard-class-visible-child { visibility: visible; }'
    const control = document.createElement('div'), receiver = document.createElement('div')
    const diagnostics = { path, segments }
    try {
      document.head.append(style)
      const editor = make([
        para('source', (crossField ? 'XX' : '') + 'A{{badge}}B', { inline: {
          badge: { type: 'css-clipboard-label', dataVersion: 1, data: { value: '#ff0000' } },
        } }),
        ...(crossField ? [para('end', 'CYY')] : []),
        para('outside', 'KEEP'),
      ], { inlinePlugins: [classVisibleClipboardWidget()] })
      const field = editableField(editor, 'source')
      const end = crossField ? editableField(editor, 'end') : null
      const before = editor.save().blocks
      diagnostics.sourceBefore = before
      for (const host of [control, receiver]) {
        host.contentEditable = 'true'
        host.style.cssText = 'display:block;min-height:24px;white-space:pre-wrap'
        document.body.append(host)
      }
      const controlFields = crossField ? [field, end].map(element => {
        const clone = element.cloneNode(true)
        clone.removeAttribute('contenteditable')
        control.append(clone)
        return clone
      }) : [control]
      if (!crossField) control.append(...[...field.childNodes].map(node => node.cloneNode(true)))

      diagnostics.phase = 'independent-class-visibility-control'
      diagnostics.visibility = [field, controlFields[0]].map(host => ({
        ...cssClipboardVisibility(host),
        childInlineVisibility: host.querySelector('.clipboard-visible-child').style.visibility,
        childHasVisibleClass: host.querySelector('.clipboard-visible-child').classList.contains('clipboard-class-visible-child'),
      }))
      for (const observed of diagnostics.visibility) {
        assert(observed.connected && observed.width > 0, 'Class visibility clipboard fixture is not rendered')
        equal(observed.visibleText, (crossField ? 'XX' : '') + segments[0])
        equal(observed.hidden.visibility, 'hidden')
        equal(observed.visibleChild, { visibility: 'visible', text: 'VISIBLE' })
        equal(observed.childInlineVisibility, '', 'The visible child must depend on its CSS class')
        equal(observed.childHasVisibleClass, true)
        equal(observed.controlDisplay, 'none')
      }
      if (crossField) {
        equal(controlFields[0].firstChild?.nodeType, 3)
        equal(controlFields[0].firstChild.textContent, 'XXA')
        equal(controlFields[1].firstChild?.nodeType, 3)
        equal(controlFields[1].firstChild.textContent, 'CYY')
        control.focus()
        const range = document.createRange()
        range.setStart(controlFields[0].firstChild, 2)
        range.setEnd(controlFields[1].firstChild, 1)
        const native = window.getSelection()
        native.removeAllRanges(); native.addRange(range)
        assert(document.activeElement === control
          && native.anchorNode === controlFields[0].firstChild && native.anchorOffset === 2
          && native.focusNode === controlFields[1].firstChild && native.focusOffset === 1,
        'Independent class visibility control did not retain its native selection')
      } else selectNativeHostContents(control)
      diagnostics.controlCopy = await captureNativeClipboard(control, 'copy')
      assert(!diagnostics.controlCopy.prevented, 'Independent class visibility Copy was intercepted')
      selectNativeHostContents(receiver)
      diagnostics.controlPaste = await captureNativeClipboard(receiver, 'paste')
      diagnostics.controlPastedHtml = receiver.innerHTML
      diagnostics.controlPastedVisibleText = receiver.innerText
      assert(!diagnostics.controlPaste.prevented, 'Independent class visibility Paste was intercepted')
      equal(diagnostics.controlPaste.fragment, '')
      diagnostics.controlSeparators = {
        plain: assertCssClipboardSegments(diagnostics.controlPaste.text, segments, 'Independent class visibility native clipboard'),
        rendered: assertCssClipboardSegments(receiver.innerText, segments, 'Independent class visibility native HTML-rich Paste'),
      }
      equal(editor.save().blocks, before)
      equal([editor.canUndo, editor.canRedo], [false, false])

      diagnostics.phase = 'public-source-selection'
      receiver.replaceChildren()
      if (crossField) {
        equal(getTextLength(field), 5)
        equal(getTextLength(end), 3)
        await selectAcross(editor, field, 2, end, 1)
        const native = window.getSelection()
        assert(native.anchorNode === field.firstChild && native.anchorOffset === 2
          && native.focusNode === end.firstChild && native.focusOffset === 1,
        'Class visibility cross-field source selection changed its endpoints')
        equal(editor.blocks.selectedIds(), ['source', 'end'])
      } else {
        editor.blocks.focus('source', { offset: 0 })
        editor.blocks.select(['source'])
        equal(editor.blocks.selectedIds(), ['source'])
        const native = window.getSelection()
        assert(native.rangeCount === 1 && native.isCollapsed && field.contains(native.anchorNode),
          'Class visibility whole-block selection lost its owned collapsed caret')
      }
      assert(document.activeElement === field, 'Class visibility source does not own clipboard focus')
      diagnostics.selectedIds = editor.blocks.selectedIds()
      diagnostics.phase = 'native-private-and-source-contract'
      diagnostics.copied = await captureNativeClipboard(editorRoot(editor), 'copy')
      assert(diagnostics.copied.prevented, 'Editor did not own class visibility Copy')
      const { type, dataVersion, data, tunes, inline } = before[0]
      const parts = crossField
        ? [{ kind: 'rich-text', html: 'A{{badge}}B', inline }, { kind: 'rich-text', html: 'C' }]
        : [{ kind: 'block', block: { type, dataVersion, data, inline,
          ...(tunes === undefined ? {} : { tunes }) } }]
      equal(JSON.parse(diagnostics.copied.fragment), { version: CLIPBOARD_FRAGMENT_VERSION, parts },
        'Class visibility Copy changed the exact private fragment')
      selectNativeHostContents(receiver)
      diagnostics.pasted = await captureNativeClipboard(receiver, 'paste')
      diagnostics.pastedHtml = receiver.innerHTML
      diagnostics.pastedVisibleText = receiver.innerText
      assert(!diagnostics.pasted.prevented, 'Class visibility external native Paste was intercepted')
      equal(diagnostics.pasted.fragment, diagnostics.copied.fragment)
      diagnostics.sourceAfter = editor.save().blocks
      diagnostics.historyAfter = [editor.canUndo, editor.canRedo]
      equal(diagnostics.sourceAfter, before, 'Class visibility Copy changed canonical data')
      equal(diagnostics.historyAfter, [false, false], 'Class visibility Copy changed history')

      diagnostics.phase = 'standard-data-output'
      diagnostics.sourceSeparators = {
        plain: assertCssClipboardSegments(diagnostics.copied.text, segments, path + ' class visibility text/plain'),
        html: assertCssClipboardHtml(diagnostics.copied.html, segments, path + ' class visibility text/html'),
        pastedPlain: assertCssClipboardSegments(diagnostics.pasted.text, segments, path + ' class visibility pasted text/plain'),
        pastedHtml: assertCssClipboardHtml(diagnostics.pasted.html, segments, path + ' class visibility pasted text/html'),
      }
      // Plain text and raw HTML must already be correct. This assertion checks
      // whether a class-based visible child survives actual HTML rendering.
      diagnostics.phase = 'html-visible-output'
      assert(receiver.innerText.includes(segments[0]),
        path + ' HTML-rich Paste lost the class-visible widget label')
      diagnostics.renderedSeparators = assertCssClipboardSegments(receiver.innerText, segments,
        path + ' class visibility rendered HTML-rich Paste')
    } catch (error) {
      diagnostics.failureStack = error?.stack ?? String(error)
      throw new Error((error?.message ?? String(error)) + '\nClass visibility clipboard diagnostics: '
        + JSON.stringify(diagnostics), { cause: error })
    } finally { style.remove(); control.remove(); receiver.remove() }
  })
}

for (const path of ['whole-block', 'cross-field']) for (const operation of ['copy', 'cut']) {
test(`${path} clipboard ${operation} preserves authored line breaks in an external text field`, async () => {
  const crossField = path === 'cross-field'
  const editor = make([
    para('source', `${crossField ? 'XX' : ''}Alpha<br><br>Bravo<br>`),
    ...(crossField ? [para('end', 'Tail<br>EndYY')] : []),
    para('outside', 'KEEP'),
  ])
  const before = editor.save().blocks
  if (crossField) {
    await selectAcross(editor, editableField(editor, 'source'), 2, editableField(editor, 'end'), 8)
    equal(editor.blocks.selectedIds(), ['source', 'end'])
  } else {
    editor.blocks.focus('source', { offset: 0 })
    editor.blocks.select(['source'])
    equal(editor.blocks.selectedIds(), ['source'])
  }
  const copied = await captureNativeClipboard(editorRoot(editor), operation)
  assert(copied.prevented, `The editor did not own ${path} ${operation}`)
  equal(JSON.parse(copied.fragment), { version: CLIPBOARD_FRAGMENT_VERSION, parts: crossField
    ? [{ kind: 'rich-text', html: 'Alpha<br><br>Bravo<br>' }, { kind: 'rich-text', html: 'Tail<br>End' }]
    : [{ kind: 'block', block: { type: 'paragraph', dataVersion: 2, data: { text: 'Alpha<br><br>Bravo<br>' } } }],
  }, 'Standard clipboard cleanup changed the canonical private fragment')
  if (operation === 'copy') {
    equal(editor.save().blocks, before, 'Copy changed the canonical document')
    equal([editor.canUndo, editor.canRedo], [false, false])
  } else {
    const after = editor.save().blocks
    equal(texts(editor), crossField ? ['XXYY', 'KEEP'] : ['KEEP'])
    editor.undo()
    equal(editor.save().blocks, before, 'Cut Undo changed the source document')
    equal(editor.canUndo, false, 'Cut created more than one history entry')
    editor.redo()
    equal(editor.save().blocks, after, 'Cut Redo changed the committed result')
  }
  const expected = crossField ? 'Alpha\n\nBravo\nTail\nEnd' : 'Alpha\n\nBravo\n'
  const receiver = document.createElement('textarea')
  document.body.append(receiver)
  try {
    receiver.focus()
    const pasted = await captureNativeClipboard(receiver, 'paste')
    assert(!pasted.prevented, 'The independent text field lost native Paste ownership')
    equal(receiver.value, expected, 'Plain-text Paste lost authored line breaks or included caret padding')
    equal(copied.text, expected, 'Standard text omitted authored line breaks')
    const template = document.createElement('template')
    template.innerHTML = toTrustedHtml(copied.html, document)
    equal(visibleClipboardText(template.content), expected, 'Standard HTML included projection caret padding')
  } finally { receiver.remove() }
})
}

test('Native Copy skips a hidden authored ancestor and retains display:contents labels', async () => {
  const source = document.createElement('div')
  source.contentEditable = 'true'
  const hidden = document.createElement('span'), visible = document.createElement('span')
  hidden.style.display = 'none'; hidden.textContent = '#123456'
  visible.style.display = 'contents'; visible.textContent = '#fedcba'
  source.append('A', hidden, visible, 'B')
  const receiver = document.createElement('div')
  receiver.contentEditable = 'true'
  document.body.append(source, receiver)
  try {
    equal(source.innerText, 'A#fedcbaB')
    selectNativeHostContents(source)
    const copied = await captureNativeClipboard(source, 'copy')
    assert(!copied.prevented, 'The independent control must use the native default Copy')
    receiver.focus()
    const pasted = await captureNativeClipboard(receiver, 'paste')
    equal(pasted.text, 'A#fedcbaB', 'Native Copy did not preserve the visible labels')
    assert(pasted.html.includes('#fedcba') && !pasted.html.includes('#123456'))
    equal(receiver.innerText, 'A#fedcbaB')
  } finally { source.remove(); receiver.remove() }
})

for (const path of ['local', 'cross-field', 'whole-block']) for (const operation of ['copy', 'cut']) {
  test(`Standard clipboard ${operation} excludes a widget hidden by its authored ancestor (${path})`, async () => {
    const editor = make([
      { id: 'a', type: 'paragraph', dataVersion: 2,
        data: { text: 'A<span class="copy-hidden">{{hidden}}</span><span class="copy-contents">{{visible}}</span>B' },
        inline: {
          hidden: { type: 'color', dataVersion: 1, data: { value: '#123456' } },
          visible: { type: 'color', dataVersion: 1, data: { value: '#fedcba' } },
        } },
      para('b', 'C'),
    ], { inlinePlugins: [createColorSwatchPlugin()],
      contentStyles: ['.copy-hidden { display: none; } .copy-contents { display: contents; }'] })
    const before = editor.save().blocks
    const first = editableField(editor, 'a')
    const [hidden, visible] = first.querySelectorAll('[data-inline-plugin="color"]')
    assert(hidden && visible && hidden.parentElement !== first && visible.parentElement !== first,
      'The fixture lost its authored wrappers')
    equal(getComputedStyle(hidden.parentElement).display, 'none', 'The application stylesheet did not hide the ancestor')
    equal(getComputedStyle(visible.parentElement).display, 'contents', 'The visible control needs a boxless ancestor')
    assert(getComputedStyle(hidden).display !== 'none', 'The widget itself must not own display:none')
    equal(first.innerText, 'A#fedcbaB', 'The visible author surface contains the hidden widget label')
    if (path === 'cross-field') await selectAcross(editor, first, 0, editableField(editor, 'b'), 1)
    else if (path === 'whole-block') { editor.blocks.focus('a'); editor.blocks.select(['a']) }
    else selectNativeHostContents(first)
    const copied = await captureNativeClipboard(editorRoot(editor), operation)
    assert(copied.prevented, 'The editor did not own the clipboard gesture')
    const fragment = JSON.parse(copied.fragment)
    const records = fragment.parts.flatMap(part => Object.values((part.block ?? part).inline ?? {}))
    equal(records.map(record => record.data.value).sort(), ['#123456', '#fedcba'], 'Private canonical clipboard lost a widget')
    if (operation === 'copy') {
      equal(editor.save().blocks, before)
      equal([editor.canUndo, editor.canRedo], [false, false])
    } else {
      const after = editor.save().blocks
      equal(texts(editor), path === 'cross-field' ? [''] : ['C'], 'Cut changed data outside its selection')
      assert(after.every(block => !block.inline), 'Cut left an unreferenced widget behind')
      editor.undo(); equal(editor.save().blocks, before); equal(editor.canUndo, false)
      editor.redo(); equal(editor.save().blocks, after); equal(editor.canRedo, false)
    }
    equal(copied.text, path === 'cross-field' ? 'A#fedcbaBC' : 'A#fedcbaB', 'Standard clipboard exported the hidden widget label')
    assert(copied.html.includes('#fedcba') && !copied.html.includes('#123456'),
      'Standard HTML lost a visible widget or exported the hidden label')
  })
}

// Independent HTML-only witnesses: no production carrier encoder or
// private MIME may substitute for the fallback branch under test.
const carrierHtml = (fragment, presentation) => '<span data-rector-clipboard="' + btoa(JSON.stringify(fragment)) + '"></span>' + presentation

test('HTML-only canonical carrier restores structural block data and Undo/Redo', async () => {
  const editor = make([para('a', '')], { plugins: [createParagraphPlugin(), createCodePlugin({ injectStyles: false })] })
  const before = editor.save().blocks
  const block = { type: 'code', dataVersion: 1, data: { code: 'const x = 42;', language: 'javascript' }, tunes: { textAlign: 'right' } }
  select(editableField(editor, 'a'), 0)
  await paste(editableField(editor, 'a'), {
    'text/html': carrierHtml({ version: 2, parts: [{ kind: 'block', block }] }, '<pre>const x = 42;</pre>'),
    'text/plain': 'const x = 42;',
  })
  const after = editor.save().blocks
  equal(after.length, 1)
  const { id, ...transferred } = after[0]
  equal(id, 'a', 'Structural transfer into an empty anchor must preserve the destination block identity')
  equal(transferred, block, 'HTML-only transfer lost canonical code language or block settings')
  assert(editor.undo())
  equal(editor.save().blocks, before)
  equal(editor.canUndo, false)
  assert(editor.redo())
  equal(editor.save().blocks, after)
  equal(editor.canRedo, false)
})

for (const [description, invalid] of [
  ['invalid base64', '<span data-rector-clipboard="%%%"></span>'],
  ['unsupported version', carrierHtml({ version: 1, parts: [{ kind: 'rich-text', html: 'Wrong' }] }, '')],
  ['invalid later block', carrierHtml({ version: 2, parts: [{ kind: 'rich-text', html: 'First' }, { kind: 'block', block: { type: 'paragraph', data: { text: 'Missing version' } } }] }, '')],
  ['duplicate carriers', carrierHtml({ version: 2, parts: [{ kind: 'rich-text', html: 'Wrong' }] }, '').repeat(2)],
]) test('invalid HTML canonical carrier rejects the entire owned paste (' + description + ')', async () => {
  const editor = make([para('a', 'Keep this')])
  const before = editor.save().blocks
  select(editableField(editor, 'a'), 0, 4)
  let prevented = false
  editorRoot(editor).addEventListener('paste', event => { prevented = event.defaultPrevented }, { once: true })
  await paste(editableField(editor, 'a'), { 'text/html': invalid + '<b>Wrong fallback</b>', 'text/plain': 'Wrong fallback' })
  assert(prevented, 'Malformed canonical carrier fell through to native Paste')
  equal(editor.save().blocks, before)
  equal(editor.canUndo, false)
})

test('present private fragment remains authoritative over contradictory HTML carrier', async () => {
  const editor = make([para('a', '')])
  select(editableField(editor, 'a'), 0)
  await paste(editableField(editor, 'a'), {
    [CLIPBOARD_FRAGMENT_MIME]: '{"version":2,"parts":[{"kind":"rich-text","html":"Correct"}]}',
    'text/html': '<span data-rector-clipboard="%%%"></span>Wrong',
    'text/plain': 'Wrong',
  })
  equal(texts(editor), ['Correct'])
  assert(editor.undo())
  equal(texts(editor), [''])
})

registerCommitFocusCases('clipboard')

await run()
