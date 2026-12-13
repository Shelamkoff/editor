import './regressions/image-settings-focus.js'
import './regressions/image-settings-native-focus.js'
import './regressions/plugin-control-focus.js'
import './regressions/media-task-ownership.js'
import './regressions/retired-media-controls.js'
import './regressions/person-url-owner-native.js'
import './regressions/person-roundtrip-renderer-native.js'
import './regressions/gallery-derived-alt-native.js'
import './regressions/carousel-caption-native.js'
import './regressions/carousel-settings-native.js'
import './regressions/carousel-playback-preview.js'
import './regressions/native-derived-owner.js'
import { test, make, editorHolder, editorRoot, blockElement, pause, assert, equal, run } from './regressions/harness.js'
import { clickNative, dispatchKey, waitForStyles } from './native-input-helpers.js'
import { waitForCarouselSettings } from './carousel-settings-helpers.js'
import { waitForGallerySettings } from './gallery-settings-helpers.js'
import { waitForEmbeddedDocument } from './embedded-html-helpers.js'
import { createParagraphPlugin, createEmbedPlugin, createImagePlugin, createGalleryPlugin, createCarouselPlugin, createAttachesPlugin, createTogglePlugin, createSpoilerPlugin } from '../../plugins/index.js'
import { pixel } from './plugin-parity-fixtures.js'
import en from '../../locale/en.js'

function mount(definition, data = {}) {
  return make([{ id: 'a', type: definition.type, dataVersion: definition.schema.currentVersion, data: { ...definition.schema.createDefault(), ...data } }], { injectStyles: true, plugins: [createParagraphPlugin(), definition] })
}
async function history(editor, before, after) {
  await dispatchKey('z', 'KeyZ', 90, 2)
  equal(editor.save().blocks, before, 'Native Undo failed after the media action')
  equal(editor.canUndo, false)
  await dispatchKey('z', 'KeyZ', 90, 2 | 8)
  equal(editor.save().blocks, after, 'Native Redo failed after the media action')
}
async function enterText(input, text) {
  await clickNative(input)
  await dispatchKey('a', 'KeyA', 65, 2)
  await window.__testInput('Input.insertText', { text })
}
function button(editor, label) {
  return [...blockElement(editor, 'a').querySelectorAll('button')].find(element => element.getAttribute('aria-label') === label || element.textContent.trim() === label)
}
const filled = { service: 'youtube', videoId: 'dQw4w9WgXcQ', caption: 'Alpha', cover: pixel, title: 'Title', duration: '1:23' }
for (const mode of ['Enter', 'debounce']) {
  test(`Embed native URL ${mode} inserts its player and one keyboard history step`, async () => {
    const editor = mount(createEmbedPlugin({ resolvePreview: false }))
    await pause(120)
    const before = editor.save().blocks
    const block = blockElement(editor, 'a')
    const source = block.querySelector('.oe-embed > .oe-embed__url-input')
    assert(source && ![...block.querySelectorAll('.oe-embed__action-btn')].some(element => element.getClientRects().length), 'The empty Embed presents one source field')
    await enterText(source, 'https://youtu.be/dQw4w9WgXcQ')
    if (mode === 'Enter') await dispatchKey('Enter', 'Enter', 13)
    else await pause(650)
    const after = editor.save().blocks
    equal(after[0].data, { ...before[0].data, service: 'youtube', videoId: 'dQw4w9WgXcQ' })
    assert(blockElement(editor, 'a').querySelector('.oe-embed__play-btn'), 'URL did not mount a playable preview')
    await history(editor, before, after)
  })
}
test('Embed URL input ignores active IME preedit until compositionend', async () => {
  const editor = mount(createEmbedPlugin({ resolvePreview: false }), filled)
  await pause(120)
  const before = editor.save().blocks
  const input = blockElement(editor, 'a').querySelector('.oe-embed__url-input')
  await clickNative(input)
  input.dispatchEvent(new CompositionEvent('compositionstart', { bubbles: true, data: '' }))
  input.value = 'https://vimeo.com/123456'
  input.dispatchEvent(new InputEvent('input', {
    bubbles: true, inputType: 'insertCompositionText', data: '123456', isComposing: true,
  }))
  input.dispatchEvent(new KeyboardEvent('keydown', {
    bubbles: true, key: 'Enter', code: 'Enter', isComposing: true,
  }))
  await pause(650)
  equal(editor.save().blocks, before,
    'Embed changed provider while URL was still in IME composition')

  input.dispatchEvent(new CompositionEvent('compositionend', { bubbles: true, data: '123456' }))
  input.dispatchEvent(new InputEvent('input', {
    bubbles: true, inputType: 'insertText', data: '123456', isComposing: false,
  }))
  await pause(650)
  const after = editor.save().blocks
  equal(after[0].data.service, 'vimeo')
  equal(after[0].data.videoId, '123456')
  equal(after[0].data.caption, before[0].data.caption)
  await history(editor, before, after)
})

test('Embed changes providers atomically through the existing URL field', async () => {
  const editor = mount(createEmbedPlugin({ resolvePreview: false }), filled)
  await pause(120)
  const before = editor.save().blocks
  assert(!button(editor, 'Replace'), 'The visible URL input makes a second replacement action redundant')
  const input = blockElement(editor, 'a').querySelector('.oe-embed__url-input')
  assert(input?.getClientRects().length && !input.closest('[hidden]'), 'The saved video URL must stay editable')
  equal(input.value, 'https://youtu.be/' + filled.videoId)
  await enterText(input, 'https://vimeo.com/123456789')
  await dispatchKey('Enter', 'Enter', 13)
  const after = editor.save().blocks
  equal(after[0].data, { ...before[0].data, service: 'vimeo', videoId: '123456789' })
  await history(editor, before, after)
})
test('Embed keeps a saved video during URL edits and clears it with the named icon button', async () => {
  const editor = mount(createEmbedPlugin({ resolvePreview: false }), filled)
  const before = editor.save().blocks
  const input = blockElement(editor, 'a').querySelector('.oe-embed__url-input')
  await enterText(input, 'https://youtu.be/')
  await dispatchKey('Enter', 'Enter', 13)
  equal(editor.save().blocks, before, 'An unfinished replacement URL cleared the existing video')
  equal(editor.canUndo, false)

  const remove = button(editor, 'Delete')
  assert(remove?.querySelector('svg') && !remove.textContent.trim(), 'Delete must be a named icon button')
  await clickNative(remove)
  const after = editor.save().blocks
  equal(after[0].data.videoId, '')
  await history(editor, before, after)
})

for (const [key, text, selector] of [['title', 'Changed title', '.oe-embed__title'], ['duration', '2:34', '.oe-embed__duration']]) {
  test(`Embed Settings edits ${key} and its visible overlay with one history step`, async () => {
    const editor = mount(createEmbedPlugin({ resolvePreview: false }), filled)
    await pause(120)
    const before = editor.save().blocks
    await clickNative(button(editor, 'Settings'))
    const input = blockElement(editor, 'a').querySelector(`.oe-embed__dropdown-panel input[data-setting="${key}"]`)
    assert(input, 'Embed lost the ' + key + ' setting')
    await enterText(input, text)
    await dispatchKey('Tab', 'Tab', 9)
    const after = editor.save().blocks
    equal(after[0].data, { ...before[0].data, [key]: text })
    equal(blockElement(editor, 'a').querySelector(selector)?.textContent, text)
    if (key === 'duration') {
      // Tab leaves the last settings input for an auxiliary action button.
      // Explicitly close the form before asking the editor to replay history.
      const settings = button(editor, 'Settings')
      await clickNative(settings)
      equal(settings.getAttribute('aria-expanded'), 'false', 'Embed settings did not close')
      assert(document.activeElement?.matches('button') && blockElement(editor, 'a').contains(document.activeElement),
        'Leaving the last Embed setting did not focus an auxiliary button')
      await dispatchKey('z', 'KeyZ', 90, 2)
      equal(editor.save().blocks, after, 'An auxiliary Embed button intercepted document Undo')
      const root = editorRoot(editor)
      root.focus({ preventScroll: true })
      assert(document.activeElement === root, 'Editor chrome did not receive history focus')
    } else await dispatchKey('Escape', 'Escape', 27)
    await history(editor, before, after)
  })
}
test('Embed Cover drill-down supplies URL, Remove and Back without losing the video', async () => {
  const editor = mount(createEmbedPlugin({ resolvePreview: false }), filled)
  await pause(120)
  const before = editor.save().blocks
  await clickNative(button(editor, 'Cover'))
  const subview = blockElement(editor, 'a').querySelector('.oe-embed__actions-view--cover')
  assert(subview && !subview.hidden, 'Cover drill-down is missing')
  await clickNative(button(editor, 'Remove'))
  const after = editor.save().blocks
  equal(after[0].data, { ...before[0].data, cover: '' })
  await history(editor, before, after)
  await clickNative(button(editor, 'Cover'))
  await clickNative(button(editor, 'URL'))
  const surface = blockElement(editor, 'a').querySelector('.oe-source-editor:not([aria-hidden="true"])')
  assert(surface, 'Cover URL form is missing')
  await enterText(surface.querySelector('input'), '/replacement.png')
  await clickNative(surface.querySelector('button[type="submit"]'))
  equal(editor.save().blocks[0].data, { ...before[0].data, cover: '/replacement.png' })
})
for (const [name, factory, result, key] of [
  ['Image', createImagePlugin, { url: pixel, alt: 'Library image' }, 'file'],
  ['Gallery', createGalleryPlugin, [{ url: pixel, alt: 'Library image' }], 'images'],
  ['Carousel', createCarouselPlugin, [{ type: 'image', src: pixel, alt: 'Library slide' }], 'slides'],
  ['Attaches', createAttachesPlugin, [{ url: '/library.txt', name: 'Library file' }], 'files'],
  ['Embed', createEmbedPlugin, { url: pixel }, 'cover'],
]) {
  test(`${name} custom media source mounts its result and preserves native history`, async () => {
    let calls = 0
    const definition = factory({ resolvePreview: false, actions: [{ label: 'Media library', handler: async ({ signal }) => { calls++; assert(!signal.aborted); return result } }] })
    const editor = mount(definition, name === 'Embed' ? { ...filled, cover: '' } : {})
    await pause(120)
    const before = editor.save().blocks
    if (name === 'Embed') await clickNative(button(editor, 'Cover'))
    await clickNative(button(editor, 'Media library'))
    await pause(60)
    const after = editor.save().blocks
    equal(calls, 1)
    if (name === 'Image') equal(after[0].data.file.url, pixel)
    else if (name === 'Embed') equal(after[0].data.cover, pixel)
    else equal(after[0].data[key].length, 1)
    await history(editor, before, after)
  })
}
for (const [name, factory, label, url, key] of [
  ['Image', createImagePlugin, 'URL', '/new.png', 'file'],
  ['Gallery', createGalleryPlugin, 'URL', '/new.png', 'images'],
  ['Carousel', createCarouselPlugin, 'URL', '/new.png', 'slides'],
  ['Attaches', createAttachesPlugin, 'URL', '/new.txt', 'files'],
]) {
  test(`${name} URL dialog accepts native input and retains keyboard Undo/Redo`, async () => {
    const editor = mount(factory())
    await pause(120)
    const before = editor.save().blocks
    const urlButton = [...blockElement(editor, 'a').querySelectorAll('button')].find(element => element.textContent.trim().includes(label))
    await clickNative(urlButton)
    const surface = blockElement(editor, 'a').querySelector('.oe-source-editor:not([aria-hidden="true"])')
    assert(surface, 'URL dialog is missing')
    await enterText(surface.querySelector('input'), url)
    await clickNative(surface.querySelector('button[type="submit"]'))
    const after = editor.save().blocks
    const source = name === 'Image' ? after[0].data[key] : after[0].data[key][0]
    equal(source.url ?? source.src, url)
    await history(editor, before, after)
  })
}
for (const readOnly of [false, true]) {
  test(`Embed Play exposes the iframe and hides preview overlays in ${readOnly ? 'read-only' : 'editor'} mode`, async () => {
    const editor = mount(createEmbedPlugin({ resolvePreview: false }), filled)
    editor.setReadOnly(readOnly)
    await pause(120)
    const before = editor.save().blocks
    await clickNative(blockElement(editor, 'a').querySelector('.oe-embed__play-btn'))
    const iframe = blockElement(editor, 'a').querySelector('iframe')
    assert(iframe?.src.startsWith('https://www.youtube.com/embed/dQw4w9WgXcQ?'), 'Play did not create the provider iframe')
    const preview = blockElement(editor, 'a').querySelector('.oe-embed__preview')
    equal(getComputedStyle(preview).pointerEvents, 'none', 'Preview continues to intercept input above the playing video')
    equal(getComputedStyle(blockElement(editor, 'a').querySelector('.oe-embed__title')).display, 'none', 'Title covers the playing video')
    equal(editor.save().blocks, before)
    equal(editor.canUndo, false)
  })
}
const carouselData = { slides: [{ id: 'first', type: 'image', src: pixel, caption: 'Alpha', alt: '' }, { id: 'second', type: 'image', src: pixel, caption: 'Bravo', alt: '' }], options: { loop: false, autoplay: false, navigation: true, pagination: true, thumbnails: false } }
for (const readOnly of [false, true]) {
  test(`Carousel autoplay advances and loops without author history in ${readOnly ? 'read-only' : 'editor'} mode`, async () => {
    const editor = mount(createCarouselPlugin(), { ...carouselData, options: { ...carouselData.options, loop: true, autoplay: true, autoplayDelay: 250 } })
    editor.setReadOnly(readOnly)
    const before = editor.save().blocks
    const waitForCounter = async value => {
      const deadline = Date.now() + 5000
      while (blockElement(editor, 'a').querySelector('.oe-carousel-block__counter')?.textContent !== value) {
        assert(Date.now() < deadline, 'Autoplay did not reach slide ' + value)
        await pause(20)
      }
    }
    await waitForCounter('2 / 2')
    await waitForCounter('1 / 2')
    equal(editor.save().blocks, before)
    equal(editor.canUndo, false)
  })
}
test('Carousel disabled navigation and pagination remove their actual controls', async () => {
  const editor = mount(createCarouselPlugin(), { ...carouselData, options: { ...carouselData.options, navigation: false, pagination: false } })
  await pause(120)
  equal(blockElement(editor, 'a').querySelectorAll('.oe-carousel-block__nav, .oe-carousel-block__dots').length, 0)
})
test('Carousel keeps its current slide counter while navigating', async () => {
  const editor = mount(createCarouselPlugin(), carouselData)
  await pause(120)
  const before = editor.save().blocks
  equal(blockElement(editor, 'a').querySelector('.oe-carousel-block__counter')?.textContent, '1 / 2')
  await clickNative(blockElement(editor, 'a').querySelector('.oe-carousel-block__nav--next'))
  equal(blockElement(editor, 'a').querySelector('.oe-carousel-block__counter')?.textContent, '2 / 2')
  equal(editor.save().blocks, before)
  equal(editor.canUndo, false)
})
test('Carousel inline Settings changes thumbnails visibly and preserves native history', async () => {
  const editor = mount(createCarouselPlugin(), carouselData)
  await pause(120)
  const before = editor.save().blocks
  await clickNative(button(editor, 'Settings'))
  const panel = await waitForCarouselSettings(blockElement(editor, 'a'))
  const label = [...panel.querySelectorAll('label')].find(element => element.textContent.trim() === 'Thumbnails')
  await clickNative(label.querySelector('input'))
  const after = editor.save().blocks
  equal(after[0].data.options, { ...before[0].data.options, thumbnails: true })
  equal(blockElement(editor, 'a').querySelectorAll('.oe-carousel-block__thumbnail img').length, 2)
  await history(editor, before, after)
})
test('Carousel deleting its last slide retains the block and one keyboard Undo/Redo', async () => {
  const editor = mount(createCarouselPlugin(), { ...carouselData, slides: [carouselData.slides[0]] })
  await pause(120)
  const before = editor.save().blocks
  const block = blockElement(editor, 'a')
  assert(!block.querySelector('[aria-label="Remove all slides"]'), 'Carousel still exposes a bulk delete action')
  await clickNative(block.querySelector('[aria-label="Delete slide"]'))
  const after = editor.save().blocks
  equal(after, [{ ...before[0], data: { ...before[0].data, slides: [] } }])
  await history(editor, before, after)
})
for (const [kind, value, selector] of [['HTML', '<h3>Authored HTML slide</h3>', '.oe-carousel-block__html h3'], ['URL', '/sample.webm', 'video']]) {
  test(`Carousel ${kind} source mounts its authored media and one native history step`, async () => {
    const editor = mount(createCarouselPlugin())
    await pause(120)
    const before = editor.save().blocks
    const sourceButton = [...blockElement(editor, 'a').querySelectorAll('button')].find(element => element.textContent.trim().includes(kind))
    await clickNative(sourceButton)
    const surface = blockElement(editor, 'a').querySelector('.oe-source-editor:not([aria-hidden="true"])')
    await enterText(surface.querySelector('input,textarea'), value)
    await clickNative(surface.querySelector('button[type="submit"]'))
    const after = editor.save().blocks
    if (kind === 'HTML') {
      const frame = blockElement(editor, 'a').querySelector('.oe-carousel-block__html iframe')
      const child = await waitForEmbeddedDocument(frame, document => document.querySelector('h3'))
      equal(child.querySelector('h3').textContent, 'Authored HTML slide')
      assert(frame.getBoundingClientRect().height > 0, 'Authored HTML is absent from the visible stage')
      equal(after[0].data.slides[0].html, value)
    }
    else { equal(after[0].data.slides[0].type, 'video'); equal(after[0].data.slides[0].src, value) }
    if (kind !== 'HTML') assert(blockElement(editor, 'a').querySelector(selector), 'Authored media is absent from the visible stage')
    await history(editor, before, after)
  })
}

test('Carousel URL insertion from Add is editable and mounts a loaded image', async () => {
  const editor = mount(createCarouselPlugin(), carouselData)
  const before = editor.save().blocks
  const block = blockElement(editor, 'a')
  await clickNative(button(editor, 'Add'))
  await clickNative(button(editor, 'URL'))
  const surface = block.querySelector('.oe-source-editor[aria-hidden="false"]')
  const input = surface?.querySelector('input[type="url"]')
  assert(input && document.activeElement === input, 'The Add URL dialog did not focus a URL field')
  await dispatchKey('Enter', 'Enter', 13)
  assert(input.getAttribute('aria-invalid') === 'true' && document.activeElement === input,
    'Empty URL submission did not keep the form open with validation feedback')
  equal(editor.save().blocks, before)
  await enterText(input, pixel)
  await dispatchKey('Enter', 'Enter', 13)
  const after = editor.save().blocks
  equal(after[0].data.slides.slice(0, 2), before[0].data.slides)
  equal(after[0].data.slides[2].src, pixel)
  const image = block.querySelector('.oe-carousel-block__media img')
  await image.decode()
  assert(image.naturalWidth > 0, 'The new URL slide did not display the loaded image')
  await history(editor, before, after)
})

test('Carousel retires its open URL form when authoring becomes read-only', async () => {
  const editor = mount(createCarouselPlugin())
  const block = blockElement(editor, 'a')
  const before = editor.save().blocks
  const sourceLinks = [...block.querySelectorAll('.oe-carousel-block__select-text .oe-carousel-block__select-link')]
  equal(sourceLinks.map(link => link.textContent), ['Upload', 'insert by URL', 'insert HTML'])
  assert(!block.querySelector('.oe-carousel-block__select-actions'), 'Built-in sources moved out of the dropzone text')
  await clickNative(sourceLinks[2])
  const html = block.querySelector('.oe-source-editor[data-oe-source-editor="html"][aria-hidden="false"] textarea')
  assert(html && document.activeElement === html, 'The empty Carousel HTML link did not open its editing field')
  await dispatchKey('Escape', 'Escape', 27)
  await clickNative(sourceLinks[1])
  const surface = block.querySelector('.oe-source-editor[aria-hidden="false"]')
  const form = surface?.querySelector('form')
  assert(form, 'The empty Carousel did not open its URL form')
  await enterText(form.querySelector('input'), pixel)
  equal(block.getAttribute('data-oe-layer-open'), 'true')
  editor.setReadOnly(true)
  assert(!surface.isConnected && !block.hasAttribute('data-oe-layer-open'), 'Read-only kept a live URL form or raised layer')
  form.requestSubmit()
  editor.setReadOnly(false)
  equal(editor.save().blocks, before)
  equal(editor.canUndo, false)
  await clickNative(button(editor, 'insert by URL'))
  assert(block.querySelector('.oe-source-editor[aria-hidden="false"] input') === document.activeElement,
    'The retired URL editor prevented opening a current form')
})

for (const layout of ['auto','1','2','3a','3b','3c','4a','4b','4c','5a','5b','5c','6a','6b','6c','triptych','masonry','poly-5','poly-3arch','poly-5flat','poly-3steps']) {
  test(`Gallery native layout ${layout} applies its actual geometry without changing assets`, async () => {
    const editor = mount(createGalleryPlugin(), { images: [{ id: 'first', url: pixel, caption: 'Alpha' }, { id: 'second', url: pixel, caption: 'Bravo' }], layout: 'auto' })
    await pause(120)
    const before = editor.save().blocks
    editor.blocks.focus('a', { fieldKey: 'image:first:caption', offset: 2 })
    await clickNative(blockElement(editor, 'a').querySelector('.oe-gallery__settings-trigger'))
    const gallerySettings = await waitForGallerySettings(blockElement(editor, 'a'))
    await clickNative(gallerySettings.querySelector(`button[data-layout="${layout}"]`))
    const after = editor.save().blocks
    equal(after[0].data, { ...before[0].data, layout })
    const grid = blockElement(editor, 'a').querySelector('.oe-gallery__grid')
    assert(grid.classList.contains('eg--' + (layout === 'auto' ? '2' : layout)), 'Layout is only stored in JSON')
    const rect = grid.getBoundingClientRect()
    assert(rect.width > 0 && rect.height > 0, 'Gallery layout has no visible area')
    assert(rect.width <= blockElement(editor, 'a').getBoundingClientRect().width + 1, 'Layout overflowed its block')
    if (layout === 'auto') { equal(after, before); equal(editor.canUndo, false) }
    else {
      assert(editor.blocks.focus('a', { fieldKey: 'image:first:caption', offset: 2 }))
      await history(editor, before, after)
    }
  })
}
for (const [factory, data, selector, content] of [
  [createTogglePlugin, { title: 'Alpha', content: 'Bravo', open: false }, '.oe-toggle__chevron', '.oe-toggle__body'],
  [createSpoilerPlugin, { label: 'Alpha', content: 'Bravo' }, '.oe-spoiler__toggle', '.oe-spoiler__content'],
]) {
  test(`${factory().type} can reveal and hide content in read-only mode without author history`, async () => {
    const editor = mount(factory(), data)
    editor.setReadOnly(true)
    await pause(120)
    const before = editor.save().blocks
    const target = blockElement(editor, 'a').querySelector(content)
    const beforeVisible = !!target.getClientRects().length && getComputedStyle(target).visibility !== 'hidden'
    await clickNative(blockElement(editor, 'a').querySelector(selector))
    const shown = blockElement(editor, 'a').querySelector(content)
    const afterVisible = !!shown.getClientRects().length && getComputedStyle(shown).visibility !== 'hidden'
    assert(afterVisible !== beforeVisible, 'Read-only reveal control does not change presentation')
    await clickNative(blockElement(editor, 'a').querySelector(selector))
    equal(editor.save().blocks, before)
    equal(editor.canUndo, false)
  })
}
test('Gallery overflow controls stay separate from its editable caption and reorder with one history step', async () => {
  const editor = mount(createGalleryPlugin(), { images: [
    { id: 'first', url: pixel, caption: 'Alpha' },
    { id: 'second', url: pixel, caption: 'Bravo' },
    { id: 'third', url: pixel, caption: 'Delta' },
  ], layout: '1' })
  await waitForStyles(document)
  await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))
  const before = editor.save().blocks
  const slot = blockElement(editor, 'a').querySelector('.oe-gallery__overflow-item')
  const frame = slot.getBoundingClientRect()
  const caption = slot.querySelector('.oe-gallery__slot-caption').getBoundingClientRect()
  const controls = [...slot.querySelectorAll('button')].filter(element => !element.disabled)
  const boxes = controls.map(element => element.getBoundingClientRect())
  for (const box of boxes) {
    assert(box.left >= frame.left && box.right <= frame.right, 'Gallery control escapes its thumbnail')
    assert(box.bottom <= caption.top, 'Gallery control intercepts its editable caption')
  }
  for (let i = 0; i < boxes.length; i++) for (let j = i + 1; j < boxes.length; j++) {
    assert(boxes[i].right <= boxes[j].left || boxes[j].right <= boxes[i].left, 'Gallery controls overlap one another')
  }
  await clickNative(slot.querySelector('.oe-gallery__slot-move--forward'))
  const after = editor.save().blocks
  equal(after[0].data.images, [before[0].data.images[0], before[0].data.images[2], before[0].data.images[1]])
  await history(editor, before, after)
})

for (const [name, factory, data, key] of [
  ['Gallery', createGalleryPlugin, { images: [{ id: 'first', url: pixel, caption: 'Alpha' }], layout: '1' }, 'images'],
  ['Carousel', createCarouselPlugin, { slides: [{ id: 'first', type: 'image', src: pixel, caption: 'Alpha' }] }, 'slides'],
]) {
  test(`${name} filled Add drills into sources, returns with Back and commits a selected source once`, async () => {
    const result = name === 'Gallery' ? [{ url: pixel, alt: 'Library asset' }] : [{ type: 'image', src: pixel, alt: 'Library asset' }]
    const editor = mount(factory({ actions: [{ label: 'Library', handler: async () => result }] }), data)
    const before = editor.save().blocks
    const actions = () => blockElement(editor, 'a').querySelector(name === 'Gallery' ? '.oe-gallery__actions' : '.oe-carousel-block__actions')
    const visible = () => [...actions().querySelectorAll('button')]
      .filter(element => element.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true }))
    const add = () => visible().find(element => /^(Add|Add images)$/.test(element.textContent.trim()))
    await clickNative(add())
    equal(visible().map(element => element.textContent.trim()), [...(name === 'Gallery' ? ['Settings'] : []), 'Back', 'Upload', 'Library', 'URL', ...(name === 'Carousel' ? ['HTML'] : [])])
    await clickNative(button(editor, 'Back'))
    assert(add(), 'Back did not restore the main Add control')
    assert(!visible().some(element => element.textContent.trim() === 'Library'), 'Back left the source view visible')
    equal(editor.save().blocks, before)
    equal(editor.canUndo, false)
    await clickNative(add())
    await clickNative(button(editor, 'Library'))
    const after = editor.save().blocks
    equal(after[0].data[key].length, 2)
    equal(after[0].data[key][1][name === 'Gallery' ? 'caption' : 'alt'], 'Library asset')
    assert(add(), 'Source insertion did not return to the main view')
    await history(editor, before, after)
  })
}

test('Image filled Replace switches to source actions and Back restores the main menu without history', async () => {
  const editor = mount(createImagePlugin({ actions: [{ label: 'Library', handler: async () => ({ url: pixel }) }] }), { file: { url: pixel }, caption: 'Alpha' })
  const before = editor.save().blocks
  await clickNative(button(editor, 'Replace'))
  const visible = () => [...blockElement(editor, 'a').querySelectorAll('.oe-image__actions button')]
    .filter(element => element.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true }))
  equal(visible().map(element => element.textContent.trim()), ['Back','Upload','Library','URL'])
  await clickNative(button(editor, 'Back'))
  equal(visible().map(element => element.textContent.trim() || element.getAttribute('aria-label')), ['Settings','Replace','Delete'])
  equal(editor.save().blocks, before)
  equal(editor.canUndo, false)
})

test('Image style settings stay on their separate button rather than the block tune menu', async () => {
  for (const data of [{}, { file: { url: pixel }, caption: 'Alpha' }]) {
    const editor = mount(createImagePlugin(), data)
    editor.blocks.focus('a')
    await pause(30)
    await clickNative(editorRoot(editor).querySelector('.oe-toolbar__drag'))
    const tune = editorRoot(editor).querySelector('.oe-settings-menu')
    assert(tune.checkVisibility(), 'Image tune menu did not open')
    assert(!tune.querySelector('.oe-image__style-form'), 'Image styles duplicate the separate Settings button inside the tune menu')
    const rect = tune.getBoundingClientRect()
    assert(rect.width <= 280, 'Image tune menu is widened by the style form')
    await dispatchKey('Escape', 'Escape', 27)
    if (data.file) {
      await clickNative(button(editor, 'Settings'))
      const panel = blockElement(editor, 'a').querySelector('.oe-image__dropdown-panel')
      assert(panel.checkVisibility() && panel.querySelector('.oe-image__style-form'), 'Separate Image Settings button lost its form')
    }
    equal(editor.canUndo, false, 'Opening settings changed the document')
  }
})

test('Image Settings pairs dimensions with spacing and keeps native color swatches compact', async () => {
  const editor = mount(createImagePlugin(), { file: { url: pixel }, caption: 'Alpha' })
  await clickNative(button(editor, 'Settings'))
  const panel = blockElement(editor, 'a').querySelector('.oe-image__dropdown-panel')
  const input = label => [...panel.querySelectorAll('label')]
    .find(element => element.querySelector('span')?.textContent === label).querySelector('input')
  const width = input('Width').getBoundingClientRect()
  const height = input('Height').getBoundingClientRect()
  const minWidth = input('Min width').getBoundingClientRect()
  assert(Math.abs(width.top - height.top) <= 1 && width.right + 5 <= height.left, 'Width and Height lost their paired v1 row')
  assert(minWidth.top - width.bottom >= 5, 'Dimension rows touch without spacing')
  for (const color of panel.querySelectorAll('input[type="color"]')) {
    const box = color.getBoundingClientRect()
    equal([Math.round(box.width), Math.round(box.height)], [22, 22], 'Native color swatch uses a full text input width')
  }
  equal(editor.canUndo, false)
})

test('Image Expanded disables explicit width controls while preserving their values and history', async () => {
  const editor = mount(createImagePlugin(), { file: { url: pixel }, caption: 'Alpha', styles: { width: '160px', minWidth: '80px', maxWidth: '300px' } })
  const before = editor.save().blocks
  await clickNative(button(editor, 'Settings'))
  const panel = () => blockElement(editor, 'a').querySelector('.oe-image__dropdown-panel')
  await clickNative(panel().querySelector('input[type="checkbox"]'))
  const controls = [...panel().querySelectorAll('label')]
  for (const name of ['Width', 'Min width', 'Max width']) {
    assert(controls.find(label => label.querySelector('span')?.textContent === name).querySelector('input').disabled, 'Expanded left a conflicting ' + name + ' editable')
  }
  assert(!controls.find(label => label.querySelector('span')?.textContent === 'Height').querySelector('input').disabled, 'Expanded disabled the independent height')
  const after = editor.save().blocks
  equal(after[0].data, { ...before[0].data, expanded: true })
  await history(editor, before, after)
})

test('Image inline Settings edits actual dimensions and preserves one native Undo/Redo', async () => {
  const editor = mount(createImagePlugin(), { file: { url: pixel }, caption: 'Alpha' })
  const before = editor.save().blocks
  await clickNative(button(editor, 'Settings'))
  const panel = blockElement(editor, 'a').querySelector('.oe-image__dropdown-panel')
  assert(panel.checkVisibility(), 'Inline Image settings did not open')
  const width = [...panel.querySelectorAll('label')].find(label => label.querySelector('span')?.textContent === 'Width').querySelector('input')
  await enterText(width, '160px')
  await dispatchKey('Tab', 'Tab', 9)
  const after = editor.save().blocks
  equal(after[0].data, { ...before[0].data, styles: { ...before[0].data.styles, width: '160px' } })
  equal(blockElement(editor, 'a').querySelector('img').style.width, '160px')
  assert(editorRoot(editor).contains(document.activeElement), 'Settings commit lost keyboard ownership')
  await history(editor, before, after)
  equal(blockElement(editor, 'a').querySelector('img').style.width, '160px')
})

for (const [name, factory, data, selector] of [
  ['Image', createImagePlugin, { file: { url: pixel }, styles: { height: '260px' } }, '.oe-image__dropdown-panel'],
  ['Gallery', createGalleryPlugin, { images: [{ id: 'first', url: pixel, caption: 'Alpha' }], layout: '1' }, '.oe-gallery__settings-drawer .oe-settings-drawer__dialog'],
  ['Carousel', createCarouselPlugin, carouselData, '.oe-settings-drawer__dialog'],
  ['Embed', () => createEmbedPlugin({ resolvePreview: false }), filled, '.oe-embed__dropdown-panel'],
]) {
  test(`${name} Settings fits a short narrow viewport and keeps every input inside its panel`, async () => {
    await window.__testInput('Viewport.set', { width: 320, height: 500 })
    try {
      const definition = factory()
      const editor = make([{ id: 'a', type: definition.type, dataVersion: definition.schema.currentVersion,
        data: { ...definition.schema.createDefault(), ...data } }], { injectStyles: true, locale: en, plugins: [createParagraphPlugin(), definition] })
      const before = editor.save().blocks
      await clickNative(button(editor, 'Settings'))
      const panel = blockElement(editor, 'a').querySelector(selector)
      if (name === 'Carousel') await waitForCarouselSettings(panel)
      if (name === 'Gallery') await waitForGallerySettings(panel)
      const rect = panel.getBoundingClientRect()
      const fits = name === 'Carousel' || name === 'Gallery'
        ? rect.top === 0 && rect.bottom === document.documentElement.clientHeight && rect.left === 0 && rect.right === document.documentElement.clientWidth
        : rect.top >= 8 && rect.bottom <= 492 && rect.left >= 8 && rect.right <= 312
      assert(fits, `Settings escapes the viewport: ${JSON.stringify({ panel: rect.toJSON(), anchor: panel.parentElement.getBoundingClientRect().toJSON(), css: panel.style.cssText })}`)
      assert(panel.scrollWidth <= Math.ceil(rect.width), 'Settings requires horizontal scrolling')
      for (const input of panel.querySelectorAll('input,textarea,select')) {
        const box = input.getBoundingClientRect()
        assert(box.left >= rect.left && box.right <= rect.right, 'Settings input escapes its panel')
        if (input.type === 'checkbox') equal(getComputedStyle(input).appearance, 'none', 'Settings switch lost its v1 skin')
      }
      equal(editor.save().blocks, before)
      equal(editor.canUndo, false)
    } finally { await window.__testInput('Viewport.reset') }
  })
}

test('Image Settings stays inside a short viewport and its styled switches keep native history', async () => {
  await window.__testInput('Viewport.set', { width: 680, height: 500 })
  try {
    const editor = mount(createImagePlugin(), { file: { url: pixel }, caption: 'Alpha', styles: { width: '480px', height: '260px' } })
    const before = editor.save().blocks
    await clickNative(button(editor, 'Settings'))
    const panel = blockElement(editor, 'a').querySelector('.oe-image__dropdown-panel')
    const rect = panel.getBoundingClientRect()
    assert(rect.top >= 8 && rect.bottom <= 492, `Settings escapes the viewport: ${JSON.stringify(rect.toJSON())}`)
    const checkbox = panel.querySelector('input[type="checkbox"]')
    const skin = getComputedStyle(checkbox)
    equal([skin.width, skin.height, skin.borderRadius], ['42px', '25px', '999px'], 'Image Settings must use the shared switch geometry')
    equal(skin.appearance, 'none')
    await clickNative(checkbox)
    const after = editor.save().blocks
    equal(after[0].data, { ...before[0].data, expanded: true })
    await history(editor, before, after)
  } finally { await window.__testInput('Viewport.reset') }
})

for (const [name, factory, data, field] of [
  ['Gallery', createGalleryPlugin, { images: [{ id: 'first', url: pixel, caption: 'Alpha' }], layout: '1' }, '.oe-gallery__slot-caption'],
  ['Carousel', createCarouselPlugin, carouselData, '.oe-carousel-block__caption'],
  ['Attaches', createAttachesPlugin, { files: [{ id: 'first', url: '/a.txt', name: 'Alpha', extension: 'txt', size: 5 }], variant: 'a' }, '.oe-attaches__name'],
]) {
test(`${name} Settings closes with native Escape immediately after mouse opening`, async () => {
  const editor = mount(factory(), data)
  const before = editor.save().blocks
  await clickNative(blockElement(editor, 'a').querySelector(field))
  await clickNative(button(editor, 'Settings'))
  await dispatchKey('Escape', 'Escape', 27)
  equal(button(editor, 'Settings').getAttribute('aria-expanded'), 'false', 'Mouse-opened settings ignore keyboard Escape')
  equal(editor.save().blocks, before)
  equal(editor.canUndo, false)
})
}

for (const [name, factory, data, selector] of [
  ['Image', createImagePlugin, { file: { url: pixel }, styles: { height: '260px' } }, '.oe-image__dropdown-panel'],
  ['Carousel', createCarouselPlugin, { ...carouselData, options: { ...carouselData.options, aspectRatio: '16/9' } }, '.oe-settings-drawer__dialog'],
  ['Embed', () => createEmbedPlugin({ resolvePreview: false }), filled, '.oe-embed__dropdown-panel'],
  ['Attaches', createAttachesPlugin, { files: [{ id: 'first', url: '/a.txt', name: 'Alpha', extension: 'txt', size: 5 }], variant: 'a' }, '.oe-attaches__dropdown-panel'],
]) {
test(`${name} open Settings follows viewport resizing without changing author content`, async () => {
  await window.__testInput('Viewport.set', { width: 900, height: 900 })
  try {
    const editor = mount(factory(), data)
    const before = editor.save().blocks
    await clickNative(button(editor, 'Settings'))
    if (name === 'Carousel') await waitForCarouselSettings(blockElement(editor, 'a'))
    if (name === 'Gallery') await waitForGallerySettings(blockElement(editor, 'a'))
    await window.__testInput('Viewport.set', { width: 320, height: 500 })
    await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))
    const rect = blockElement(editor, 'a').querySelector(selector).getBoundingClientRect()
    const fits = name === 'Carousel'
      ? rect.top === 0 && rect.bottom === document.documentElement.clientHeight && rect.left === 0 && rect.right === document.documentElement.clientWidth
      : rect.top >= 8 && rect.bottom <= 492 && rect.left >= 8 && rect.right <= 312
    assert(fits,
      `Open Settings escapes the resized viewport: ${JSON.stringify(rect.toJSON())}`)
    assert(rect.height >= 48, 'Open Settings collapsed instead of remaining usable')
    equal(editor.save().blocks, before)
    equal(editor.canUndo, false)
  } finally { await window.__testInput('Viewport.reset') }
})
}

test('Gallery open Settings follows viewport resizing without changing author content', async () => {
  await window.__testInput('Viewport.set', { width: 900, height: 900 })
  try {
    const editor = mount(createGalleryPlugin(), { images: [{ id: 'first', url: pixel, caption: 'Alpha' }], layout: '1' })
    const before = editor.save().blocks
    await clickNative(button(editor, 'Settings'))
    await waitForGallerySettings(blockElement(editor, 'a'))
    await window.__testInput('Viewport.set', { width: 320, height: 300 })
    await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))
    const panel = blockElement(editor, 'a').querySelector('.oe-gallery__settings-drawer .oe-settings-drawer__dialog')
    const rect = panel.getBoundingClientRect()
    assert(rect.top === 0 && rect.bottom === 300 && rect.left === 0 && rect.right === 320,
      `Open Settings escapes the resized viewport: ${JSON.stringify(rect.toJSON())}`)
    assert(rect.height >= 48, 'Open Settings collapsed instead of remaining usable')
    equal(editor.save().blocks, before)
    equal(editor.canUndo, false)
  } finally { await window.__testInput('Viewport.reset') }
})

for (const [name, factory, load, waitForSettings] of [
  ['Gallery', createGalleryPlugin, () => import('../../plugins/gallery/settings.js'), waitForGallerySettings],
  ['Carousel', createCarouselPlugin, () => import('../../plugins/carousel/settings.js'), waitForCarouselSettings],
]) {
  test(`${name} Settings finishes loading in a temporarily hidden editor host`, async () => {
    const editor = mount(factory())
    const holder = editorHolder(editor)
    const trigger = button(editor, 'Settings')
    const before = editor.save().blocks
    const hideOnOpen = new MutationObserver(() => {
      if (trigger.getAttribute('aria-expanded') !== 'true') return
      holder.hidden = true
      hideOnOpen.disconnect()
    })
    hideOnOpen.observe(trigger, { attributes: true, attributeFilter: ['aria-expanded'] })
    try {
      await clickNative(trigger)
      assert(holder.hidden, 'The host must be hidden while the lazy form resolves')
      await load()
      await pause()
    } finally {
      hideOnOpen.disconnect()
      holder.hidden = false
    }
    equal(trigger.getAttribute('aria-expanded'), 'true')
    const form = await waitForSettings(blockElement(editor, 'a'))
    assert(form.checkVisibility(), 'The current form must be usable when the host reappears')
    equal(editor.save().blocks, before)
    equal(editor.canUndo, false)
  })
}

test('Gallery Settings remains clickable above a previously focused neighboring block', async () => {
  await window.__testInput('Viewport.set', { width: 900, height: 900 })
  try {
    const definition = createGalleryPlugin()
    const editor = make([
      { id: 'before', type: 'paragraph', dataVersion: 2, data: { text: Array(14).fill('Neighboring author content').join('<br>') } },
      { id: 'a', type: 'gallery', dataVersion: definition.schema.currentVersion,
        data: { ...definition.schema.createDefault(), images: [{ id: 'first', url: pixel, caption: 'Alpha' }], layout: '1' } },
    ], { injectStyles: true, plugins: [createParagraphPlugin(), definition] })
    await waitForStyles(document)
    const before = editor.save().blocks
    await clickNative(blockElement(editor, 'before').querySelector('.oe-paragraph'))
    await clickNative(button(editor, 'Settings'))
    const panel = await waitForGallerySettings(blockElement(editor, 'a'))
    const choice = panel.querySelector('.oe-gallery__layout-btn')
    const box = choice.getBoundingClientRect()
    const x = box.left + box.width / 2
    const y = box.top + box.height / 2
    const neighbor = blockElement(editor, 'before').getBoundingClientRect()
    assert(y > neighbor.top && y < neighbor.bottom, 'Fixture must overlap the neighboring block')
    const hit = document.elementFromPoint(x, y)
    assert(choice.contains(hit), 'Neighboring block covers the open Gallery Settings control')
    await clickNative(choice)
    equal(editor.save().blocks[1].data.layout, 'auto', 'Visible Settings choice is not clickable')
    assert(editor.blocks.focus('a', { fieldKey: 'image:first:caption', offset: 2 }))
    await history(editor, before, editor.save().blocks)
  } finally { await window.__testInput('Viewport.reset') }
})

test('Gallery Settings stays clickable below a fixed host header', async () => {
  await window.__testInput('Viewport.set', { width: 320, height: 420 })
  const header = document.createElement('header')
  header.style.cssText = 'position:fixed;inset:0 0 auto;height:64px;z-index:10000'
  document.body.append(header)
  try {
    const editor = mount(createGalleryPlugin(), {
      images: [{ id: 'first', url: pixel, caption: 'Alpha' }], layout: '1', styles: { height: '100px' },
    })
    const before = editor.save().blocks
    const owner = editorHolder(editor)
    owner.style.setProperty('--oe-plugin-panel-top-inset', '64px')
    await waitForStyles(document)
    const trigger = button(editor, 'Settings')
    window.scrollTo(0, 0)
    owner.style.marginTop = `${280 - trigger.getBoundingClientRect().top}px`
    await clickNative(trigger)
    const form = await waitForGallerySettings(blockElement(editor, 'a'))
    const choice = form.querySelector('[data-layout="auto"]')
    assert(choice instanceof HTMLButtonElement)
    const box = choice.getBoundingClientRect()
    const hit = document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2)
    assert(choice.contains(hit), 'The fixed header covers the Gallery layout control')
    equal(form.closest('[role="dialog"]').getBoundingClientRect().top, 0)
    await clickNative(choice)
    const after = editor.save().blocks
    equal(after[0].data, { ...before[0].data, layout: 'auto' })
    assert(editor.blocks.focus('a', { fieldKey: 'image:first:caption', offset: 2 }))
    await history(editor, before, after)
  } finally { header.remove(); await window.__testInput('Viewport.reset') }
})


test('Carousel local video Paste retains its blob through Undo/Redo and revokes it on editor destruction', async () => {
  const editor = mount(createCarouselPlugin(), {
    slides: [{ id: 'first', type: 'image', src: pixel, caption: 'Alpha', alt: '' }],
  })
  const originalCreate = URL.createObjectURL
  const originalRevoke = URL.revokeObjectURL
  const created = [], revoked = []
  try {
    URL.createObjectURL = file => {
      const url = originalCreate.call(URL, file)
      created.push(url)
      return url
    }
    URL.revokeObjectURL = url => {
      revoked.push(url)
      return originalRevoke.call(URL, url)
    }
    const before = editor.save().blocks
    const field = blockElement(editor, 'a').querySelector('.oe-carousel-block__caption')
    assert(field instanceof HTMLElement && field.contentEditable === 'true',
      'Carousel video Paste needs a live editable authoring host')
    editor.blocks.focus('a', { fieldKey: 'slide:first:caption', offset: 'start' })
    const clipboardData = new DataTransfer()
    clipboardData.items.add(new File(['video'], 'local.mp4', { type: 'video/mp4' }))
    const event = new ClipboardEvent('paste', {
      clipboardData, bubbles: true, cancelable: true,
    })
    field.dispatchEvent(event)
    assert(event.defaultPrevented, 'Carousel did not consume the local video Paste')
    await pause(70)
    const after = editor.save().blocks
    equal(after.map(block => block.type), ['carousel', 'carousel'])
    assert(created.length === 1, 'Carousel did not allocate one managed blob URL')
    equal(after[1].data.slides[0].type, 'video')
    equal(after[1].data.slides[0].src, created[0])
    equal(revoked, [], 'committed Paste revoked media before it could be played')
    equal(editor.undo(), true)
    equal(editor.save().blocks, before)
    equal(revoked, [], 'Undo invalidated the media still needed by Redo')
    equal(editor.redo(), true)
    equal(editor.save().blocks, after)
    equal(revoked, [])
    editor.destroy()
    equal(revoked, created, 'destroy failed to release committed clipboard media')
  } finally {
    editor.destroy()
    URL.createObjectURL = originalCreate
    URL.revokeObjectURL = originalRevoke
  }
})


await run()
