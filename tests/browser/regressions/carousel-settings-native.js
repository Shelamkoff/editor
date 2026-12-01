import { createCarouselPlugin } from '../../../plugins/carousel/index.js'
import { createParagraphPlugin } from '../../../plugins/paragraph/index.js'
import en from '../../../locale/en.js'
import { waitForCarouselSettings } from '../carousel-settings-helpers.js'
import { clickNative, dispatchKey } from '../native-input-helpers.js'
import { pixel } from '../plugin-parity-fixtures.js'
import { assert, blockElement, editorRoot, equal, make, para, test } from './harness.js'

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

async function openSettings(editor, location) {
  let panel
  if (location === 'inline') {
    const block = blockElement(editor, 'main')
    const trigger = [...block.querySelectorAll('button')].find(button => button.textContent.trim() === 'Settings')
    await clickNative(trigger)
    panel = block.querySelector('.oe-carousel-block__dropdown-panel')
    assert(panel && !panel.inert, 'The Carousel inline Settings panel did not open')
  } else {
    editor.blocks.focus('main')
    await clickNative(editorRoot(editor).querySelector('.oe-toolbar__drag'))
    panel = editorRoot(editor).querySelector('.oe-settings-menu__panel')
    assert(panel, 'The Carousel block settings panel did not open')
  }
  const settings = await waitForCarouselSettings(panel)
  const summary = settings.querySelector('.oe-carousel-block__advanced > summary')
  assert(summary, `Carousel advanced settings are missing from the ${location} menu`)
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

test('Carousel 2 settings: fractional slides from the inline menu survive native history and reload', async () => {
  const editor = mount()
  const before = editor.save().blocks
  await clickNative(blockElement(editor, 'main').querySelector('.oe-carousel-block__nav--next'))
  const panel = await openSettings(editor, 'inline')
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
    equal((await setting(await openSettings(reloaded, 'block'), 'Slides per view')).value, '2.25')
  } finally {
    stopObserving()
    outside.remove()
  }
})

test('Carousel 2 settings: block settings reject conflicting layout and commit the corrected draft once', async () => {
  const editor = mount({ layout: 'expand', slidesPerView: 1, plugins: { controls: { counter: true, progress: false } } })
  const panel = await openSettings(editor, 'block')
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
