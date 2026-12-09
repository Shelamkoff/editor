import { createDefaultInlineTools } from '../../preset/index.js'
import { createHeadingPlugin } from '../../plugins/heading/index.js'
import { createParagraphPlugin } from '../../plugins/paragraph/index.js'
import { getTextOffset } from '../../shared/textOffset.js'
import en from '../../locale/en.js'
import { createToolbarKeyboard } from './toolbar-keyboard-input.mjs'
import { test, assert, equal, make, para, editableField, editorHolder, select, key, pause, run } from './regressions/harness.js'

const nativeKey = createToolbarKeyboard(window)
const headingRecord = editor => editor.save().blocks.find(block => block.id === 'a')
const nativePresentation = () => {
  const native = window.getSelection()
  return [native.rangeCount, native.anchorNode, native.anchorOffset, native.focusNode, native.focusOffset, document.activeElement]
}
const samePresentation = before => assert(before.every((value, index) => value === nativePresentation()[index]),
  'Rejected operation changed the newer native selection or focus')

// The runner delivers real browser keys. Observe the actual event, including
// whether its default was prevented, rather than fabricating a focus handoff.
async function press(name) {
  const owner = document.activeElement
  let observed = null
  const capture = event => { if (event.key === name) observed = event }
  document.addEventListener('keydown', capture, true)
  try { await nativeKey(name) } finally { document.removeEventListener('keydown', capture, true) }
  assert(observed?.isTrusted && observed.target === owner, 'Native key did not reach its focused owner: ' + name)
  return observed
}

async function tabTo(h, target) {
  const before = h.editor.save().blocks, undo = h.editor.canUndo, redo = h.editor.canRedo
  for (let count = 0; count < 8 && document.activeElement !== target; count++) {
    await press('Tab')
    assert(editorHolder(h.editor).contains(document.activeElement), 'Native Tab left the editor')
  }
  assert(document.activeElement === target, 'Native Tab did not reach the requested toolbar control')
  equal(h.editor.save().blocks, before)
  equal([h.editor.canUndo, h.editor.canRedo], [undo, redo])
}

async function openLevel(h, arrow = 'ArrowDown') {
  assert(document.activeElement === h.button, 'Heading trigger must have native focus')
  assert((await press(arrow)).defaultPrevented, 'Heading did not handle its navigation key')
  equal(h.button.getAttribute('aria-expanded'), 'true', 'precondition: menu is genuinely open')
  equal(items().map(item => item.dataset.actionId), ['h2', 'h3', 'h4', 'h5', 'h6'])
  equal(document.activeElement.dataset.actionId, arrow === 'ArrowUp' ? 'h6' : 'h2')
  equal(items().filter(item => item.getAttribute('aria-checked') === 'true').map(item => item.dataset.actionId), ['h2'])
}

async function cancelLevel(h) {
  await press('Escape')
  equal(h.button.getAttribute('aria-expanded'), 'false')
  assert(document.activeElement === h.button, 'Escape must return native focus to the Heading trigger')
}

function assertAuthorInterval(h, expected) {
  const field = editableField(h.editor, 'a'), native = window.getSelection()
  assert(document.activeElement === field, 'Committed action did not restore author focus')
  const offset = (node, position) => {
    assert(field.contains(node), 'Selection endpoint is outside the author field')
    const range = document.createRange()
    range.selectNodeContents(field)
    range.setEnd(node, position)
    return range.toString().length
  }
  equal([offset(native.anchorNode, native.anchorOffset), offset(native.focusNode, native.focusOffset)], expected)
  equal(native.toString(), 'eading', 'Author text interval changed')
}

async function setup(backward = false, dynamic = false) {
  let replaceField = () => { throw new Error('Not a dynamic fixture') }
  const heading = createHeadingPlugin()
  // A cooperative extension may change its registered field without a model
  // revision. Keep its descriptor and reader synchronized with the new DOM.
  const plugin = !dynamic ? heading : { ...heading, setup() {
    return { create(initial, context) {
      const host = context.ownerDocument.createElement('div')
      let data = { ...initial }, current, readOnly = context.isReadOnly()
      const paint = next => {
        const replacement = context.ownerDocument.createElement('h' + next.level)
        replacement.textContent = next.text
        replacement.contentEditable = String(!readOnly)
        if (current) current.replaceWith(replacement)
        else host.append(replacement)
        current = replacement
        data = { ...next }
      }
      paint(data)
      replaceField = () => { paint(data); return current }
      return {
        element: host, read: () => ({ ...data, text: current.textContent }),
        update: paint,
        editableFields: () => [{ key: 'text', mode: 'rich-text', element: current }],
        setReadOnly(value) { readOnly = value; current.contentEditable = String(!value) },
        focus() { current.focus() }, destroy() {},
      }
    }, destroy() {} }
  } }
  // Place the unrelated block before the author so that native Tab follows
  // the normal DOM order to the toolbar, not to another editable field.
  const editor = make([para('b', 'Other'), { id: 'a', type: 'heading', dataVersion: 2, data: { text: 'Heading text', level: 2 } }], { injectStyles: true, locale: en, plugins: [createParagraphPlugin(), plugin], inlineTools: createDefaultInlineTools({ types: ['bold', 'align'] }) })
  const deadline = performance.now() + 5000
  while ([...document.querySelectorAll('link[rel="stylesheet"]')].some(link => !link.disabled && !link.sheet)) {
    assert(performance.now() < deadline, 'Toolbar stylesheets did not load')
    await pause(20)
  }
  await document.fonts?.ready
  const field = editableField(editor, 'a')
  select(field, 1, 7)
  if (backward) window.getSelection().setBaseAndExtent(field.firstChild, 7, field.firstChild, 1)
  field.dispatchEvent(new MouseEvent('mouseup', { bubbles: true }))
  document.dispatchEvent(new Event('selectionchange'))
  await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))
  assert(document.activeElement === field, 'precondition: author field owns focus')
  assertAuthorInterval({ editor }, backward ? [7, 1] : [1, 7])
  const toolbar = editorHolder(editor).querySelector('.oe-inline-toolbar')
  assert(toolbar && toolbar.style.display === 'flex', 'precondition: selected Heading shows toolbar')
  const button = toolbar.querySelector('.oe-inline-toolbar__level-select')
  assert(button && !button.hidden && !button.disabled, 'precondition: level control is available')
  return { editor, field, toolbar, button, replaceField }
}
const items = () => [...document.querySelectorAll('.oe-inline-toolbar__level-dropdown [data-action-id]')]

for (const arrow of ['ArrowDown', 'ArrowUp']) {
  test(`${arrow} opens Heading levels after native Tab without a pointer bookmark`, async () => {
    const h = await setup()
    const before = h.editor.save().blocks
    await tabTo(h, h.button)
    await openLevel(h, arrow)
    equal(h.editor.save().blocks, before)
    equal(h.editor.canUndo, false)
  })
}

test('a keyboard-opened Heading choice commits one action and preserves the directed author range', async () => {
  const h = await setup(true), before = h.editor.save().blocks
  await tabTo(h, h.button)
  await openLevel(h, 'ArrowUp')
  await press('Enter')
  await pause()
  const after = before.map(block => block.id === 'a' ? { ...block, data: { ...block.data, level: 6 } } : block)
  equal(h.editor.save().blocks, after)
  assertAuthorInterval(h, [7, 1])
  assert(h.editor.undo())
  await pause()
  equal(h.editor.save().blocks, before)
  equal(h.editor.canUndo, false)
  assertAuthorInterval(h, [7, 1])
  assert(h.editor.redo())
  await pause()
  equal(h.editor.save().blocks, after)
  assertAuthorInterval(h, [7, 1])
})

test('Escape preserves the admitted range and leaves the level control available to reopen', async () => {
  const h = await setup(true), before = h.editor.save().blocks
  await tabTo(h, h.button)
  await openLevel(h)
  await cancelLevel(h)
  const native = window.getSelection()
  // Some engines clear their native Selection for an owned toolbar focus.
  // Reopen and commit below: the author interval must still be exact.
  if (native.rangeCount) equal([native.anchorOffset, native.focusOffset], [7, 1])
  equal(h.editor.save().blocks, before)
  equal(h.editor.canUndo, false)
  await openLevel(h, 'ArrowUp')
  await press('Enter')
  await pause()
  equal(h.editor.save().blocks, before.map(block => block.id === 'a' ? { ...block, data: { ...block.data, level: 6 } } : block))
  assertAuthorInterval(h, [7, 1])
  assert(h.editor.undo())
  await pause()
  equal(h.editor.save().blocks, before)
  equal(h.editor.canUndo, false)
})

for (const retirement of ['document revision', 'same-key field replacement', 'native selection', 'foreign focus']) {
  test(`keyboard controls reject a retained interval after ${retirement}`, async () => {
    const h = await setup(false, retirement === 'same-key field replacement')
    await tabTo(h, h.button)
    await openLevel(h)
    await cancelLevel(h)
    const outside = document.createElement('button')
    document.body.append(outside)
    try {
      if (retirement === 'document revision') {
        h.editor.blocks.update('b', () => ({ data: { text: 'Changed elsewhere' } }))
      } else if (retirement === 'same-key field replacement') {
        const next = h.replaceField()
        assert(next !== h.field && next.isConnected, 'precondition: new registered field owner')
        window.getSelection().setBaseAndExtent(next.firstChild, 1, next.firstChild, 7)
      } else if (retirement === 'native selection') {
        window.getSelection().setBaseAndExtent(h.field.firstChild, 2, h.field.firstChild, 5)
        equal(window.getSelection().toString(), 'adi')
      } else {
        outside.focus()
        assert(document.activeElement === outside)
        h.button.focus()
      }
      const before = h.editor.save().blocks, history = [h.editor.canUndo, h.editor.canRedo]
      // Deliberately invoke the old control immediately, before selectionchange.
      // This is a stale-callback regression, not another native key gesture.
      key(h.button, 'ArrowDown')
      equal(h.button.getAttribute('aria-expanded'), 'false')
      equal(h.editor.save().blocks, before)
      equal([h.editor.canUndo, h.editor.canRedo], history)
    } finally { outside.remove() }
  })
}

for (const retirement of ['document revision', 'same-key field replacement']) {
  test(`retained type menu cannot convert the author interval after ${retirement}`, async () => {
    const h = await setup(false, retirement === 'same-key field replacement')
    const trigger = h.toolbar.querySelector('.oe-inline-toolbar__type-select')
    trigger.click()
    equal(trigger.getAttribute('aria-expanded'), 'true', 'Fixture failed to open the type menu')
    const action = h.toolbar.querySelector('.oe-inline-toolbar__type-dropdown [data-plugin-type="paragraph"]')
    assert(action, 'Fixture did not expose a conversion action')
    if (retirement === 'document revision') h.editor.blocks.update('b', () => ({ data: { text: 'Changed elsewhere' } }))
    else assert(h.replaceField() !== h.field, 'Fixture failed to replace the registered field')
    const before = h.editor.save().blocks, undo = h.editor.canUndo
    // Invoke the retained callback immediately, before queued selection events.
    action.click()
    equal(h.editor.save().blocks, before, 'Retired type menu changed the document')
    equal(h.editor.canUndo, undo, 'Retired type menu changed the history')
  })
}

for (const retirement of ['new native interval', 'reversed interval', 'foreign focus']) {
  test(`open type menu cannot convert the author interval after ${retirement}`, async () => {
    const h = await setup(false)
    const trigger = h.toolbar.querySelector('.oe-inline-toolbar__type-select')
    trigger.click()
    equal(trigger.getAttribute('aria-expanded'), 'true', 'Fixture failed to open the type menu')
    const action = h.toolbar.querySelector('.oe-inline-toolbar__type-dropdown [data-plugin-type="paragraph"]')
    assert(action, 'Fixture did not expose a conversion action')
    const before = h.editor.save().blocks, undo = h.editor.canUndo
    const native = window.getSelection()
    const outside = document.createElement('button')
    document.body.append(outside)
    try {
      if (retirement === 'foreign focus') {
        outside.focus()
        trigger.focus()
        assert(document.activeElement === trigger, 'Fixture did not return focus to the toolbar')
      } else {
        const [anchor, focus] = retirement === 'reversed interval' ? [7, 1] : [2, 5]
        native.setBaseAndExtent(h.field.firstChild, anchor, h.field.firstChild, focus)
        equal([native.anchorOffset, native.focusOffset], [anchor, focus], 'Fixture failed to change the author interval')
      }
      const presentation = [native.anchorNode, native.anchorOffset, native.focusNode, native.focusOffset, document.activeElement]
      // Do not wait for selectionchange. The previously opened action must
      // already be inert and must not overwrite the newer native owner.
      action.click()
      equal(h.editor.save().blocks, before, 'Retired type menu changed the document')
      equal(h.editor.canUndo, undo, 'Retired type menu changed the history')
      assert(presentation.every((value, index) => value === [native.anchorNode, native.anchorOffset, native.focusNode, native.focusOffset, document.activeElement][index]),
        'Retired type menu changed the newer selection or focus')
    } finally { outside.remove() }
  })
}

test('reversing the directed author range immediately retires the previous keyboard menu token', async () => {
  const h = await setup(false)
  const before = h.editor.save().blocks
  await tabTo(h, h.button)
  await openLevel(h)
  await cancelLevel(h)
  const native = window.getSelection()
  // The actual native selection changes direction, but not its DOM Range.
  // Do not wait for selectionchange: the old command must already be inert.
  native.setBaseAndExtent(h.field.firstChild, 7, h.field.firstChild, 1)
  equal([native.anchorOffset, native.focusOffset], [7, 1], 'Fixture failed to reverse the selection')
  key(h.button, 'ArrowDown')
  equal(h.button.getAttribute('aria-expanded'), 'false', 'Reversed native range authorized a stale menu')
  equal(h.editor.save().blocks, before)
  equal(h.editor.canUndo, false)
  equal([native.anchorOffset, native.focusOffset], [7, 1], 'Rejected action changed the newer direction')
})

for (const change of ['selection', 'foreign focus']) {
  test(`an open Heading menu cannot apply its old selection after a newer ${change}`, async () => {
    const h = await setup()
    await tabTo(h, h.button)
    await openLevel(h)
    const retained = items().at(-1)
    assert(retained?.dataset.actionId === 'h6', 'precondition: menu has a retained action')
    const outside = document.createElement('button')
    document.body.append(outside)
    try {
      if (change === 'selection') {
        window.getSelection().setBaseAndExtent(h.field.firstChild, 2, h.field.firstChild, 5)
        equal(window.getSelection().toString(), 'adi')
      } else {
        outside.focus()
        assert(document.activeElement === outside)
      }
      const before = h.editor.save().blocks, presentation = nativePresentation()
      retained.click()
      equal(h.editor.save().blocks, before)
      equal(h.editor.canUndo, false)
      samePresentation(presentation)
    } finally { outside.remove() }
  })
}

for (const type of ['align', 'bold']) {
  test(`${type} can use the accepted range after keyboard Heading Escape`, async () => {
    const h = await setup(true), before = h.editor.save().blocks
    await tabTo(h, h.button)
    await openLevel(h, 'ArrowUp')
    await cancelLevel(h)
    await tabTo(h, h.toolbar.querySelector(`[data-tool="${type}"]`))
    await press('Enter')
    if (type === 'align') {
      const center = h.toolbar.querySelector('.oe-inline-toolbar__align-panel [aria-label="Align center"]')
      assert(center, 'accepted toolbar selection did not open the alignment panel')
      await tabTo(h, center)
      await press('Enter')
      equal(headingRecord(h.editor).tunes, { textAlign: 'center' })
    } else equal(headingRecord(h.editor).data.text, 'H<b>eading</b> text')
    const after = before.map(block => block.id !== 'a' ? block : type === 'align'
      ? { ...block, tunes: { textAlign: 'center' } }
      : { ...block, data: { ...block.data, text: 'H<b>eading</b> text' } })
    equal(h.editor.save().blocks, after)
    await pause()
    assertAuthorInterval(h, [7, 1])
    assert(h.editor.undo())
    await pause()
    equal(h.editor.save().blocks, before)
    equal(h.editor.canUndo, false)
    assertAuthorInterval(h, [7, 1])
    assert(h.editor.redo())
    await pause()
    equal(h.editor.save().blocks, after)
    assertAuthorInterval(h, [7, 1])
  })
}

for (const type of ['align', 'bold']) {
  for (const retirement of ['document revision', 'same-key field replacement', 'native selection', 'foreign focus']) {
    test(`${type} rejects the keyboard Heading continuation after ${retirement}`, async () => {
      const h = await setup(true, retirement === 'same-key field replacement')
      await tabTo(h, h.button)
      await openLevel(h, 'ArrowUp')
      await cancelLevel(h)
      if (retirement === 'document revision') {
        h.editor.blocks.update('b', () => ({ data: { text: 'Changed elsewhere' } }))
      } else if (retirement === 'same-key field replacement') {
        const field = h.replaceField()
        window.getSelection().setBaseAndExtent(field.firstChild, 7, field.firstChild, 1)
        h.button.focus()
        // Discover the newly registered field before observing native effects;
        // its first projection hydration may replace its text node.
        key(h.button, 'ArrowDown')
        equal(h.button.getAttribute('aria-expanded'), 'false')
        window.getSelection().setBaseAndExtent(field.firstChild, 7, field.firstChild, 1)
        h.button.focus()
      } else if (retirement === 'native selection') {
        window.getSelection().setBaseAndExtent(h.field.firstChild, 5, h.field.firstChild, 2)
        h.button.focus()
      } else {
        const outside = document.createElement('button')
        document.body.append(outside)
        outside.focus()
        h.button.focus()
        outside.remove()
      }
      const before = h.editor.save().blocks, undoBefore = h.editor.canUndo
      const native = window.getSelection()
      const endpoints = [native.anchorNode, native.anchorOffset, native.focusNode, native.focusOffset]
      h.toolbar.querySelector(`[data-tool="${type}"]`).click()
      equal(h.editor.save().blocks, before)
      equal(h.editor.canUndo, undoBefore)
      assert(!h.toolbar.querySelector('.oe-inline-toolbar__align-panel'), 'retired interval opened an action panel')
      assert(document.activeElement === h.button, 'retired interval restored author focus')
      assert(native.anchorNode === endpoints[0] && native.anchorOffset === endpoints[1]
        && native.focusNode === endpoints[2] && native.focusOffset === endpoints[3],
        'retired interval changed the native selection')
    })
  }
}

function focusSuccessor(editor, outside, kind) {
  if (kind === 'outside' || kind === 'queued outside') {
    outside.focus()
    outside.setSelectionRange(2, 5, 'backward')
    assert(document.activeElement === outside, 'Commit observer did not acquire external focus')
    return
  }
  const field = editableField(editor, 'b')
  field.focus()
  window.getSelection().setBaseAndExtent(field.firstChild, 4, field.firstChild, 4)
  assert(document.activeElement === field, 'Commit observer did not acquire another author field')
}

function assertSuccessorFocus(editor, outside, kind) {
  if (kind === 'outside' || kind === 'queued outside') {
    assert(document.activeElement === outside, 'Old toolbar action reclaimed external native focus')
    equal([outside.selectionStart, outside.selectionEnd, outside.selectionDirection], [2, 5, 'backward'])
    return
  }
  const field = editableField(editor, 'b'), native = window.getSelection()
  assert(document.activeElement === field, 'Old toolbar action reclaimed another author field')
  equal(editor.blocks.currentId, 'b', 'Old toolbar action replaced the newer current block')
  equal([getTextOffset(field, native.anchorNode, native.anchorOffset), getTextOffset(field, native.focusNode, native.focusOffset)], [4, 4],
    'Old toolbar action replaced the newer caret')
}

for (const type of ['caseTransform', 'align']) for (const takeover of ['ordinary', 'outside', 'another field']) {
  test(`toolbar commit focus / inline ${type} / ${takeover}`, async () => {
    const diagnostics = [], commits = []
    const editor = make([para('a', 'Alpha'), para('b', 'Bravo')], {
      locale: en, inlineTools: createDefaultInlineTools({ types: [type] }), onDiagnostic: value => diagnostics.push(value),
    })
    const outside = document.createElement('input')
    outside.value = 'External draft'
    // A consumer may contain its control's bubbling focus event. The editor
    // must still observe native ownership during the capture phase.
    outside.addEventListener('focusin', event => event.stopPropagation())
    document.body.append(outside)
    try {
      const before = editor.save().blocks
      const source = editableField(editor, 'a')
      select(source, 0, 5)
      document.dispatchEvent(new Event('selectionchange'))
      editor.on('transaction:committed', event => {
        if (event.action !== 'commit') return
        commits.push(event.name)
        if (takeover !== 'ordinary') focusSuccessor(editor, outside, takeover)
      })
      const toolbar = editorHolder(editor).querySelector('.oe-inline-toolbar')
      toolbar.querySelector(`[data-tool="${type}"]`).click()
      if (type === 'align') toolbar.querySelector('.oe-inline-toolbar__align-panel [aria-label="Align center"]').click()
      await Promise.resolve()
      const after = editor.save().blocks
      equal(commits, [type === 'align' ? 'format.text-align' : 'inline.caseTransform'])
      equal(after, type === 'align'
        ? [{ ...before[0], tunes: { textAlign: 'center' } }, before[1]]
        : [{ ...before[0], data: { text: 'ALPHA' } }, before[1]])
      if (takeover === 'ordinary') {
        assert(document.activeElement === source, 'Ordinary formatting lost author focus')
        equal(window.getSelection().toString(), type === 'align' ? 'Alpha' : 'ALPHA')
      } else assertSuccessorFocus(editor, outside, takeover)
      equal(editor.undo(), true)
      equal(editor.save().blocks, before)
      equal(editor.canUndo, false, 'Formatting created more than one history entry')
      equal(editor.redo(), true)
      equal(editor.save().blocks, after)
      equal(diagnostics, [])
    } finally { outside.remove() }
  })
}

for (const action of ['conversion', 'heading level']) for (const takeover of ['ordinary', 'outside', 'another field', 'queued outside', 'queued another field']) {
  test(`toolbar commit focus / inline ${action} / ${takeover}`, async () => {
    const diagnostics = [], commits = []
    const source = action === 'conversion' ? para('a', 'Alpha')
      : { id: 'a', type: 'heading', dataVersion: 2, data: { text: 'Alpha', level: 2 } }
    const editor = make([source, para('b', 'Bravo')], {
      locale: en, inlineTools: [], plugins: [createParagraphPlugin(), createHeadingPlugin()],
      blockInsertAnimationMs: 0, blockMoveAnimationMs: 0, blockRemoveAnimationMs: 0,
      onDiagnostic: value => diagnostics.push(value),
    })
    const outside = document.createElement('input')
    outside.value = 'External draft'
    outside.addEventListener('focusin', event => event.stopPropagation())
    document.body.append(outside)
    try {
      const before = editor.save().blocks
      select(editableField(editor, 'a'), 0, 5)
      document.dispatchEvent(new Event('selectionchange'))
      const toolbar = editorHolder(editor).querySelector('.oe-inline-toolbar')
      toolbar.querySelector(action === 'conversion' ? '.oe-inline-toolbar__type-select' : '.oe-inline-toolbar__level-select').click()
      const item = toolbar.querySelector(action === 'conversion' ? '[data-plugin-type="heading"]' : '[data-action-id="h3"]')
      assert(item, `Inline action is missing: ${action}`)
      editor.on('transaction:committed', event => {
        if (event.action !== 'commit') return
        commits.push(event.name)
        if (takeover.startsWith('queued')) queueMicrotask(() => focusSuccessor(editor, outside, takeover))
        else if (takeover !== 'ordinary') focusSuccessor(editor, outside, takeover)
      })
      item.click()
      await Promise.resolve()
      const after = editor.save().blocks
      equal(commits, [action === 'conversion' ? 'selection.convert' : 'block.inline-control'])
      equal(after, [{ ...before[0], type: 'heading', data: { text: 'Alpha', level: action === 'conversion' ? 2 : 3 } }, before[1]])
      if (takeover === 'ordinary') {
        const field = editableField(editor, 'a'), native = window.getSelection()
        assert(document.activeElement === field, 'Ordinary inline block action lost author focus')
        equal([getTextOffset(field, native.anchorNode, native.anchorOffset), getTextOffset(field, native.focusNode, native.focusOffset)],
          action === 'conversion' ? [0, 0] : [0, 5])
      } else assertSuccessorFocus(editor, outside, takeover)
      equal(editor.undo(), true)
      equal(editor.save().blocks, before)
      equal(editor.canUndo, false, 'Inline block action created more than one history entry')
      equal(editor.redo(), true)
      equal(editor.save().blocks, after)
      equal(diagnostics, [])
    } finally { outside.remove() }
  })
}

for (const action of ['Duplicate', 'Move down', 'Delete']) for (const takeover of ['ordinary', 'outside', 'another field', 'queued outside']) {
  test(`toolbar commit focus / block ${action} / ${takeover}`, async () => {
    const diagnostics = [], commits = []
    const editor = make([para('a', 'Alpha'), para('b', 'Bravo')], {
      locale: en, inlineTools: [], blockInsertAnimationMs: 0, blockMoveAnimationMs: 0, blockRemoveAnimationMs: 0,
      onDiagnostic: value => diagnostics.push(value),
    })
    const outside = document.createElement('input')
    outside.value = 'External draft'
    outside.addEventListener('focusin', event => event.stopPropagation())
    document.body.append(outside)
    try {
      const before = editor.save().blocks
      editor.blocks.focus('a', { offset: 2 })
      const holder = editorHolder(editor), settings = holder.querySelector('.oe-settings-menu')
      holder.querySelector('.oe-toolbar__drag').click()
      const item = [...settings.querySelectorAll('.oe-settings-menu__item')]
        .find(node => node.querySelector('.oe-settings-menu__label')?.textContent === action)
      assert(item, `Settings action is missing: ${action}`)
      editor.on('transaction:committed', event => {
        if (event.action !== 'commit') return
        commits.push(event.name)
        if (takeover === 'queued outside') queueMicrotask(() => focusSuccessor(editor, outside, takeover))
        else if (takeover !== 'ordinary') focusSuccessor(editor, outside, takeover)
      })
      item.click()
      await Promise.resolve()
      const after = editor.save().blocks
      equal(commits, [action === 'Duplicate' ? 'block.duplicate' : action === 'Delete' ? 'block.remove' : 'block.move'])
      if (action === 'Duplicate') {
        equal(after.map(block => [block.type, block.data.text]), [['paragraph', 'Alpha'], ['paragraph', 'Alpha'], ['paragraph', 'Bravo']])
        assert(after[1].id !== 'a' && after[1].id !== 'b', 'Duplicate did not receive a fresh id')
      } else equal(after, action === 'Delete' ? [before[1]] : [before[1], before[0]])
      if (takeover === 'ordinary') {
        if (action === 'Move down') {
          assert(document.activeElement === settings && settings.style.display !== 'none', 'Ordinary move lost its usable settings menu')
          const up = [...settings.querySelectorAll('.oe-settings-menu__item')]
            .find(node => node.querySelector('.oe-settings-menu__label')?.textContent === 'Move up')
          assert(up?.getAttribute('aria-disabled') !== 'true', 'Moved block cannot move back up')
        } else assert(document.activeElement === editableField(editor, action === 'Delete' ? 'b' : after[1].id), 'Ordinary block action lost its planned focus')
      } else assertSuccessorFocus(editor, outside, takeover)
      equal(editor.undo(), true)
      equal(editor.save().blocks, before)
      equal(editor.canUndo, false, 'Block action created more than one history entry')
      equal(editor.redo(), true)
      equal(editor.save().blocks, after)
      equal(diagnostics, [])
    } finally { outside.remove() }
  })
}

await run()
