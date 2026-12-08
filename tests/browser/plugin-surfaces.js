import { describeBrowserError } from './describe-error.mjs'
import { waitForCarouselSettings } from './carousel-settings-helpers.js'
import { waitForGallerySettings } from './gallery-settings-helpers.js'
import { createEditor } from '../../core/index.js'
import {
  createAttachesPlugin,
  createCarouselPlugin,
  createGalleryPlugin,
  createImagePlugin,
} from '../../plugins/index.js'

const pixel = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADElEQVR42mNk+M/wHwAF/gL+Av7lWQAAAABJRU5ErkJggg=='
const sandbox = document.querySelector('#sandbox')

function assert(value, message) {
  if (!value) throw new Error(message)
}

const tick = () => new Promise(resolve => setTimeout(resolve, 0))

function mount(definition, data, id = definition.type) {
  const holder = document.createElement('section')
  sandbox.appendChild(holder)
  const editor = createEditor({
    holder,
    plugins: [definition],
    defaultBlock: definition.type,
    injectStyles: true,
    changeDebounceMs: 0,
    data: {
      version: '2.0.0',
      blocks: [{ id, type: definition.type, dataVersion: definition.schema.currentVersion, data: structuredClone(data) }],
    },
  })
  const block = holder.querySelector(`.oe-block[data-block-id="${id}"]`)
  assert(block instanceof HTMLElement, `${definition.type}: block projection is missing`)
  return { definition, editor, holder, block, id }
}

function unmount(entry) {
  entry.editor.destroy()
  entry.holder.remove()
}

function buttonByText(entry, text) {
  const candidate = [...entry.block.querySelectorAll('button')]
    .find(button => !button.closest('.oe-source-editor')
      && button.textContent?.trim().toLowerCase().includes(text.toLowerCase()))
  return candidate instanceof HTMLButtonElement ? candidate : null
}

function sourceSurface(entry, kind) {
  return entry.block.querySelector(`.oe-source-editor[data-oe-source-editor="${kind}"]`)
}

function assertPreloadedSourceEditor(entry, kind) {
  const root = sourceSurface(entry, kind)
  assert(root instanceof HTMLElement, `${entry.definition.type}: ${kind} source editor was not preloaded`)
  assert(root.classList.contains('oe-source-editor--preloaded'), `${entry.definition.type}: ${kind} source editor is not preloaded`)
  assert(root.getAttribute('aria-hidden') === 'true' && root.inert, `${entry.definition.type}: preloaded ${kind} source editor is interactive`)
  return root
}

function assertOpenedSourceEditor(entry, kind, expected) {
  const root = sourceSurface(entry, kind)
  assert(root === expected, `${entry.definition.type}: ${kind} source surface was rebuilt on first open`)
  assert(!root.classList.contains('oe-source-editor--preloaded'), `${entry.definition.type}: ${kind} source editor stayed preloaded`)
  assert(root.getAttribute('aria-hidden') === 'false' && !root.inert, `${entry.definition.type}: opened ${kind} source editor stayed inert`)
  assert(entry.block.dataset.oeLayerOpen === 'true', `${entry.definition.type}: source editor did not raise its block`)
  const field = root.querySelector('.oe-source-editor__field')
  assert(field instanceof HTMLInputElement || field instanceof HTMLTextAreaElement, `${entry.definition.type}: source field is missing`)
  return { root, field }
}

async function submitSource(entry, kind, openButtonText, value) {
  const preloaded = assertPreloadedSourceEditor(entry, kind)
  const trigger = buttonByText(entry, openButtonText)
  assert(trigger, `${entry.definition.type}: ${openButtonText} source action is missing`)
  trigger.click()
  const { root, field } = assertOpenedSourceEditor(entry, kind, preloaded)
  const form = root.querySelector('form')
  assert(form instanceof HTMLFormElement, `${entry.definition.type}: source form is missing`)

  form.requestSubmit()
  const error = root.querySelector('.oe-source-editor__error')
  assert(error instanceof HTMLElement && !error.hidden && field.getAttribute('aria-invalid') === 'true',
    `${entry.definition.type}: invalid source fell through to browser validation`)

  field.value = value
  field.dispatchEvent(new Event('input', { bubbles: true }))
  form.requestSubmit()
  await tick()
  const visible = [...entry.block.querySelectorAll('.oe-source-editor')]
    .find(editor => !editor.classList.contains('oe-source-editor--preloaded'))
  assert(!visible, `${entry.definition.type}: source editor did not close after submit`)
  assert(!entry.block.hasAttribute('data-oe-layer-open'), `${entry.definition.type}: source layer leaked after submit`)
}

async function testSourceEditors() {
  const imageDefinition = createImagePlugin({ injectStyles: false })
  const image = mount(imageDefinition, imageDefinition.schema.createDefault(), 'image-source')
  await submitSource(image, 'url', 'url', 'https://example.com/image.png')
  assert(image.editor.save().blocks[0].data.file.url === 'https://example.com/image.png', 'image: URL source was not canonicalized')
  unmount(image)

  const galleryDefinition = createGalleryPlugin({ injectStyles: false })
  const gallery = mount(galleryDefinition, galleryDefinition.schema.createDefault(), 'gallery-source')
  await submitSource(gallery, 'url', 'url', 'https://example.com/gallery.png')
  assert(gallery.editor.save().blocks[0].data.images[0]?.url === 'https://example.com/gallery.png', 'gallery: URL source was not canonicalized')
  unmount(gallery)

  const carouselDefinition = createCarouselPlugin({ injectStyles: false })
  const carousel = mount(carouselDefinition, carouselDefinition.schema.createDefault(), 'carousel-source')
  await submitSource(carousel, 'url', 'url', 'https://example.com/carousel.png')
  assert(carousel.editor.save().blocks[0].data.slides[0]?.src === 'https://example.com/carousel.png', 'carousel: URL source was not canonicalized')
  unmount(carousel)

  const htmlDefinition = createCarouselPlugin({ injectStyles: false })
  const htmlCarousel = mount(htmlDefinition, htmlDefinition.schema.createDefault(), 'carousel-html')
  const htmlSurface = assertPreloadedSourceEditor(htmlCarousel, 'html')
  const htmlButton = buttonByText(htmlCarousel, 'html')
  assert(htmlButton, 'carousel: HTML source action is missing')
  htmlButton.click()
  const opened = assertOpenedSourceEditor(htmlCarousel, 'html', htmlSurface)
  assert(opened.field instanceof HTMLTextAreaElement && opened.field.rows === 6, 'carousel: HTML source is not a textarea')
  const form = opened.root.querySelector('form')
  opened.field.value = '<article><strong>Safe</strong><script>unsafe()</script></article>'
  form.requestSubmit()
  await tick()
  const slide = htmlCarousel.editor.save().blocks[0].data.slides[0]
  assert(slide?.type === 'html' && slide.html.includes('<strong>Safe</strong>'), 'carousel: HTML slide was not stored')
  assert(!slide.html.includes('<script'), 'carousel: unsafe HTML survived canonical commit')
  unmount(htmlCarousel)

  const attachesDefinition = createAttachesPlugin({ injectStyles: false })
  const attaches = mount(attachesDefinition, attachesDefinition.schema.createDefault(), 'attaches-source')
  await submitSource(attaches, 'url', 'url', 'https://example.com/file.pdf')
  assert(attaches.editor.save().blocks[0].data.files[0]?.url === 'https://example.com/file.pdf', 'attaches: URL source was not canonicalized')
  unmount(attaches)
}

async function testAttachesRelativeUrls() {
  const definition = createAttachesPlugin({ injectStyles: false })
  const cases = [
    ['/downloads/quarterly%20report.pdf?download=1#attachment', 'quarterly report.pdf', 'pdf'],
    ['../downloads/%20annual%20report%20.txt', ' annual report .txt', 'txt'],
    ['//cdn.example.test/files/archive.zip?download=1', 'archive.zip', 'zip'],
    ['downloads/100%done.csv', '100%done.csv', 'csv'],
    ['https://example.test/files/%D0%BE%D1%82%D1%87%D1%91%D1%82.pdf', 'отчёт.pdf', 'pdf'],
  ]
  for (const [url, name, extension] of cases) {
    const entry = mount(definition, definition.schema.createDefault(), 'attaches-relative-source')
    try {
      await submitSource(entry, 'url', 'url', url)
      const files = entry.editor.save().blocks[0].data.files
      assert(files.length === 1, 'attaches: inserting a URL did not add exactly one file')
      assert(files[0].url === url, 'attaches: filename inference rewrote the authored URL')
      assert(files[0].name === name,
        `attaches: URL ${url} lost its filename: ${JSON.stringify(files[0].name)}`)
      assert(files[0].extension === extension, `attaches: URL ${url} lost its extension`)
      assert(entry.block.querySelector('.oe-attaches__name')?.textContent === name,
        'attaches: inferred filename was not projected')
      assert(entry.editor.undo(), 'attaches: URL insertion was not undoable')
      assert(entry.editor.save().blocks[0].data.files.length === 0, 'attaches: Undo did not remove the inserted URL')
      assert(!entry.editor.canUndo, 'attaches: URL insertion created more than one history step')
      assert(entry.editor.redo(), 'attaches: URL insertion was not redoable')
      assert(JSON.stringify(entry.editor.save().blocks[0].data.files) === JSON.stringify(files),
        'attaches: Redo changed the URL, inferred filename or stable file ID')
    } finally { unmount(entry) }
  }
}

function testAttachesGroupSize() {
  const definition = createAttachesPlugin({ injectStyles: false })
  const data = { ...definition.schema.createDefault(), variant: 'a', files: [
    { id: 'first', url: '/first.txt', name: ' First .txt', size: 1024, extension: 'txt' },
    { id: 'second', url: '/second.pdf', name: 'Second.pdf', size: 1024, extension: 'pdf' },
  ] }
  const originalInput = JSON.stringify(data)
  const entry = mount(definition, data, 'attaches-group-size')
  const summary = () => entry.block.querySelector('.oe-attaches__group-header .oe-attaches__meta')?.textContent
  try {
    // save().time is generated per query; compare the exact accepted block records.
    const original = entry.editor.save().blocks
    assert(summary() === '2KB', 'attaches: multi-file group lost its total size')
    assert(!entry.editor.canUndo, 'attaches: initial size display created history')
    entry.editor.blocks.update(entry.id, current => ({ data: { ...current.data,
      files: current.data.files.map(file => file.id === 'first' ? { ...file, size: 3072 } : file),
    } }))
    const resized = entry.editor.save().blocks
    assert(summary() === '4KB', 'attaches: group size did not follow the accepted metadata update')
    assert(entry.editor.undo(), 'attaches: file metadata update was not undoable')
    assert(summary() === '2KB' && JSON.stringify(entry.editor.save().blocks) === JSON.stringify(original),
      'attaches: metadata Undo did not restore exact files and total size')
    assert(!entry.editor.canUndo, 'attaches: one metadata update created extra history')
    assert(entry.editor.redo(), 'attaches: file metadata update was not redoable')
    assert(summary() === '4KB' && JSON.stringify(entry.editor.save().blocks) === JSON.stringify(resized),
      'attaches: metadata Redo did not restore exact files and total size')

    entry.editor.blocks.update(entry.id, current => ({ data: { ...current.data, files: current.data.files.slice(0, 1) } }))
    const single = entry.editor.save().blocks
    assert(!entry.block.querySelector('.oe-attaches__group-header'), 'attaches: single file kept a stale group header')
    assert(entry.block.querySelector('.oe-attaches__meta')?.textContent === '3KB', 'attaches: single file lost its own size')
    assert(entry.editor.undo() && summary() === '4KB', 'attaches: removal Undo did not restore the group size')
    assert(entry.editor.redo() && JSON.stringify(entry.editor.save().blocks) === JSON.stringify(single),
      'attaches: removal Redo changed the remaining file metadata')
    assert(entry.editor.undo(), 'attaches: grouped files could not be restored for view controls')
    for (const readOnly of [true, false]) {
      entry.editor.setReadOnly(readOnly)
      assert(summary() === '4KB', 'attaches: a mode change lost the total size')
      assert(JSON.stringify(entry.editor.save().blocks) === JSON.stringify(resized), 'attaches: size display changed author data')
    }
    entry.block.querySelector('.oe-attaches__chevron').click()
    assert(summary() === '4KB', 'attaches: collapsing the files hid their total size')
    assert(entry.editor.canRedo, 'attaches: a presentation control cleared Redo')
    assert(entry.editor.undo() && JSON.stringify(entry.editor.save().blocks) === JSON.stringify(original),
      'attaches: presentation controls added an extra history step')
    assert(JSON.stringify(data) === originalInput, 'attaches: displaying the group mutated caller data')
  } finally { unmount(entry) }
}

async function openSettings(entry) {
  entry.editor.blocks.focus(entry.id)
  await tick()
  const settingsButton = entry.holder.querySelector('.oe-toolbar__drag')
  assert(settingsButton instanceof HTMLButtonElement, `${entry.definition.type}: core settings button is missing`)
  settingsButton.click()
  await tick()
  const menu = entry.holder.querySelector('.oe-settings-menu')
  assert(menu instanceof HTMLElement && menu.style.display !== 'none', `${entry.definition.type}: core settings menu did not open`)
  return menu
}

function controlByLabel(root, text) {
  const labels = [...root.querySelectorAll('label')]
  const label = labels.find(candidate => {
    const own = candidate.querySelector(':scope > span')?.textContent ?? candidate.textContent ?? ''
    return own.trim().toLowerCase().includes(text.toLowerCase())
  })
  return label?.querySelector('input,select,textarea') ?? null
}

function changeValue(control, value) {
  assert(control instanceof HTMLInputElement || control instanceof HTMLSelectElement || control instanceof HTMLTextAreaElement,
    'settings control is missing')
  control.value = value
  control.dispatchEvent(new Event('change', { bubbles: true }))
}

async function testSettingsPanels() {
  const imageDefinition = createImagePlugin({ injectStyles: false })
  const image = mount(imageDefinition, {
    ...imageDefinition.schema.createDefault(),
    file: { url: pixel },
    caption: 'Pixel',
  }, 'image-settings')
  let menu = await openSettings(image)
  assert(!menu.querySelector('.oe-image__style-form'), 'image: styles leaked into the block tune menu')
  const settings = [...image.block.querySelectorAll('.oe-image__action-btn')]
    .find(button => button.textContent.trim() === 'Settings')
  assert(settings instanceof HTMLButtonElement, 'image: separate Settings button is missing')
  settings.click()
  let panel = image.block.querySelector('.oe-image__dropdown-panel .oe-image__style-form')
  assert(panel instanceof HTMLElement && panel.checkVisibility(), 'image: separate settings panel is missing')
  for (const label of ['Width','Height','Min width','Max width','Fit','Position','Background color','Border style','Border width','Border radius']) {
    assert(controlByLabel(panel, label), `image: setting "${label}" is missing`)
  }
  changeValue(controlByLabel(panel, 'Width'), '320px')
  assert(image.editor.save().blocks[0].data.styles.width === '320px', 'image: width setting was not persisted')
  assert(image.block.querySelector('.oe-image__image')?.style.width === '320px', 'image: width setting was not projected')
  assert(image.editor.undo(), 'image: settings change did not enter history')
  assert(image.editor.save().blocks[0].data.styles.width === undefined, 'image: settings undo did not restore canonical data')
  assert(image.editor.redo(), 'image: settings redo was unavailable')
  assert(image.editor.save().blocks[0].data.styles.width === '320px', 'image: settings redo failed')
  unmount(image)

  const galleryDefinition = createGalleryPlugin({ injectStyles: false })
  const gallery = mount(galleryDefinition, {
    ...galleryDefinition.schema.createDefault(),
    images: [{ id: 'img-1', url: pixel, caption: 'Pixel' }],
  }, 'gallery-settings')
  menu = await openSettings(gallery)
  assert(!menu.querySelector('.oe-settings-menu__panel'), 'gallery: settings duplicate the block menu')
  gallery.holder.querySelector('.oe-toolbar__drag').click()
  gallery.block.querySelector('.oe-gallery__dropdown > button').click()
  panel = await waitForGallerySettings(gallery.block)
  assert(panel.querySelectorAll('.oe-gallery__layout-btn').length === 21, 'gallery: layout picker is missing')
  for (const label of ['Autoplay interval','Gap','Border radius','Height']) {
    assert(controlByLabel(panel, label), `gallery: setting "${label}" is missing`)
  }
  changeValue(controlByLabel(panel, 'Gap'), '12px')
  assert(gallery.editor.save().blocks[0].data.styles.gap === '12px', 'gallery: gap setting was not persisted')
  assert(gallery.block.querySelector('.oe-gallery')?.style.gap === '12px', 'gallery: gap setting was not projected')
  assert(gallery.editor.undo(), 'gallery: settings change did not enter history')
  assert(gallery.editor.save().blocks[0].data.styles.gap === undefined, 'gallery: settings undo failed')
  unmount(gallery)

  const carouselDefinition = createCarouselPlugin({ injectStyles: false })
  const carousel = mount(carouselDefinition, {
    ...carouselDefinition.schema.createDefault(),
    slides: [{ id: 'slide-1', type: 'image', src: pixel, alt: 'Pixel', caption: '' }],
  }, 'carousel-settings')
  menu = await openSettings(carousel)
  assert(!menu.querySelector('.oe-settings-menu__panel'), 'carousel: block menu contains an editing panel')
  carousel.holder.querySelector('.oe-toolbar__drag').click()
  carousel.block.querySelector('.oe-carousel-block__settings-toggle').click()
  panel = await waitForCarouselSettings(carousel.block)
  assert(panel instanceof HTMLElement, 'carousel: v2 settings panel is missing')
  for (const label of ['Source URL','Alternative text','Autoplay delay','Aspect ratio']) {
    assert(controlByLabel(panel, label), `carousel: setting "${label}" is missing`)
  }
  changeValue(controlByLabel(panel, 'Alternative text'), 'Accessible pixel')
  assert(carousel.editor.save().blocks[0].data.slides[0].alt === 'Accessible pixel', 'carousel: alt setting was not persisted')
  assert(carousel.block.querySelector('.oe-carousel-block__media img')?.alt === 'Accessible pixel', 'carousel: alt setting was not projected')
  assert(carousel.editor.undo(), 'carousel: settings change did not enter history')
  assert(carousel.editor.save().blocks[0].data.slides[0].alt === 'Pixel', 'carousel: settings undo failed')
  unmount(carousel)

  const attachesDefinition = createAttachesPlugin({ injectStyles: false })
  const attaches = mount(attachesDefinition, {
    ...attachesDefinition.schema.createDefault(),
    files: [{ id: 'file-1', url: 'https://example.com/file.pdf', name: 'file.pdf', size: 0, extension: 'pdf' }],
  }, 'attaches-settings')
  const initialVariant = attaches.editor.save().blocks[0].data.variant
  menu = await openSettings(attaches)
  // Active settings are menuitemradio controls; action IDs, not role or
  // locale-specific presentation text, identify the owning variant choice.
  const variantB = menu.querySelector('[data-action-id="b"]')
  assert(variantB instanceof HTMLElement, 'attaches: variant settings are missing from core menu')
  variantB.click()
  assert(attaches.editor.save().blocks[0].data.variant === 'b', 'attaches: variant setting was not persisted')
  assert(attaches.editor.undo(), 'attaches: variant change did not enter history')
  assert(attaches.editor.save().blocks[0].data.variant === initialVariant, 'attaches: variant undo failed')
  unmount(attaches)
}

function testLayeringContract() {
  const outer = sandbox.closest('.oe-editor')
  assert(outer instanceof HTMLElement, 'outer editor fixture is missing')
  const block = document.createElement('div')
  block.className = 'oe-block'
  block.dataset.oeLayerOpen = 'true'
  block.style.position = 'relative'
  const menu = document.createElement('ul')
  menu.className = 'oe-settings-menu'
  menu.style.display = 'block'
  outer.append(block, menu)
  assert(Number(getComputedStyle(menu).zIndex) > Number(getComputedStyle(block).zIndex),
    'core settings menu is below an active plugin layer')
  menu.remove()
  block.remove()
}

async function run() {
  await testSourceEditors()
  await testAttachesRelativeUrls()
  testAttachesGroupSize()
  await testSettingsPanels()
  testLayeringContract()
  sandbox.replaceChildren()
  return {
    sourceEditors: ['image:url','gallery:url','carousel:url','carousel:html','attaches:url'],
    attachmentFilenameSources: 5,
    attachmentGroupSize: true,
    settingsPanels: [],
    inlineSettings: ['image','gallery','carousel'],
    actionSettings: ['attaches'],
    history: true,
    dualSettingsApi: false,
  }
}

try {
  const summary = await run()
  document.querySelector('#result').textContent = JSON.stringify(summary)
  document.body.dataset.status = 'pass'
} catch (error) {
  document.querySelector('#result').textContent = describeBrowserError(error)
  document.body.dataset.status = 'fail'
}
