import { createCarouselPlugin } from '../../../plugins/carousel/index.js'
import { createParagraphPlugin } from '../../../plugins/paragraph/index.js'
import en from '../../../locale/en.js'
import { waitForCarouselSettings } from '../carousel-settings-helpers.js'
import { clickNative, dispatchKey } from '../native-input-helpers.js'
import { pixel } from '../plugin-parity-fixtures.js'
import { assert, blockElement, editorRoot, equal, make, para, pause, test } from './harness.js'

function mount(options = {}, blocks) {
  const definition = createCarouselPlugin()
  return make(blocks ?? [
    { id: 'main', type: 'carousel', dataVersion: definition.schema.currentVersion, data: {
      slides: [
        { id: 'first', type: 'image', src: pixel, alt: 'First media', caption: 'First caption' },
        { id: 'second', type: 'image', src: pixel, alt: 'Second media', caption: '<strong>Second</strong> caption' },
      ],
      options: { ...definition.schema.createDefault().options, ...options },
    } },
    para('neighbor', 'Unchanged paragraph'),
  ], { injectStyles: true, inlineTools: [], locale: en, plugins: [definition, createParagraphPlugin()] })
}

function settingsButton(editor) {
  return [...blockElement(editor, 'main').querySelectorAll('button')]
    .find(button => button.textContent.trim() === 'Settings')
}

async function openBasicSettings(editor) {
  const block = blockElement(editor, 'main')
  const trigger = settingsButton(editor)
  assert(trigger, 'The Carousel has no Settings button')
  if (trigger.getAttribute('aria-expanded') !== 'true') await clickNative(trigger)
  const panel = block.querySelector('.oe-settings-drawer__dialog')
  assert(panel && !panel.inert, 'The Carousel Settings panel did not open')
  return waitForCarouselSettings(panel)
}

async function openSettings(editor) {
  const settings = await openBasicSettings(editor)
  const summary = settings.querySelector('.oe-carousel-block__advanced > summary')
  assert(summary, 'Carousel advanced settings are missing')
  await clickNative(summary)
  return summary.parentElement
}

async function setting(panel, label) {
  const control = [...panel.querySelectorAll('label')]
    .find(row => row.querySelector('span')?.textContent.trim() === label)?.querySelector('input,select,textarea')
  assert(control, `Carousel Settings is missing ${label}`)
  const sections = []
  for (let element = control.parentElement; element && element !== panel; element = element.parentElement) {
    if (element.matches('details:not([open])')) sections.unshift(element)
  }
  for (const section of sections) await clickNative(section.querySelector('summary'))
  return control
}

async function apply(panel) {
  const button = panel.querySelector('.oe-carousel-block__advanced-form button[type="submit"]')
  assert(button, 'Carousel advanced settings does not expose Apply')
  await clickNative(button)
}

async function enter(input, value) {
  await clickNative(input)
  await dispatchKey('a', 'KeyA', 65, 2)
  await window.__testInput('Input.insertText', { text: value })
  equal(input.value, value, 'Native input did not reach the Carousel setting')
  await dispatchKey('Tab', 'Tab', 9)
}

async function replay(editor, before, after, slideId) {
  editor.blocks.focus('main', { fieldKey: `slide:${slideId}:caption`, offset: 2 })
  await dispatchKey('z', 'KeyZ', 90, 2)
  equal(editor.save().blocks, before, 'Native Undo did not restore the original Carousel')
  equal([editor.canUndo, editor.canRedo], [false, true])
  await dispatchKey('z', 'KeyZ', 90, 10)
  equal(editor.save().blocks, after, 'Native Redo did not reproduce the whole settings action')
}

test('Carousel Settings opens a keyboard-accessible drawer on the right', async () => {
  await window.__testInput('Viewport.set', { width: 1000, height: 720 })
  try {
    const editor = mount()
    const before = editor.save().blocks
    const trigger = settingsButton(editor)
    await clickNative(trigger)
    const dialog = blockElement(editor, 'main').querySelector('.oe-settings-drawer__dialog')
    assert(dialog?.getAttribute('role') === 'dialog', 'Carousel Settings did not open a separate dialog')
    const panel = await waitForCarouselSettings(dialog)
    const rect = dialog.getBoundingClientRect()
    assert(rect.top === 0 && rect.right === document.documentElement.clientWidth
      && rect.bottom === document.documentElement.clientHeight && rect.left > 300,
      'Carousel Settings is not docked to the right viewport edge ' + JSON.stringify(rect.toJSON()))
    const close = dialog.querySelector('button[aria-label="Close settings"]')
    assert(close && document.activeElement === close, 'Opening Settings did not focus the Close button')
    await dispatchKey('Tab', 'Tab', 9, 8)
    assert(panel.contains(document.activeElement), 'Reverse Tab escaped the drawer focus order')
    await dispatchKey('Tab', 'Tab', 9)
    assert(document.activeElement === close, 'Tab did not cycle to the Close button')
    await clickNative(dialog.parentElement.querySelector('.oe-settings-drawer__backdrop'))
    assert(!dialog.isConnected && document.activeElement === trigger, 'Backdrop dismissal did not restore the drawer trigger')
    equal(editor.save().blocks, before)
    equal(editor.canUndo, false)
  } finally { await window.__testInput('Viewport.reset') }
})

for (const width of [1000, 390]) test(`Carousel advanced settings keep compact controls at ${width}px`, async () => {
  await window.__testInput('Viewport.set', { width, height: 720 })
  try {
    const editor = mount()
    const before = editor.save().blocks
    const panel = await openSettings(editor)
    const checkbox = await setting(panel, 'Hide at the first and last slide')
    const { width: checkboxWidth, height: checkboxHeight } = checkbox.getBoundingClientRect()
    assert(checkboxWidth >= 16 && checkboxWidth <= 22 && checkboxHeight >= 16 && checkboxHeight <= 22,
      `The advanced checkbox is ${checkboxWidth} × ${checkboxHeight} CSS pixels`)

    const submit = panel.querySelector('button[type="submit"]')
    const preview = panel.querySelector('button[name="previewSettings"]')
    assert(submit?.offsetHeight >= 32 && preview?.offsetHeight >= 32, 'An advanced action has no button-sized hit area')
    assert(getComputedStyle(submit).backgroundColor !== getComputedStyle(preview).backgroundColor,
      'Apply and Preview use the same presentation')
    const checked = checkbox.checked
    await clickNative(checkbox)
    equal(checkbox.checked, !checked)
    equal(editor.save().blocks, before, 'Toggling an advanced draft authored data before Apply')
  } finally { await window.__testInput('Viewport.reset') }
})

test('Carousel 2 settings: fractional slides from the inline menu survive native history and reload', async () => {
  const editor = mount()
  const before = editor.save().blocks
  await clickNative(blockElement(editor, 'main').querySelector('.oe-carousel-block__nav--next'))
  const panel = await openSettings(editor)
  const input = await setting(panel, 'Slides per view')
  const outside = document.createElement('input')
  outside.value = 'Application draft'
  document.body.append(outside)
  const changes = [], actions = []
  input.addEventListener('change', event => changes.push({ trusted: event.isTrusted, value: input.value }), { capture: true })
  const stopObserving = editor.on('transaction:committed', event => {
    actions.push(event.action)
    if (event.action === 'commit') {
      outside.focus({ preventScroll: true })
      outside.setSelectionRange(2, 5, 'backward')
    }
  })
  try {
    await enter(input, '2.25')
    await enter(await setting(panel, 'Slide metadata (JSON object)'), '{"chapter":"second","position":[2,4]}')
    equal(editor.save().blocks, before, 'The settings draft changed the document before Apply')
    equal([editor.canUndo, editor.canRedo], [false, false])
    await apply(panel)

    const after = structuredClone(before)
    after[0].data.options.slidesPerView = 2.25
    after[0].data.slides[1].meta = { chapter: 'second', position: [2, 4] }
    equal(editor.save().blocks, after, 'Editing visible slides changed another authored value')
    equal(changes, [{ trusted: true, value: '2.25' }])
    equal(actions, ['commit'])
    assert(document.activeElement === outside, 'The refreshed settings reclaimed application focus')
    equal([outside.value, outside.selectionStart, outside.selectionEnd, outside.selectionDirection], ['Application draft', 2, 5, 'backward'])
    equal(blockElement(editor, 'main').querySelector('.oe-carousel-block__caption')?.dataset.slideId, 'second')
    await replay(editor, before, after, 'second')
    equal(actions, ['commit', 'undo', 'redo'])

    const serialized = JSON.parse(JSON.stringify(editor.save()))
    equal(serialized.version, '2.0.0')
    const reloaded = mount({}, serialized.blocks)
    equal(reloaded.save().blocks, after)
    equal((await setting(await openSettings(reloaded), 'Slides per view')).value, '2.25')
  } finally {
    stopObserving()
    outside.remove()
  }
})

test('Carousel 2 settings: Carousel Settings reject conflicting layout and commit the corrected draft once', async () => {
  const editor = mount({ layout: 'expand', slidesPerView: 1, plugins: { controls: { counter: true, progress: false } } })
  const panel = await openSettings(editor)
  const visibleSlides = await setting(panel, 'Slides per view')
  const before = editor.save().blocks
  equal(before[0].data.options.layout, 'expand')
  equal(visibleSlides.value, '1')
  const actions = []
  editor.on('transaction:committed', event => actions.push(event.action))

  await enter(visibleSlides, '2.25')
  await apply(panel)
  const alert = panel.querySelector('[role="alert"]')
  assert(alert && !alert.hidden && alert.textContent.trim(), 'The incompatible expanding layout produced no validation feedback')
  equal(editor.save().blocks, before, 'An incompatible Carousel draft reached the document')
  equal([editor.canUndo, editor.canRedo], [false, false])
  equal(actions, [])

  await enter(await setting(panel, 'Slides per view'), '1')
  await enter(await setting(panel, 'Gap, px'), '18')
  await clickNative(await setting(panel, 'Play and pause button'))
  equal(editor.save().blocks, before)
  await apply(panel)
  const after = structuredClone(before)
  after[0].data.options.gap = 18
  after[0].data.options.plugins.controls.playPause = false
  equal(editor.save().blocks, after, 'Correcting the draft lost a Carousel setting or modified a slide')
  equal(actions, ['commit'])
  await replay(editor, before, after, 'first')
  equal(actions, ['commit', 'undo', 'redo'])
})

test('Carousel block menu keeps its commands and an empty Carousel has its own Settings', async () => {
  const definition = createCarouselPlugin()
  const editor = mount({}, [
    { id: 'main', type: 'carousel', dataVersion: definition.schema.currentVersion, data: definition.schema.createDefault() },
    para('neighbor', 'Unchanged paragraph'),
  ])
  const before = editor.save().blocks

  editor.blocks.focus('main')
  const root = editorRoot(editor)
  await clickNative(root.querySelector('.oe-toolbar__drag'))
  const menu = root.querySelector('.oe-settings-menu--open')
  assert(menu, 'The Carousel block menu did not open')
  const commands = [...menu.querySelectorAll('[role="menuitem"]')].map(item => item.textContent.trim())
  assert(commands.includes('Duplicate') && commands.includes('Delete'), 'The block menu lost its standard commands')
  assert(!menu.querySelector('.oe-settings-menu__panel'), 'The block menu contains the Carousel editing form')
  await dispatchKey('Escape', 'Escape', 27)

  settingsButton(editor).focus()
  await dispatchKey('Enter', 'Enter', 13)
  const basic = await openBasicSettings(editor)
  await dispatchKey('Tab', 'Tab', 9)
  assert(basic.contains(document.activeElement), 'Keyboard navigation did not enter the empty Carousel Settings')
  const panel = await openSettings(editor)
  await enter(await setting(panel, 'Gap, px'), '18')
  equal(editor.save().blocks, before, 'Draft settings changed an empty Carousel')
  await apply(panel)
  const after = structuredClone(before)
  after[0].data.options.gap = 18
  equal(editor.save().blocks, after)
  await dispatchKey('z', 'KeyZ', 90, 2)
  equal(editor.save().blocks, before, 'Undo did not restore the empty Carousel settings')
  await dispatchKey('z', 'KeyZ', 90, 10)
  equal(editor.save().blocks, after, 'Redo did not restore the empty Carousel setting')

  await openSettings(editor)
  editor.setReadOnly(true)
  assert(!settingsButton(editor) && !root.querySelector('.oe-carousel-block__settings-panel'), 'Read-only mode retained an editing control')
  equal(editor.save().blocks, after)
})

test('Carousel basic settings remain open across consecutive native edits', async () => {
  const editor = mount()
  const panel = await openBasicSettings(editor)
  const before = editor.save().blocks
  await enter(await setting(panel, 'Source URL'), '/carousel-replacement.png')
  equal(editor.save().blocks[0].data.slides[0].src, '/carousel-replacement.png')
  assert(panel.isConnected && settingsButton(editor).getAttribute('aria-expanded') === 'true',
    'Updating the slide URL closed the Carousel Settings panel')

  await enter(await setting(panel, 'Alternative text'), 'Replacement slide')
  equal(editor.save().blocks[0].data.slides[0].alt, 'Replacement slide')
  assert(panel.isConnected && settingsButton(editor).getAttribute('aria-expanded') === 'true',
    'Updating the alternative text closed the Carousel Settings panel')

  await clickNative(await setting(panel, 'Pagination'))
  equal(editor.save().blocks[0].data.options.pagination, false)
  assert(panel.isConnected && settingsButton(editor).getAttribute('aria-expanded') === 'true',
    'Switching Pagination closed the Carousel Settings panel')
  await clickNative(await setting(panel, 'Alternative text'))
  await dispatchKey('Escape', 'Escape', 27)
  equal(settingsButton(editor).getAttribute('aria-expanded'), 'false')
  assert(!panel.isConnected, 'Escape left the Carousel Settings form mounted')

  const outside = document.createElement('button')
  outside.textContent = 'Application action'
  document.body.append(outside)
  try {
    const reopened = await openBasicSettings(editor)
    await clickNative(blockElement(editor, 'main').querySelector('.oe-settings-drawer__backdrop'))
    assert(!reopened.isConnected, 'Clicking the backdrop left Carousel Settings open')
    equal(editor.undo(), true)
    equal(editor.undo(), true)
    equal(editor.undo(), true)
    equal(editor.save().blocks, before)
    equal(editor.canUndo, false)

    const finalPanel = await openBasicSettings(editor)
    const stop = editor.on('transaction:committed', () => outside.focus({ preventScroll: true }))
    try { await clickNative(await setting(finalPanel, 'Pagination')) }
    finally { stop() }
    equal(editor.save().blocks[0].data.options.pagination, false)
    assert(document.activeElement === outside && !finalPanel.isConnected,
      'An application focus handoff did not dismiss Carousel Settings')
  } finally { outside.remove() }
})

test('Carousel Settings stay available while authored autoplay is enabled', async () => {
  const editor = mount({ loop: true, autoplayDelay: 250 })
  const before = editor.save().blocks
  const panel = await openBasicSettings(editor)
  const counter = () => blockElement(editor, 'main').querySelector('.oe-carousel-block__counter').textContent
  await clickNative(await setting(panel, 'Autoplay'))
  equal(editor.save().blocks[0].data.options.autoplay, true)
  await pause(450)
  assert(panel.isConnected && settingsButton(editor).getAttribute('aria-expanded') === 'true',
    'Autoplay closed the Carousel Settings while the author was using the form')
  equal(counter(), '1 / 2', 'The edit stage should keep its slide during Settings')

  await clickNative(await setting(panel, 'Alternative text'))
  await dispatchKey('Escape', 'Escape', 27)
  const deadline = performance.now() + 2000
  while (counter() !== '2 / 2') {
    assert(performance.now() < deadline, 'Autoplay did not resume after closing Settings')
    await pause(16)
  }
  equal(editor.undo(), true)
  equal(editor.save().blocks, before)
  equal(editor.canUndo, false)
})
