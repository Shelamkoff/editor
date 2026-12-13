import { createCodePlugin } from '../../../plugins/code/index.js'
import { test, assert, equal, make, editorHolder, blockElement, pause } from './harness.js'
import { dispatchKey, printable } from '../native-input-helpers.js'
import { codeSourceLanguageCases, runCodeSourceLanguageCase } from '../code-source-language-parity-fixture.js'

const keys = { Home: ['Home', 36], ArrowRight: ['ArrowRight', 39], ArrowLeft: ['ArrowLeft', 37],
  ArrowDown: ['ArrowDown', 40], ArrowUp: ['ArrowUp', 38], Tab: ['Tab', 9], Enter: ['Enter', 13], Escape: ['Escape', 27], z: ['KeyZ', 90] }
for (const specification of codeSourceLanguageCases) {
  test(`Code source-language parity ${specification.id}`, async () => {
    const result = await runCodeSourceLanguageCase(specification, { native: async (action, value) => {
      if (action === 'type') { for (const character of value) await printable(character) }
      else if (action === 'click') await window.__testInput('Input.click', value)
      else if (action === 'key') {
        const parts = value.split('+'), key = parts.at(-1), [code, number] = keys[key]
        await dispatchKey(key, code, number, (parts.includes('Control') ? 2 : 0) | (parts.includes('Shift') ? 8 : 0))
      } else throw new Error(`Unknown Code input action: ${action}`)
    } })
    assert(!result.error, result.error)
    equal(result.pageErrors, [], 'Code control raised a page error')
    equal(result.completedPhases, result.plannedPhases, 'Code case did not complete its phase plan')
    equal(result.observations.filter(value => value.status !== 'PASS'), [], 'Code source/language contract failed')
    for (const value of result.observations) equal(value.actual, value.expected, `Recorded verdict differs at ${value.phase}/${value.property}`)
  })
}

for (const width of [390, 1280]) test(`Code language keyboard choice fits the bottom edge at width ${width}`, async () => {
  await window.__testInput('Viewport.set', { width, height: 600 })
  try {
    const code = createCodePlugin()
    const editor = make([{
      id: 'target', type: 'code', dataVersion: code.schema.currentVersion,
      data: { code: 'const answer = 42', language: 'javascript' },
    }], { plugins: [code], injectStyles: true })
    Object.assign(editorHolder(editor).style, {
      position: 'fixed', right: '12px', bottom: '12px', width: 'min(340px, calc(100vw - 32px))',
    })
    editor.blocks.focus('target')
    const block = blockElement(editor, 'target')
    const trigger = block.querySelector('.oe-code-dropdown__trigger')
    const panel = block.querySelector('.oe-code-dropdown__panel')
    const search = panel.querySelector('[role="combobox"]')
    const before = editor.save().blocks
    trigger.focus({ preventScroll: true })
    await dispatchKey('ArrowDown', 'ArrowDown', 40)
    equal(document.activeElement, search, 'Opening the language menu did not focus the search field')
    await dispatchKey('ArrowUp', 'ArrowUp', 38)

    const checkChoice = () => {
      const option = document.getElementById(search.getAttribute('aria-activedescendant'))
      equal(option?.dataset.value, 'plaintext', 'The native arrow key did not select the last language')
      const bounds = panel.getBoundingClientRect(), selected = option.getBoundingClientRect()
      const viewportWidth = Math.min(innerWidth, document.documentElement.clientWidth)
      assert(bounds.left >= 0 && bounds.right <= viewportWidth + 1 && bounds.top >= 0
        && bounds.bottom <= innerHeight + 1 && selected.top >= bounds.top - 1 && selected.bottom <= bounds.bottom + 1,
        'The language panel or keyboard-active choice escaped the viewport: ' + JSON.stringify({ panel: bounds.toJSON(), selected: selected.toJSON() }))
    }
    checkChoice()
    await window.__testInput('Viewport.set', { width: width - 18, height: 510 })
    await pause(80)
    await dispatchKey('ArrowDown', 'ArrowDown', 40)
    await dispatchKey('ArrowUp', 'ArrowUp', 38)
    checkChoice()

    await dispatchKey('Enter', 'Enter', 13)
    const after = editor.save().blocks
    equal(after[0].data.language, 'plaintext')
    equal(trigger.getAttribute('aria-expanded'), 'false')
    equal(document.activeElement, trigger, 'Choosing a language did not restore trigger focus')
    equal(editor.canUndo, true, 'Choosing a language did not create an author history step')
    editor.blocks.focus('target')
    equal(document.activeElement, block.querySelector('textarea'), 'Returning to Code did not focus the source field')
    await dispatchKey('z', 'KeyZ', 90, 2)
    equal(editor.save().blocks, before)
    equal(editor.canUndo, false, 'Choosing a language created more than one history step')
    await dispatchKey('z', 'KeyZ', 90, 10)
    equal(editor.save().blocks, after)
  } finally { await window.__testInput('Viewport.reset') }
})

test('Code language search exits to font size on Tab and closes the popup', async () => {
  const code = createCodePlugin()
  const editor = make([{
    id: 'target', type: 'code', dataVersion: code.schema.currentVersion,
    data: { code: 'const answer = 42', language: 'javascript' },
  }], { plugins: [code], injectStyles: true })
  const before = editor.save().blocks
  const block = blockElement(editor, 'target')
  const trigger = block.querySelector('button[aria-haspopup="listbox"]')
  const search = block.querySelector('[role="combobox"]')
  const size = block.querySelector('select[aria-label="Font size"]')
  trigger.focus()
  await dispatchKey('ArrowDown', 'ArrowDown', 40)
  equal(document.activeElement, search)
  equal(trigger.getAttribute('aria-expanded'), 'true')
  await dispatchKey('Tab', 'Tab', 9)
  equal({ sizeFocused: document.activeElement === size, open: trigger.getAttribute('aria-expanded') },
    { sizeFocused: true, open: 'false' })
  equal(editor.save().blocks, before)
  equal(editor.canUndo, false)
})

for (const key of ['Escape', 'Enter']) test(`Code language IME ${key} leaves the active search in control`, async () => {
  const code = createCodePlugin()
  const editor = make([{
    id: 'target', type: 'code', dataVersion: code.schema.currentVersion,
    data: { code: 'const answer = 42', language: 'javascript' },
  }], { plugins: [code], injectStyles: true })
  const before = editor.save().blocks
  assert(editor.blocks.focus('target'))
  const block = blockElement(editor, 'target')
  const trigger = block.querySelector('.oe-code-dropdown__trigger')
  const search = block.querySelector('.oe-code-dropdown__search')
  trigger.focus()
  await dispatchKey('ArrowDown', 'ArrowDown', 40)
  assert(document.activeElement === search, 'Opening the language menu did not focus the search field')

  const query = key === 'Enter' ? 'python' : '日本'
  await window.__testInput('Input.imeSetComposition', { text: query, selectionStart: query.length, selectionEnd: query.length })
  equal(search.value, query, 'Native IME preedit did not reach the language search')
  let keydown
  search.addEventListener('keydown', event => {
    keydown = { key: event.key, trusted: event.isTrusted, composing: event.isComposing }
  }, { capture: true, once: true })
  await dispatchKey(key, ...keys[key])
  equal(keydown, { key, trusted: true, composing: true })
  equal(trigger.getAttribute('aria-expanded'), 'true', `${key} left the language search during active IME`)
  assert(document.activeElement === search)
  equal(editor.save().blocks, before)
  equal(editor.canUndo, false)

  await window.__testInput('Input.insertText', { text: query })
  await dispatchKey(key, ...keys[key])
  equal(trigger.getAttribute('aria-expanded'), 'false', `${key} after composition did not close the language menu`)
  assert(document.activeElement === trigger)
  if (key === 'Enter') {
    equal(editor.save().blocks[0].data.language, 'python')
    assert(editor.undo())
  }
  equal(editor.save().blocks, before)
  equal(editor.canUndo, false)
})
