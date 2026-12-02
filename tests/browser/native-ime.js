import { createMentionPlugin } from '../../inline-plugins/mention/index.js'
import { getTextOffset } from '../../shared/textOffset.js'
import { CLIPBOARD_FRAGMENT_MIME } from '../../core/ClipboardFragment.js'
import { createCodePlugin, createParagraphPlugin, createQuotePlugin, createRawPlugin } from '../../plugins/index.js'
import { test, make, para, editableField, editorHolder, editorRoot, select, pause, assert, equal, texts, run } from './regressions/harness.js'
import { selectAcross, dragAcross, dispatchKey } from './native-input-helpers.js'

async function composition(editor, unchanged, final = '日本', {
  updates = ['に', '日本'], preedit = () => {}, preeditText = () => editorRoot(editor).textContent,
} = {}) {
  const events = []
  const couldUndo = editor.canUndo
  for (const type of ['compositionstart', 'compositionupdate', 'compositionend']) {
    editorRoot(editor).addEventListener(type, event => {
      // Chrome marks compositionstart/update as trusted. CDP insertText's
      // engine-generated compositionend is untrusted; no DOM event is dispatched
      // by this fixture. This exercises the engine, not a physical OS IME.
      if (type !== 'compositionend') assert(event.isTrusted, `${type} was synthesized`)
      events.push({ type, data: event.data, trusted: event.isTrusted })
    })
  }
  for (const text of updates) {
    // Windows IMEs announce candidate processing with keyCode 229 before
    // Chrome receives the composition text from the platform input method.
    await window.__testInput('Input.dispatchKeyEvent', { type: 'rawKeyDown', key: 'Process', windowsVirtualKeyCode: 229 })
    await window.__testInput('Input.imeSetComposition', { text, selectionStart: text.length, selectionEnd: text.length })
    await window.__testInput('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Process', windowsVirtualKeyCode: 229 })
    await pause(20)
    equal(editor.save().blocks, unchanged, 'an unfinished composition changed canonical data')
    equal(editor.canUndo, couldUndo, 'preedit changed history availability')
    assert(preeditText().includes(text), 'native preedit was not displayed')
    await preedit(text)
  }
  if (final) await window.__testInput('Input.insertText', { text: final })
  else await window.__testInput('Input.imeSetComposition', { text: '', selectionStart: 0, selectionEnd: 0 })
  await pause(30)
  equal(events.filter(event => event.type === 'compositionstart').length, 1)
  equal(events.filter(event => event.type === 'compositionend').map(event => event.data), [final])
}

test('native browser IME commits one paragraph once and keeps its caret', async () => {
  const editor = make([para('a', 'AB')])
  const before = editor.save().blocks
  select(editableField(editor, 'a'), 1)
  await composition(editor, before)
  equal(texts(editor), ['A日本B'])
  const field = editableField(editor, 0)
  const selection = window.getSelection()
  equal(getTextOffset(field, selection.anchorNode, selection.anchorOffset), 3, 'IME caret precedes committed text')
  editor.undo()
  equal(editor.save().blocks, before)
  equal(editor.canUndo, false, 'IME commit was not one history entry')
  editor.redo()
  equal(texts(editor), ['A日本B'])
})

for (const backwards of [false, true]) test(`Cancelling local IME replacement keeps ${backwards ? 'backward' : 'forward'} selected text`, async () => {
  const editor = make([para('a', 'Alpha'), para('b', 'Bravo')])
  const before = editor.save().blocks
  const field = editableField(editor, 'a')
  const sibling = editableField(editor, 'b')
  field.focus()
  window.getSelection().setBaseAndExtent(field.firstChild, backwards ? 4 : 1, field.firstChild, backwards ? 1 : 4)
  equal(window.getSelection().toString(), 'lph')
  const commits = []
  editor.on('transaction:committed', event => commits.push(event.name))

  await composition(editor, before, '')

  equal(editor.save().blocks, before, 'Cancelling preedit removed the originally selected text')
  assert(editableField(editor, 'a') === field, 'Cancellation replaced the editing host')
  equal(editableField(editor, 'a').textContent, 'Alpha', 'Cancelling preedit lost the original document presentation')
  assert(editableField(editor, 'b') === sibling, 'Cancellation replaced an untouched sibling field')
  const native = window.getSelection()
  equal(getTextOffset(field, native.anchorNode, native.anchorOffset), backwards ? 4 : 1)
  equal(getTextOffset(field, native.focusNode, native.focusOffset), backwards ? 1 : 4)
  equal(commits, [])
  equal(editor.canUndo, false)
})

test('Cancelling local IME replacement keeps the Code input and backward selection', async () => {
  const code = createCodePlugin()
  const editor = make([
    { id: 'a', type: 'code', dataVersion: code.schema.currentVersion, data: { code: 'Alpha', language: 'text' } },
    para('b', 'Bravo'),
  ], { plugins: [createParagraphPlugin(), code] })
  const before = editor.save().blocks
  assert(editor.blocks.focus('a', { fieldKey: 'code', offset: 'start' }))
  const field = editableField(editor, 'a', 'textarea')
  const sibling = editableField(editor, 'b')
  field.setSelectionRange(1, 4, 'backward')
  const commits = []
  editor.on('transaction:committed', event => commits.push(event.name))

  await composition(editor, before, '', { preeditText: () => field.value })

  equal(editor.save().blocks, before)
  assert(editableField(editor, 'a', 'textarea') === field && document.activeElement === field)
  assert(editableField(editor, 'b') === sibling)
  equal(field.value, 'Alpha')
  equal([field.selectionStart, field.selectionEnd, field.selectionDirection], [1, 4, 'backward'])
  equal(commits, [])
  equal(editor.canUndo, false)
})

for (const backwards of [false, true]) test(`native browser IME replaces the full ${backwards ? 'backward' : 'forward'} cross-block selection atomically`, async () => {
  const editor = make([para('a', 'Alpha'), para('b', 'Bravo')])
  const before = editor.save().blocks
  await selectAcross(editor, editableField(editor, 'a'), 2, editableField(editor, 'b'), 3, backwards)
  await composition(editor, before)
  equal(texts(editor), ['Al日本vo'])
  const field = editableField(editor, 0)
  const selection = window.getSelection()
  equal(getTextOffset(field, selection.anchorNode, selection.anchorOffset), 4, 'cross-block IME caret precedes committed text')
  editor.undo()
  equal(editor.save().blocks, before)
  equal(editor.canUndo, false, 'cross-block IME created extra history')
  editor.redo()
  equal(texts(editor), ['Al日本vo'])
})

test('cancelling native cross-block IME keeps data, history and backward selection', async () => {
  const editor = make([para('a', 'Alpha'), para('b', 'Bravo')])
  const before = editor.save().blocks
  await selectAcross(editor, editableField(editor, 'a'), 2, editableField(editor, 'b'), 3, true)
  await composition(editor, before, '')
  equal(editor.save().blocks, before)
  equal(editor.canUndo, false)
  const selection = window.getSelection()
  equal(getTextOffset(editableField(editor, 'b'), selection.anchorNode, selection.anchorOffset), 3)
  equal(getTextOffset(editableField(editor, 'a'), selection.focusNode, selection.focusOffset), 2)
  equal(selection.getRangeAt(0).toString(), 'phaBra', 'IME cancellation lost part of the DOM range')
  equal(editor.blocks.selectedIds(), ['a', 'b'])
})

test('native IME replaces a whole document including opaque boundary blocks', async () => {
  const opaque = id => ({ id, type: 'future-block', dataVersion: 9, data: { secret: id } })
  const editor = make([opaque('first'), para('a', 'Alpha'), opaque('last')])
  const before = editor.save().blocks
  select(editableField(editor, 'a'), 0)
  await dispatchKey('a', 'KeyA', 65, 2)
  await dispatchKey('a', 'KeyA', 65, 2)
  await composition(editor, before)
  equal(texts(editor), ['日本'])
  editor.undo()
  equal(editor.save().blocks, before)
  equal(editor.canUndo, false)
})

test('native IME replaces both quote fields in one history entry', async () => {
  const editor = make([{ id: 'q', type: 'quote', dataVersion: 1, data: { text: 'Alpha', caption: 'Bravo' } }], {
    plugins: [createParagraphPlugin(), createQuotePlugin()],
  })
  const before = editor.save().blocks
  await dragAcross(editor, editableField(editor, 'q', '.oe-quote__text'), 2, editableField(editor, 'q', '.oe-quote__caption'), 3, true)
  await composition(editor, before)
  equal(editor.save().blocks[0].data, { text: 'Al日本', caption: 'vo' })
  editor.undo()
  equal(editor.save().blocks, before)
  equal(editor.canUndo, false)
})

test('successive IME confirmations remain separate Undo gestures', async () => {
  const editor = make([para('a', '')])
  select(editableField(editor, 'a'), 0)
  await composition(editor, editor.save().blocks)
  await composition(editor, editor.save().blocks)
  equal(texts(editor), ['日本日本'])
  editor.undo()
  equal(texts(editor), ['日本'], 'one Undo removed two IME confirmations')
  editor.undo()
  equal(texts(editor), [''])
})

test('native IME completion cannot overwrite a replacement document', async () => {
  const editor = make([para('a', 'AB')])
  const before = editor.save().blocks
  select(editableField(editor, 'a'), 1)
  await window.__testInput('Input.imeSetComposition', { text: 'に', selectionStart: 1, selectionEnd: 1 })
  editor.render({ version: '2.0.0', blocks: [para('new', 'Replacement')] })
  await window.__testInput('Input.insertText', { text: '日本' })
  await pause(30)
  equal(texts(editor), ['Replacement'])
  equal(editableField(editor, 'new').textContent, 'Replacement')
  editor.undo()
  equal(editor.save().blocks, before, 'IME completion added history after host render')
  equal(editor.canUndo, false)
})

test('read-only transition discards native preedit before editing resumes', async () => {
  const editor = make([para('a', 'AB')])
  const before = editor.save().blocks
  select(editableField(editor, 'a'), 1)
  await window.__testInput('Input.imeSetComposition', { text: 'に', selectionStart: 1, selectionEnd: 1 })
  editor.setReadOnly(true)
  editor.setReadOnly(false)
  await pause(30)
  equal(editor.save().blocks, before)
  equal(editableField(editor, 'a').textContent, 'AB', 'revoked preedit remains in the editable projection')
  equal(editor.canUndo, false)
  select(editableField(editor, 'a'), 1)
  await window.__testInput('Input.insertText', { text: 'X' })
  equal(texts(editor), ['AXB'], 'subsequent typing committed revoked preedit')
  editor.undo()
  equal(editor.save().blocks, before)
})

for (const initial of ['', '@A']) test('Native IME does not publish mention queries or choices until confirmation from ' + (initial || 'an empty field'), async () => {
  const queries = [], editor = make([para('a', initial)], { injectStyles: true, inlinePlugins: [createMentionPlugin({
    debounceDelay: 0, searchFunction: async query => { queries.push(query); return [{ id: 42, name: 'Ada' }] },
  })] })
  select(editableField(editor, 'a'), initial.length)
  if (initial) {
    await window.__testInput('Input.insertText', { text: 'B' }); await pause(60)
    assert(editorRoot(editor).querySelector('.oe-mention-item'), 'The initial query did not load')
  }
  const before = editor.save().blocks, count = queries.length, final = initial ? '日本' : '@日本'
  await composition(editor, before, final, { updates: initial ? ['に', '日本'] : ['@に', '@日本'], preedit() {
    equal(queries.length, count, 'Unconfirmed composition published a mention search')
    assert(!editorRoot(editor).querySelector('.oe-mention-dropdown'), 'Unconfirmed composition kept mention choices active')
  } })
  await pause(60)
  equal(editor.save().blocks[0].data.text, (initial ? '@AB' : '') + final)
  equal(queries.at(-1), initial ? 'AB日本' : '日本')
  assert(editorRoot(editor).querySelector('.oe-mention-item'), 'Confirmed composition did not resume mention search')
  await dispatchKey('z', 'KeyZ', 90, 2); equal(editor.save().blocks, before)
  await dispatchKey('z', 'KeyZ', 90, 10); equal(editor.save().blocks[0].data.text, (initial ? '@AB' : '') + final)
})

test('Native IME inside an owned mention keeps preedit out of author data and confirms one edit', async () => {
  const editor = make([para('a', '{{person}} tail', { inline: { person: { type: 'mention', dataVersion: 1, data: { id: 'old', name: 'Ada' } } } })], { injectStyles: true, inlinePlugins: [createMentionPlugin({ debounceDelay: 0 })] })
  const field = editableField(editor, 'a'), span = field.querySelector('[data-inline-plugin="mention"]'), before = editor.save().blocks
  field.focus()
  const range = document.createRange(), selection = window.getSelection()
  range.setStart(span.firstChild, 2); range.collapse(true)
  selection.removeAllRanges(); selection.addRange(range)
  await composition(editor, before)
  const after = editor.save().blocks
  equal(after[0].data.text, '{{person}} tail')
  equal(after[0].inline.person.data, { id: 'old', name: 'A日本da' })
  equal(selection.focusNode, span.firstChild, 'Confirmation moved the caret outside the edited mention')
  equal(selection.focusOffset, 4, 'Confirmation lost the caret after the inserted text')
  await dispatchKey('End', 'End', 35); await dispatchKey('ArrowRight', 'ArrowRight', 39); await dispatchKey('End', 'End', 35)
  await dispatchKey('z', 'KeyZ', 90, 2); equal(editor.save().blocks, before); equal(editor.canUndo, false)
  await dispatchKey('z', 'KeyZ', 90, 10); equal(editor.save().blocks, after)
})

test('Cancelling IME inside a mention restores the selected text and its backward range without history', async () => {
  const editor = make([para('a', '{{person}} tail', { inline: { person: { type: 'mention', dataVersion: 1, data: { id: 'old', name: 'Ada' } } } })], { injectStyles: true, inlinePlugins: [createMentionPlugin({ debounceDelay: 0 })] })
  const field = editableField(editor, 'a'), span = field.querySelector('[data-inline-plugin="mention"]'), before = editor.save().blocks
  field.focus()
  const selection = window.getSelection()
  selection.setBaseAndExtent(span.firstChild, 4, span.firstChild, 2)
  await composition(editor, before, '')
  equal(editor.save().blocks, before); equal(editor.canUndo, false)
  equal(span.textContent, '@Ada')
  equal(selection.toString(), 'da', 'Cancellation collapsed the range that was being replaced')
  equal(selection.anchorOffset, 4); equal(selection.focusOffset, 2)
})

for (const transition of ['render', 'read-only']) test('An owned mention IME cannot publish revoked preedit after ' + transition, async () => {
  const editor = make([para('a', '{{person}} tail', { inline: { person: { type: 'mention', dataVersion: 1, data: { id: 'old', name: 'Ada' } } } })], { injectStyles: true, inlinePlugins: [createMentionPlugin({ debounceDelay: 0 })] })
  const field = editableField(editor, 'a'), span = field.querySelector('[data-inline-plugin="mention"]'), before = editor.save().blocks
  field.focus()
  const range = document.createRange(), selection = window.getSelection()
  range.setStart(span.firstChild, 2); range.collapse(true)
  selection.removeAllRanges(); selection.addRange(range)
  await window.__testInput('Input.imeSetComposition', { text: 'に', selectionStart: 1, selectionEnd: 1 })
  equal(editor.save().blocks, before); equal(editor.canUndo, false)
  if (transition === 'render') {
    editor.render({ version: '2.0.0', blocks: [para('new', 'Replacement')] })
    await window.__testInput('Input.insertText', { text: '日本' }); await pause(30)
    equal(texts(editor), ['Replacement']); equal(editableField(editor, 'new').textContent, 'Replacement')
    editor.undo(); equal(editor.save().blocks, before); equal(editor.canUndo, false)
  } else {
    editor.setReadOnly(true); editor.setReadOnly(false); await pause(30)
    equal(editor.save().blocks, before); equal(editor.canUndo, false)
    const current = editableField(editor, 'a'), mention = current.querySelector('[data-inline-plugin="mention"]')
    equal(mention.textContent, '@Ada', 'Revoked preedit remains in the editable widget')
    current.focus(); selection.setBaseAndExtent(mention.firstChild, 2, mention.firstChild, 2)
    await window.__testInput('Input.insertText', { text: 'X' })
    equal(editor.save().blocks[0].inline.person.data.name, 'AXda', 'Subsequent typing was blocked or published revoked preedit')
    editor.undo(); equal(editor.save().blocks, before); equal(editor.canUndo, false)
  }
})

test('Mention ignores composition dispatched by a block task aborting during editor destruction', () => {
  const paragraph = createParagraphPlugin()
  let context
  const editor = make([para('a', '{{person}} tail', { inline: { person: { type: 'mention', dataVersion: 1, data: { id: 'old', name: 'Ada' } } } })], {
    inlinePlugins: [createMentionPlugin()],
    plugins: [{
      ...paragraph,
      setup(runtimeContext) {
        const runtime = paragraph.setup(runtimeContext)
        return { ...runtime, create(initial, instanceContext) {
          context = instanceContext
          return runtime.create(initial, instanceContext)
        } }
      },
    }],
  })
  const field = editableField(editor, 'a')
  const mention = field.querySelector('[data-inline-plugin="mention"]')
  assert(mention?.firstChild?.nodeType === Node.TEXT_NODE, 'Mention label did not mount')

  let aborts = 0
  const task = context.beginTask()
  task.signal.addEventListener('abort', () => {
    aborts++
    if (mention.isConnected) window.getSelection().setBaseAndExtent(mention.firstChild, 2, mention.firstChild, 2)
    field.dispatchEvent(new CompositionEvent('compositionstart', { bubbles: true }))
  }, { once: true })

  editor.destroy()
  equal(aborts, 1, 'The block task did not receive cancellation')
  assert(!editorHolder(editor).querySelector('.oe-editor'), 'Editor destruction left its DOM mounted')
})

test('IME replaces a selected mention fragment and confirms the final label with one Undo action', async () => {
  const editor = make([para('a', '{{person}} tail', { inline: { person: { type: 'mention', dataVersion: 1, data: { id: 'old', name: 'Ada' } } } })], { injectStyles: true, inlinePlugins: [createMentionPlugin({ debounceDelay: 0 })] })
  const field = editableField(editor, 'a'), span = field.querySelector('[data-inline-plugin="mention"]'), before = editor.save().blocks
  field.focus()
  const selection = window.getSelection()
  selection.setBaseAndExtent(span.firstChild, 4, span.firstChild, 2)
  await composition(editor, before)
  const after = editor.save().blocks
  equal(after[0].data.text, '{{person}} tail')
  equal(after[0].inline.person.data, { id: 'old', name: 'A日本' })
  equal(selection.focusNode, span.firstChild); equal(selection.focusOffset, 4); equal(selection.isCollapsed, true)
  await dispatchKey('End', 'End', 35); await dispatchKey('ArrowRight', 'ArrowRight', 39); await dispatchKey('End', 'End', 35)
  await dispatchKey('z', 'KeyZ', 90, 2); equal(editor.save().blocks, before); equal(editor.canUndo, false)
  await dispatchKey('z', 'KeyZ', 90, 10); equal(editor.save().blocks, after)
})

test('Native Code IME Escape leaves the author in the active code field', async () => {
  const code = createCodePlugin()
  const editor = make([{ id: 'a', type: 'code', dataVersion: code.schema.currentVersion,
    data: { code: 'Alpha', language: 'text' } }], { plugins: [createParagraphPlugin(), code] })
  const before = editor.save().blocks
  assert(editor.blocks.focus('a', { fieldKey: 'code', offset: 'end' }))
  const field = editableField(editor, 'a', 'textarea')
  field.setSelectionRange(1, 4, 'backward')
  let keydown
  field.addEventListener('keydown', event => {
    keydown = { key: event.key, trusted: event.isTrusted, composing: event.isComposing }
  }, { capture: true, once: true })
  await window.__testInput('Input.imeSetComposition', { text: '日本', selectionStart: 2, selectionEnd: 2 })
  equal(field.value, 'A日本a', 'Code IME preedit did not reach the textarea')
  await dispatchKey('Escape', 'Escape', 27)
  equal(keydown, { key: 'Escape', trusted: true, composing: true })
  assert(document.activeElement === field && !field.hidden, 'Escape left Code editing during active IME')
  await window.__testInput('Input.imeSetComposition', { text: '', selectionStart: 0, selectionEnd: 0 })
  await pause(30)
  equal(editor.save().blocks, before)
  equal(field.value, 'Alpha')
  equal(editor.canUndo, false)
  await dispatchKey('Escape', 'Escape', 27)
  assert(field.hidden, 'Escape after composition did not close Code editing')
})

test('Native Raw IME Tab leaves preedit to the input method', async () => {
  const raw = createRawPlugin()
  const editor = make([{ id: 'a', type: 'raw', dataVersion: raw.schema.currentVersion,
    data: { html: 'Alpha' } }], { plugins: [createParagraphPlugin(), raw] })
  const before = editor.save().blocks
  assert(editor.blocks.focus('a', { fieldKey: 'html', offset: 'end' }))
  const field = editableField(editor, 'a', 'textarea')
  field.setSelectionRange(1, 4, 'backward')
  let keydown
  field.addEventListener('keydown', event => {
    keydown = { key: event.key, trusted: event.isTrusted, composing: event.isComposing, prevented: event.defaultPrevented }
    // CDP drives the browser without an OS candidate window. Keep this focus
    // in the fixture after recording whether the plugin claimed the key.
    event.preventDefault()
  }, { once: true })
  await window.__testInput('Input.imeSetComposition', { text: '日本', selectionStart: 2, selectionEnd: 2 })
  equal(field.value, 'A日本a', 'Raw IME preedit did not reach the textarea')
  await dispatchKey('Tab', 'Tab', 9)
  equal(keydown, { key: 'Tab', trusted: true, composing: true, prevented: false }, 'Raw intercepted the IME Tab key')
  equal(field.value, 'A日本a')
  equal(editor.save().blocks, before)
  await window.__testInput('Input.imeSetComposition', { text: '', selectionStart: 0, selectionEnd: 0 })
  await pause(30)
  equal(field.value, 'Alpha')
  equal(editor.save().blocks, before)
  equal(editor.canUndo, false)

  field.setSelectionRange(2, 2)
  await dispatchKey('Tab', 'Tab', 9)
  equal(field.value, 'Al  pha')
  assert(editor.undo())
  equal(editor.save().blocks, before)
})

test('synthetic structured Cut during native IME cannot export or delete preedit', async () => {
  const editor = make([para('a', 'Alpha')])
  const before = editor.save().blocks
  const field = editableField(editor, 'a')
  select(field, 2)
  await window.__testInput('Input.imeSetComposition', {
    text: 'に', selectionStart: 1, selectionEnd: 1,
  })
  assert(field.textContent.includes('に'), 'IME preedit was not started')
  equal(editor.save().blocks, before)

  const clipboard = new DataTransfer()
  const event = new ClipboardEvent('cut', {
    bubbles: true, cancelable: true, clipboardData: clipboard,
  })
  field.dispatchEvent(event)
  assert(event.defaultPrevented,
    'Cut was allowed to delete uncommitted text during composition')
  equal(editor.save().blocks, before)
  equal(editor.canUndo, false)
  equal(clipboard.getData(CLIPBOARD_FRAGMENT_MIME), '',
    'Cut exported a canonical fragment of an uncommitted IME selection')

  await window.__testInput('Input.imeSetComposition', {
    text: '', selectionStart: 0, selectionEnd: 0,
  })
  await pause(30)
  equal(editor.save().blocks, before)
  equal(editor.canUndo, false)
})

await run()
