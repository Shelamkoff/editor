import { createEditor } from '../../core/index.js'
import { createColorSwatchPlugin } from '../../inline-plugins/color.js'
import { createDefaultInlineTools } from '../../inline-tools/defaults.js'
import { createParagraphPlugin } from '../../plugins/paragraph/index.js'
import { bgColorRealmCases, runBgColorRealmCase } from './bgcolor-realm-fixture.js'
import { dispatchKey, waitForStyles } from './native-input-helpers.js'
import { test, assert, equal, para, pause, run } from './regressions/harness.js'
for (const spec of bgColorRealmCases) test(`Background color foreign document ${spec.id}`, async () => {
  const result = await runBgColorRealmCase({ spec, nativeInput: (method, params) => window.__testInput(method, params) })
  ;(window.__bgColorRealmResults ??= []).push(result)
  assert(!result.error, result.error); equal(result.completedPhases, result.planned)
  equal(result.diagnostics, []); equal(result.unsupported, [])
  for (const observation of result.observations) equal(observation.actual, observation.expected, `${observation.phase}/${observation.property}`)
})

async function withForeignPicker(block, background, inspect) {
  const frame = document.createElement('iframe')
  frame.style.cssText = 'display:block;width:1000px;height:680px;border:0'
  document.body.append(frame)
  const doc = frame.contentDocument
  const holder = doc.createElement('section')
  holder.style.cssText = 'width:780px;margin:120px auto'
  doc.body.append(holder)
  let editor
  try {
    editor = createEditor({
      holder, injectStyles: true, plugins: [createParagraphPlugin()],
      inlineTools: createDefaultInlineTools({ types: background ? ['bgcolor'] : [] }),
      inlinePlugins: [createColorSwatchPlugin()], data: { version: '2.0.0', blocks: [block] },
    })
    const click = async control => {
      assert(control?.ownerDocument === doc, 'Missing foreign picker control')
      frame.scrollIntoView({ block: 'nearest' })
      control.scrollIntoView({ block: 'nearest' })
      await waitForStyles(doc)
      const bounds = frame.getBoundingClientRect()
      const rect = control.getBoundingClientRect()
      let delivered = false
      const observe = event => { delivered = event.isTrusted && control.contains(event.target) }
      doc.addEventListener('mousedown', observe, { capture: true, once: true })
      try {
        await window.__testInput('Input.click', {
          x: bounds.left + rect.left + rect.width / 2,
          y: bounds.top + rect.top + rect.height / 2,
        })
      } finally { doc.removeEventListener('mousedown', observe, true) }
      assert(delivered, 'The native click did not hit the foreign picker control')
      await pause(30)
    }
    if (background) {
      const field = holder.querySelector('.oe-paragraph')
      field.focus()
      frame.contentWindow.getSelection().selectAllChildren(field)
      await pause(80)
    }
    await click(holder.querySelector(background ? '[data-tool="bgcolor"]' : '[data-inline-plugin="color"]'))
    const picker = holder.querySelector('.oe-color-dropdown--native-realm')
    const input = picker?.querySelector('.oe-color-hex')
    assert(input, 'The foreign editor did not open its own color picker')
    const type = async value => {
      await click(input)
      await dispatchKey('a', 'KeyA', 65, 2)
      await window.__testInput('Input.insertText', { text: value })
      equal(input.value, value)
    }
    await inspect({ editor, picker, input, click, type })
  } finally {
    editor?.destroy()
    frame.remove()
  }
}

test('Resizing a foreign editor keeps the active color picker within its viewport', async () => {
  await withForeignPicker(para('a', 'Alpha'), true, async ({ editor, picker, input }) => {
    const view = picker.ownerDocument.defaultView
    const errors = []
    view.addEventListener('error', event => errors.push(event.message))
    const resized = new Promise(resolve => view.addEventListener('resize', resolve, { once: true }))
    view.frameElement.style.width = '560px'
    await resized
    equal(errors, [])
    const rect = picker.getBoundingClientRect()
    assert(input.checkVisibility() && rect.left >= 0 && rect.right <= view.innerWidth)
    equal(editor.canUndo, false)
  })
})

test('Invalid foreign background color leaves the selected document unchanged and allows correction', async () => {
  await withForeignPicker(para('a', 'Alpha'), true, async ({ editor, picker, input, click, type }) => {
    const before = editor.save().blocks
    const apply = picker.querySelector('.oe-color-btn--apply')
    await type('not-a-color')
    await click(apply)
    equal(editor.save().blocks, before)
    equal(editor.canUndo, false)
    assert(picker.checkVisibility())
    equal(input.value, 'not-a-color')
    equal(input.getAttribute('aria-invalid'), 'true')

    await type('rebeccapurple')
    await click(apply)
    assert(!picker.checkVisibility())
    assert(editor.save().blocks[0].data.text.includes('background-color: rgb(102, 51, 153)'))
    assert(editor.undo())
    equal(editor.save().blocks, before)
  })
})

test('Foreign Color Swatch waits for explicit color confirmation after an IME key', async () => {
  const block = para('a', '{{swatch}}', { inline: { swatch: { type: 'color', dataVersion: 1, data: { value: '#123456' } } } })
  await withForeignPicker(block, false, async ({ editor, picker, input, type }) => {
    const before = editor.save().blocks
    await type('#663399')
    let trustedCompositionKey = false
    input.addEventListener('keydown', event => {
      trustedCompositionKey = event.isTrusted && event.key === 'Enter' && event.keyCode === 229
    }, { once: true })
    const key = { key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 229, nativeVirtualKeyCode: 229 }
    await window.__testInput('Input.dispatchKeyEvent', { type: 'rawKeyDown', ...key })
    await window.__testInput('Input.dispatchKeyEvent', { type: 'keyUp', ...key })
    assert(trustedCompositionKey)
    equal(editor.save().blocks, before)
    equal(editor.canUndo, false)
    assert(picker.checkVisibility())

    await dispatchKey('Enter', 'Enter', 13)
    equal(editor.save().blocks[0].inline.swatch.data.value, '#663399')
    assert(editor.undo())
    equal(editor.save().blocks, before)
  })
})

await run()
