
import pickerStyles from '@shelamkoff/color-picker/styles.css?inline'
import { createEditor } from '../../core/index.js'
import { createColorSwatchPlugin } from '../../inline-plugins/color.js'
import { createDefaultInlineTools } from '../../inline-tools/defaults.js'
import { createParagraphPlugin } from '../../plugins/paragraph/index.js'
import { test, make, blockElement, editorRoot, editorHolder, equal, assert, pause, run } from './regressions/harness.js'
import { assertPopupFitsViewport, positionTransformedHolder } from './regressions/transformed-popup-fixture.js'
import { clickNative, dispatchKey, printable } from './native-input-helpers.js'

test('Escape cancels the color widget preview, releases its popup, and returns keyboard focus', async () => {
  const editor = make([{ id: 'a', type: 'paragraph', dataVersion: 2, data: { text: 'Alpha {{w_color}}' }, inline: { w_color: { type: 'color', dataVersion: 1, data: { value: '#123456' } } } }], { inlinePlugins: [createColorSwatchPlugin()], injectStyles: true })
  const before = editor.save().blocks, root = editorRoot(editor)
  const swatch = blockElement(editor, 'a').querySelector('[data-inline-plugin="color"]')
  await clickNative(swatch)
  const input = root.querySelector('.oe-ip-popup .oe-color-hex')
  assert(input)
  await clickNative(input)
  await dispatchKey('a', 'KeyA', 65, 2)
  for (const character of '#ff0000') await printable(character)
  await dispatchKey('Tab', 'Tab', 9)
  equal(swatch.querySelector('.oe-ip__label').textContent, '#ff0000')
  equal(editor.save().blocks, before); equal(editor.canUndo, false)
  await dispatchKey('Escape', 'Escape', 27)
  assert(!root.querySelector('.oe-ip-popup'), 'Escape retained the owned color popup')
  equal(swatch.querySelector('.oe-ip__label').textContent, '#123456')
  equal(document.activeElement, swatch)
  equal(editor.save().blocks, before); equal(editor.canUndo, false)
  await dispatchKey('Enter', 'Enter', 13)
  assert(root.querySelector('.oe-ip-popup'), 'Escape did not restore keyboard access to the widget')
  editor.setReadOnly(true)
  assert(!root.querySelector('.oe-ip-popup'))
  editor.destroy()
  assert(!document.querySelector('.oe-ip-popup'))
})

test('Focus transfer to a window dismisses the swatch without changing the document', () => {
  const editor = make([colorWidgetBlock('#123456')], { inlinePlugins: [createColorSwatchPlugin()] })
  try {
    const before = editor.save().blocks
    const holder = editorHolder(editor)
    blockElement(editor, 'a').querySelector('[data-inline-plugin="color"]').click()
    const field = holder.querySelector('.oe-ip-popup .oe-color-hex')
    assert(field, 'The color picker must open before focus moves')
    field.dispatchEvent(new FocusEvent('focusout', { bubbles: true, relatedTarget: window }))
    assert(!holder.querySelector('.oe-ip-popup'), 'Focus left the document but the popup stayed open')
    equal(editor.save().blocks, before)
    equal(editor.canUndo, false)
  } finally { editor.destroy() }
})

for (const action of ['delete-block', 'destroy-editor']) test('Open color popup cleans up after ' + action + ' without accessing a revoked widget', async () => {
  const editor = make([{ id: 'a', type: 'paragraph', dataVersion: 2, data: { text: 'Alpha {{w_color}}' }, inline: { w_color: { type: 'color', dataVersion: 1, data: { value: '#123456' } } } }], { inlinePlugins: [createColorSwatchPlugin()], injectStyles: true })
  const errors = [], originalError = console.error
  console.error = (...args) => { if (args[0] === 'Inline popup cleanup failed') errors.push(args); else originalError(...args) }
  try {
    await clickNative(blockElement(editor, 'a').querySelector('[data-inline-plugin="color"]'))
    assert(editorRoot(editor).querySelector('.oe-ip-popup'))
    if (action === 'delete-block') editor.blocks.remove('a')
    else editor.destroy()
    await pause(50)
    assert(!document.querySelector('.oe-ip-popup'), 'Deleted widget kept its popup')
    equal(errors.length, 0, 'Popup cleanup read from a revoked widget')
  } finally { console.error = originalError; editor.destroy() }
})

for (const opened of [false, true]) test(`Color swatch ignores a popup request from a task cancelled during destruction / ${opened ? 'open picker' : 'closed picker'}`, () => {
  const paragraph = createParagraphPlugin()
  let context
  const editor = make([colorWidgetBlock('#123456')], {
    inlinePlugins: [createColorSwatchPlugin()],
    plugins: [{
      ...paragraph,
      setup(runtimeContext) {
        const runtime = paragraph.setup(runtimeContext)
        return {
          ...runtime,
          create(initial, instanceContext) {
            context = instanceContext
            return runtime.create(initial, instanceContext)
          },
        }
      },
    }],
  })
  const holder = editorHolder(editor)
  const swatch = blockElement(editor, 'a').querySelector('[data-inline-plugin="color"]')
  assert(swatch, 'Color swatch did not mount')
  if (opened) {
    swatch.click()
    assert(holder.querySelector('.oe-ip-popup'), 'The fixture never opened the live picker')
  }
  const task = context.beginTask()
  let aborts = 0
  task.signal.addEventListener('abort', () => {
    aborts++
    swatch.click()
  }, { once: true })

  const errors = [], originalError = console.error
  console.error = (...args) => {
    if (args[0] === 'Inline popup cleanup failed') errors.push(String(args[1]))
    else originalError(...args)
  }
  try { editor.destroy() } finally { console.error = originalError }
  equal(aborts, 1, 'The fixture never cancelled the owning block task')
  equal(errors, [], 'Retiring a picker tried to restore a revoked preview')
  equal(holder.childElementCount, 0, 'Editor destruction retained the color popup or editor root')
})

test('Color widget popup fits the narrow viewport and its Apply button accepts a native click', async () => {
  await window.__testInput('Viewport.set', { width: 390, height: 520 })
  try {
    const editor = make([{ id: 'a', type: 'paragraph', dataVersion: 2, data: { text: 'Alpha {{w_color}}' }, inline: { w_color: { type: 'color', dataVersion: 1, data: { value: '#123456' } } } }], { inlinePlugins: [createColorSwatchPlugin()], injectStyles: true })
    const before = editor.save().blocks, root = editorRoot(editor)
    blockElement(editor, 'a').querySelector('.oe-paragraph').style.textAlign = 'right'
    const swatch = blockElement(editor, 'a').querySelector('[data-inline-plugin="color"]')
    await clickNative(swatch)
    const popup = root.querySelector('.oe-ip-popup')
    assert(popup)
    const bounds = popup.getBoundingClientRect()
    assert(bounds.left >= 8 && bounds.right <= innerWidth - 8, 'Color popup escaped viewport horizontally: ' + JSON.stringify(bounds.toJSON()))
    assert(bounds.top >= 8 && bounds.bottom <= innerHeight - 8, 'Color popup escaped viewport vertically: ' + JSON.stringify(bounds.toJSON()))
    const apply = popup.querySelector('.oe-color-btn--apply')
    assert(apply)
    await clickNative(apply)
    assert(!root.querySelector('.oe-ip-popup'), 'Visible Apply button did not close its popup')
    equal(editor.save().blocks, before); equal(editor.canUndo, false)
  } finally { await window.__testInput('Viewport.reset') }
})

for (const width of [390, 1280]) test(`Color Apply remains clickable under a transformed host at width ${width}`, async () => {
  await window.__testInput('Viewport.set', { width, height: 600 })
  try {
    const editor = make([colorWidgetBlock('#123456')], { inlinePlugins: [createColorSwatchPlugin()], injectStyles: true })
    positionTransformedHolder(editorHolder(editor))
    const root = editorRoot(editor), before = editor.save().blocks
    await clickNative(blockElement(editor, 'a').querySelector('[data-inline-plugin="color"]'))
    const popup = root.querySelector('.oe-ip-popup')
    assertPopupFitsViewport(popup)
    await clickNative(popup.querySelector('.oe-color-btn--apply'))
    assert(!root.querySelector('.oe-ip-popup'), 'Visible Apply button did not close its popup')
    equal(editor.save().blocks, before)
    equal(editor.canUndo, false)
  } finally { await window.__testInput('Viewport.reset') }
})

test('Open color widget popup follows its source while the document scrolls', async () => {
  await window.__testInput('Viewport.set', { width: 390, height: 520 })
  const oldMinHeight = document.body.style.minHeight
  try {
    document.body.style.minHeight = '1400px'
    const editor = make([{ id: 'a', type: 'paragraph', dataVersion: 2, data: { text: 'Alpha {{w_color}}' }, inline: { w_color: { type: 'color', dataVersion: 1, data: { value: '#123456' } } } }], { inlinePlugins: [createColorSwatchPlugin()], injectStyles: true })
    editorHolder(editor).style.marginTop = '210px'
    const swatch = blockElement(editor, 'a').querySelector('[data-inline-plugin="color"]')
    await clickNative(swatch)
    const popup = editorRoot(editor).querySelector('.oe-ip-popup')
    assert(popup)
    const previous = { anchor: swatch.getBoundingClientRect(), popup: popup.getBoundingClientRect() }
    window.scrollBy(0, 60); await pause(80)
    const current = { anchor: swatch.getBoundingClientRect(), popup: popup.getBoundingClientRect() }
    assert(previous.anchor.top - current.anchor.top >= 50, 'Scroll fixture did not move its source')
    // The available space may move the picker from above the swatch to below it.
    for (const { popup, anchor } of [previous, current]) {
      const gap = Math.max(anchor.top - popup.bottom, popup.top - anchor.bottom)
      assert(Math.abs(gap - 4) < 1, 'Popup lost its gap to the moving swatch: ' + gap)
      assert(popup.top >= 8 && popup.bottom <= innerHeight - 8, 'Popup escaped the viewport on scroll')
    }
    await window.__testInput('Viewport.set', { width: 320, height: 390 }); await pause(80)
    const resized = popup.getBoundingClientRect()
    assert(resized.left >= 8 && resized.right <= innerWidth - 8 && resized.top >= 8 && resized.bottom <= innerHeight - 8, 'Resizing retained the old popup bounds')
    await clickNative(popup.querySelector('.oe-color-btn--apply'))
    assert(!editorRoot(editor).querySelector('.oe-ip-popup'))
    equal(editor.canUndo, false)
  } finally {
    document.body.style.minHeight = oldMinHeight
    window.scrollTo(0, 0); await window.__testInput('Viewport.reset')
  }
})

test('Tall inline popup stays scrollable inside a short viewport and commits through its lower button', async () => {
  await window.__testInput('Viewport.set', { width: 390, height: 180 })
  const oldMinHeight = document.body.style.minHeight
  try {
    document.body.style.minHeight = '1400px'
    const definition = {
      type: 'panel', icon: '', label: { key: 'title', fallback: 'Panel' },
      schema: { currentVersion: 1, createDefault: () => ({ name: 'Open' }), encode: data => ({ dataVersion: 1, data }), decode: input => input },
      setup(runtime) {
        return {
          create(_id, data, context) {
            const trigger = document.createElement('button')
            trigger.type = 'button'; trigger.textContent = data.name; trigger.dataset.inlinePlugin = 'panel'
            trigger.addEventListener('click', () => {
              const surface = document.createElement('div'), spacer = document.createElement('p'), apply = document.createElement('button')
              surface.style.width = '280px'
              spacer.textContent = 'Long panel content'; spacer.style.height = '430px'
              apply.type = 'button'; apply.textContent = 'Apply'; apply.dataset.testApply = ''
              let handle
              apply.addEventListener('click', () => { context.updateData(current => ({ name: current.name + '!' })); handle.close() }, { signal: context.signal })
              surface.append(spacer, apply); handle = runtime.showPopup(trigger, surface)
            }, { signal: context.signal })
            return { element: trigger, update(next) { trigger.textContent = next.name }, setReadOnly(value) { trigger.disabled = value }, destroy() {} }
          },
          destroy() {},
        }
      },
    }
    const editor = make([{ id: 'a', type: 'paragraph', dataVersion: 2, data: { text: '{{w_panel}}' }, inline: { w_panel: { type: 'panel', dataVersion: 1, data: { name: 'Open' } } } }], { inlinePlugins: [definition], injectStyles: true })
    editorHolder(editor).style.marginTop = '600px'
    const before = editor.save().blocks, root = editorRoot(editor), events = []
    editor.on('transaction:committed', event => events.push(event))
    await clickNative(blockElement(editor, 'a').querySelector('[data-inline-plugin="panel"]'))
    const popup = root.querySelector('.oe-ip-popup')
    assert(popup)
    const bounds = popup.getBoundingClientRect()
    assert(bounds.top >= 8 && bounds.bottom <= innerHeight - 8, 'Tall popup escaped its short viewport: ' + JSON.stringify(bounds.toJSON()))
    assert(popup.scrollHeight > popup.clientHeight, 'Tall popup clipped its lower controls without a scroll surface')
    window.scrollTo(0, 0); await pause(80)
    assert(blockElement(editor, 'a').getBoundingClientRect().top > innerHeight, 'The scroll fixture kept its source on screen')
    const offscreen = popup.getBoundingClientRect()
    assert(offscreen.top >= 8 && offscreen.bottom <= innerHeight - 8, 'Offscreen source let its popup overflow: ' + JSON.stringify(offscreen.toJSON()))
    await clickNative(popup.querySelector('[data-test-apply]'))
    assert(!root.querySelector('.oe-ip-popup'))
    const after = editor.save().blocks
    equal(after[0].inline.w_panel.data, { name: 'Open!' }); equal(events.length, 1)
    editor.blocks.focus('a')
    await dispatchKey('z', 'KeyZ', 90, 2); equal(editor.save().blocks, before)
    await dispatchKey('z', 'KeyZ', 90, 10); equal(editor.save().blocks, after)
  } finally {
    document.body.style.minHeight = oldMinHeight
    window.scrollTo(0, 0); await window.__testInput('Viewport.reset')
  }
})

test('Color Apply restores source keyboard focus and one native Undo/Redo action', async () => {
  const editor = make([{ id: 'a', type: 'paragraph', dataVersion: 2, data: { text: 'Alpha {{w_color}}' }, inline: { w_color: { type: 'color', dataVersion: 1, data: { value: '#123456' } } } }], { inlinePlugins: [createColorSwatchPlugin()], injectStyles: true })
  const before = editor.save().blocks, root = editorRoot(editor)
  const swatch = blockElement(editor, 'a').querySelector('[data-inline-plugin="color"]')
  await clickNative(swatch)
  const input = root.querySelector('.oe-ip-popup .oe-color-hex')
  await clickNative(input); await dispatchKey('a', 'KeyA', 65, 2)
  for (const character of '#ff0000') await printable(character)
  await dispatchKey('Tab', 'Tab', 9)
  equal(editor.save().blocks, before); equal(editor.canUndo, false)
  await clickNative(root.querySelector('.oe-ip-popup .oe-color-btn--apply'))
  const after = editor.save().blocks
  equal(after[0].inline.w_color.data, { value: '#ff0000' })
  assert(!root.querySelector('.oe-ip-popup'))
  equal(document.activeElement, swatch, 'Apply lost keyboard ownership of its source widget')
  await dispatchKey('z', 'KeyZ', 90, 2); equal(editor.save().blocks, before); equal(editor.canUndo, false)
  await dispatchKey('z', 'KeyZ', 90, 10); equal(editor.save().blocks, after)
})

test('Applying the unchanged widget color preserves Redo and publishes no author transaction', async () => {
  const editor = make([{ id: 'a', type: 'paragraph', dataVersion: 2, data: { text: 'Alpha {{w_color}}' }, inline: { w_color: { type: 'color', dataVersion: 1, data: { value: '#123456' } } } }], { inlinePlugins: [createColorSwatchPlugin()], injectStyles: true })
  const before = editor.save().blocks, events = []
  editor.blocks.focus('a', { offset: 2 }); await printable('X')
  const changed = editor.save().blocks
  await dispatchKey('z', 'KeyZ', 90, 2)
  equal(editor.save().blocks, before); equal(editor.canUndo, false); equal(editor.canRedo, true)
  editor.on('transaction:committed', event => events.push(event))
  await clickNative(blockElement(editor, 'a').querySelector('[data-inline-plugin="color"]'))
  await clickNative(editorRoot(editor).querySelector('.oe-ip-popup .oe-color-btn--apply'))
  equal(editor.save().blocks, before); equal(editor.canUndo, false); equal(editor.canRedo, true); equal(events.length, 0)
  await dispatchKey('z', 'KeyZ', 90, 10); equal(editor.save().blocks, changed)
  await dispatchKey('z', 'KeyZ', 90, 2); equal(editor.save().blocks, before)
})

for (const destination of ['outside', 'another field', 'outside then blur']) test(`Color Apply preserves focus handed to ${destination} during commit`, async () => {
  const outside = document.createElement('input')
  outside.value = 'Host form'
  document.body.append(outside)
  const editor = make([
    { id: 'a', type: 'paragraph', dataVersion: 2, data: { text: 'Alpha {{w_color}}' },
      inline: { w_color: { type: 'color', dataVersion: 1, data: { value: '#123456' } } } },
    { id: 'b', type: 'paragraph', dataVersion: 2, data: { text: 'Bravo' } },
  ], { inlinePlugins: [createColorSwatchPlugin()], injectStyles: true })
  try {
    const before = editor.save().blocks
    const root = editorRoot(editor)
    const swatch = blockElement(editor, 'a').querySelector('[data-inline-plugin="color"]')
    const sibling = blockElement(editor, 'b').querySelector('[contenteditable="true"]')
    const target = destination === 'another field' ? sibling : outside
    await clickNative(swatch)
    await clickNative(root.querySelector('.oe-ip-popup .oe-color-hex'))
    await dispatchKey('a', 'KeyA', 65, 2)
    for (const character of '#ff0000') await printable(character)
    await dispatchKey('Tab', 'Tab', 9)
    equal(editor.save().blocks, before)
    const commits = []
    let focusAtCommit
    const stop = editor.on('transaction:committed', event => {
      commits.push(event.action)
      target.focus()
      if (target === outside) outside.setSelectionRange(1, 4, 'backward')
      else window.getSelection().setBaseAndExtent(sibling.firstChild, 3, sibling.firstChild, 3)
      focusAtCommit = document.activeElement
      if (destination === 'outside then blur') outside.blur()
    })
    const apply = root.querySelector('.oe-ip-popup .oe-color-btn--apply')
    let trusted = false
    apply.addEventListener('click', event => { trusted = event.isTrusted }, { capture: true })
    try { await clickNative(apply) } finally { stop() }
    assert(trusted, 'Apply did not receive a trusted click')
    assert(focusAtCommit === target, 'The host did not acquire the target during publication')
    const after = structuredClone(before)
    after[0].inline.w_color.data.value = '#ff0000'
    equal(editor.save().blocks, after)
    equal(commits, ['commit'])
    assert(!root.querySelector('.oe-ip-popup'), 'Committed Color popup was not dismissed')
    const expectedFocus = destination === 'outside then blur' ? document.body : target
    assert(document.activeElement === expectedFocus, 'Color Apply reclaimed focus from the commit observer')
    if (target === outside) equal([outside.selectionStart, outside.selectionEnd, outside.selectionDirection], [1, 4, 'backward'])
    else {
      const native = window.getSelection()
      assert(native.anchorNode === sibling.firstChild && native.isCollapsed, 'The observer did not retain its author caret')
      equal(native.anchorOffset, 3)
      equal(editor.blocks.currentId, 'b')
    }
    editor.blocks.focus('b')
    await dispatchKey('z', 'KeyZ', 90, 2); equal(editor.save().blocks, before); equal(editor.canUndo, false)
    await dispatchKey('z', 'KeyZ', 90, 10); equal(editor.save().blocks, after); equal(editor.canRedo, false)
  } finally { outside.remove() }
})

test('A color widget in the module document has the full palette under Trusted Types', () => {
  const editor = make([colorWidgetBlock('#123456')], { inlinePlugins: [createColorSwatchPlugin()], injectStyles: true })
  blockElement(editor, 'a').querySelector('[data-inline-plugin="color"]').click()
  const palette = editorRoot(editor).querySelector('.oe-ip-popup .oe-color-sv')
  assert(palette, 'The same-document color widget is missing its saturation and brightness controls')
  equal(palette.getAttribute('role'), 'slider')
})

test('A color widget in a foreign document keeps the look of a translucent OKLCH color', async () => {
  const source = 'oklch(0.62795536 0.25768331 29.23388519 / .5)'
  const frame = document.createElement('iframe')
  document.body.append(frame)
  let editor
  try {
    const doc = frame.contentDocument
    const style = doc.createElement('style')
    style.textContent = pickerStyles
    doc.head.append(style)
    const holder = doc.createElement('section')
    doc.body.append(holder)
    editor = createEditor({
      holder,
      plugins: [createParagraphPlugin()],
      inlinePlugins: [createColorSwatchPlugin()],
      injectStyles: false,
      data: { version: '2.0.0', blocks: [colorWidgetBlock(source)] },
    })
    holder.querySelector('[data-inline-plugin="color"]').click()
    const picker = holder.querySelector('.oe-ip-popup .oe-color-dropdown--native-realm')
    assert(picker, 'The foreign document did not open its own color picker')
    equal(picker.querySelector('input[type="color"]').value, '#ff0000', 'The OKLCH red turns into a different sRGB color')
    equal(picker.querySelector('input[type="range"]').value, '0.5', 'The picker lost the saved alpha')

    const preview = picker.querySelector('.oe-color-preview')
    const painted = frame.contentWindow.getComputedStyle(preview).backgroundImage
    assert(painted.startsWith('linear-gradient(rgba(255, 0, 0, 0.5),'), 'Unexpected preview paint: ' + painted)

    picker.querySelector('.oe-color-btn--apply').click()
    equal(editor.save().blocks[0].inline.w_color.data.value, 'rgba(255, 0, 0, 0.5)')
    assert(editor.canUndo, 'Applying the normalized color did not create an undo step')
    editor.undo()
    equal(editor.save().blocks[0].inline.w_color.data.value, source)
  } finally {
    editor?.destroy()
    frame.remove()
  }
})

test('The background tool opens a saved translucent OKLCH color', async () => {
  const editor = make([{
    id: 'a', type: 'paragraph', dataVersion: 2,
    data: { text: '<span style="background-color: oklch(0.62795536 0.25768331 29.23388519 / .5)">Alpha</span>' },
  }], { inlineTools: createDefaultInlineTools({ types: ['bgcolor'] }), injectStyles: true })
  const before = editor.save().blocks
  const root = editorRoot(editor)
  const field = blockElement(editor, 'a').querySelector('.oe-paragraph')
  const text = field.querySelector('span').firstChild
  field.focus()
  window.getSelection().setBaseAndExtent(text, 0, text, 5)
  document.dispatchEvent(new Event('selectionchange'))
  await pause(60)
  await clickNative(root.querySelector('[data-tool="bgcolor"]'))
  const input = root.querySelector('.oe-color-dropdown .oe-color-hex')
  equal(input.value, '#ff000080', 'The toolbar lost the selected background color or its alpha')
  await clickNative(input)
  await dispatchKey('Escape', 'Escape', 27)
  equal(editor.save().blocks, before)
  equal(editor.canUndo, false)
})

function colorWidgetBlock(value) {
  return {
    id: 'a', type: 'paragraph', dataVersion: 2, data: { text: 'Alpha {{w_color}}' },
    inline: { w_color: { type: 'color', dataVersion: 1, data: { value } } },
  }
}

await run()
