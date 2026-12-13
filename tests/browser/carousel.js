import { createEditor } from '../../core/index.js'
import { createCarouselPlugin } from '../../plugins/carousel/index.js'
import { createImagePlugin } from '../../plugins/image/index.js'
import { createPollPlugin } from '../../plugins/poll/index.js'
import { EditorRenderer } from '../../renderer/index.js'
import { createCarouselRenderer } from '../../renderer/renderers/carousel/index.js'
import { createDefaultRenderersAsync } from '../../renderer/renderers/async.js'
import rendererLocaleRu from '../../renderer/locale/ru.js'
import carouselCssUrl from '@shelamkoff/carousel/styles.css?url'
import { createBrowserErrorLedger } from './browser-error-ledger.mjs'
import { describeBrowserError } from './describe-error.mjs'

const pixel = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADElEQVR42mNk+M/wHwAF/gL+Av7lWQAAAABJRU5ErkJggg=='
const options = {
  loop: false,
  autoplay: false,
  autoplayDelay: 3000,
  navigation: true,
  pagination: true,
  thumbnails: false,
}
const sandbox = document.querySelector('#sandbox')
const tick = () => new Promise(resolve => setTimeout(resolve, 0))
const errors = createBrowserErrorLedger()
const phase = name => errors.phase(name)

function assert(value, message) {
  if (!value) throw new Error(message)
}

async function waitFor(predicate, message) {
  const deadline = performance.now() + 2000
  while (performance.now() < deadline) {
    if (predicate()) return
    await new Promise(resolve => setTimeout(resolve, 10))
  }
  throw new Error(message)
}

async function loadCarouselStyles(ownerDocument) {
  // Use the published stylesheet export. Vite's dependency optimizer can
  // relocate URLs computed inside a prebundled module into its cache.
  const link = ownerDocument.createElement('link')
  link.rel = 'stylesheet'
  link.href = new URL(carouselCssUrl, import.meta.url).href
  ownerDocument.head.append(link)
  await waitFor(() => link.sheet, 'the published Carousel stylesheet did not load')
  return link
}

function buttonByText(root, selector, text) {
  return [...root.querySelectorAll(selector)]
    .find(button => button.textContent?.trim().toLowerCase().includes(text.toLowerCase()))
}

function mount(config = {}, data = { slides: [], options }, readOnly = false) {
  const holder = document.createElement('section')
  sandbox.appendChild(holder)
  const definition = createCarouselPlugin({ ...config, injectStyles: true })
  const editor = createEditor({
    holder,
    plugins: [definition],
    defaultBlock: 'carousel',
    injectStyles: true,
    readOnly,
    changeDebounceMs: 0,
    data: { version: '2.0.0', blocks: [{ id: 'carousel', type: 'carousel', dataVersion: definition.schema.currentVersion, data: structuredClone(data) }] },
  })
  const element = holder.querySelector('.oe-carousel-block')
  assert(element instanceof HTMLElement, 'carousel editor did not project its block')
  return { holder, editor, element }
}

async function openSettings(entry) {
  const button = entry.element.querySelector('.oe-carousel-block__settings-toggle')
  assert(button instanceof HTMLButtonElement, 'carousel Settings button is missing')
  if (button.getAttribute('aria-expanded') !== 'true') button.click()
  await waitFor(() => entry.holder.querySelector('.oe-carousel-block__settings-panel'), 'carousel model-first settings panel is missing')
  const panel = entry.holder.querySelector('.oe-carousel-block__settings-panel')
  assert(panel instanceof HTMLElement, 'carousel model-first settings panel is missing')
  return panel
}

function sourceEditor(entry, kind) {
  const root = entry.element.querySelector(`.oe-source-editor[data-oe-source-editor="${kind}"]`)
  assert(root instanceof HTMLElement, `carousel ${kind} source editor is missing`)
  return root
}

function submitSource(entry, kind, value) {
  const root = sourceEditor(entry, kind)
  const field = root.querySelector('.oe-source-editor__field')
  const form = root.querySelector('form')
  assert(
    (field instanceof HTMLInputElement || field instanceof HTMLTextAreaElement)
      && form instanceof HTMLFormElement,
    `carousel ${kind} source form is incomplete`,
  )
  field.value = value
  form.requestSubmit()
}

async function verifySiblingTeardown() {
  const holder = document.createElement('section')
  sandbox.appendChild(holder)
  let imageSignal, finishImage, retainedControls, connectedAtAbort
  let carouselCalls = 0, voteCalls = 0, aborts = 0, teardownFocus = 0
  const pollErrors = [], browserErrors = []
  const image = createImagePlugin({ actions: [{
    label: 'Pending image source',
    handler({ signal }) {
      imageSignal = signal
      signal.addEventListener('abort', () => {
        aborts++
        connectedAtAbort = retainedControls.every(button => holder.contains(button) && !button.disabled)
        for (const button of retainedControls) button.click()
      }, { once: true })
      return new Promise(resolve => { finishImage = resolve })
    },
  }] })
  const carousel = createCarouselPlugin({ actions: [{
    label: 'Sibling carousel source',
    handler() { carouselCalls++; return [] },
  }] })
  const pollResults = { total: 0, options: [{ id: 'yes', votes: 0 }, { id: 'no', votes: 0 }] }
  const poll = createPollPlugin({
    allowVoting: true,
    dataSource: {
      async load() { return pollResults },
      async vote() { voteCalls++; return pollResults },
    },
    onError(error) { pollErrors.push(error) },
  })
  const editor = createEditor({
    holder, plugins: [image, carousel, poll], defaultBlock: 'image', injectStyles: false,
    data: { version: '2.0.0', blocks: [
      { id: 'image', type: 'image', dataVersion: image.schema.currentVersion, data: image.schema.createDefault() },
      { id: 'carousel', type: 'carousel', dataVersion: carousel.schema.currentVersion, data: carousel.schema.createDefault() },
      { id: 'poll', type: 'poll', dataVersion: poll.schema.currentVersion, data: {
        pollId: 'sibling-poll', question: 'Choose one', type: 'single', resultsMode: 'always',
        options: [{ id: 'yes', text: 'Yes' }, { id: 'no', text: 'No' }],
      } },
    ] },
  })
  const observeError = event => {
    browserErrors.push(event.reason ?? event.error ?? event.message)
    event.preventDefault()
  }
  window.addEventListener('unhandledrejection', observeError)
  window.addEventListener('error', observeError)
  try {
    const imageButton = buttonByText(holder, '[data-block-id="image"] button', 'Pending image source')
    const carouselButton = buttonByText(holder, '[data-block-id="carousel"] button', 'Sibling carousel source')
    const pollRoot = holder.querySelector('.oe-poll')
    const choice = id => pollRoot.querySelector(`.oe-poll__option-marker[data-option-id="${id}"]`)
    const submit = () => pollRoot.querySelector('.oe-poll__submit')
    assert(imageButton && carouselButton && pollRoot && choice('yes'), 'sibling teardown controls are missing')
    carouselButton.click()
    await tick()
    choice('yes').click()
    const liveSubmit = submit()
    assert(liveSubmit && !liveSubmit.disabled, 'live Poll submit must be enabled')
    liveSubmit.click()
    await tick()
    assert(carouselCalls === 1 && voteCalls === 1 && pollErrors.length === 0, 'live sibling controls must reach their providers')

    choice('no').click()
    const voteButton = submit()
    assert(choice('no').getAttribute('aria-pressed') === 'true' && voteButton && !voteButton.disabled,
      'the second Poll choice must be selected and ready to submit')
    retainedControls = [carouselButton, voteButton, choice('yes'), pollRoot.querySelector('.oe-poll__option-add'),
      pollRoot.querySelector('[data-poll-action="type"]')]
    assert(retainedControls.every(button => button instanceof HTMLButtonElement), 'sibling authoring controls are missing')
    assert(document.activeElement !== pollRoot, 'Poll must start unfocused')
    pollRoot.addEventListener('focus', () => { teardownFocus++ })
    imageButton.click()
    assert(imageSignal && !imageSignal.aborted, 'image source must be pending before destroy')
    editor.destroy()
    finishImage(null)
    await tick()
    await tick()

    assert(aborts === 1 && imageSignal.aborted && connectedAtAbort, 'image cancellation must reach still-mounted sibling controls')
    assert(carouselCalls === 1 && voteCalls === 1, 'destroyed sibling controls must not reach their providers')
    assert(browserErrors.length === 0 && pollErrors.length === 0 && teardownFocus === 0,
      `sibling teardown reported errors: ${[...browserErrors, ...pollErrors].map(String).join(', ')}; Poll focus events: ${teardownFocus}`)
    assert(holder.childNodes.length === 0, 'sibling teardown must remove the editor root')
  } finally {
    window.removeEventListener('unhandledrejection', observeError)
    window.removeEventListener('error', observeError)
    editor.destroy()
    finishImage?.(null)
    holder.remove()
  }
}

async function renderAcrossDocuments() {
  const holder = document.createElement('main')
  const frame = document.createElement('iframe')
  sandbox.append(holder, frame)
  const renderer = new EditorRenderer({ blockTypes: ['carousel'], locale: {
    'renderer.carousel.label': 'Image collection',
    'renderer.carousel.previous': 'Previous image',
    'renderer.carousel.next': 'Next image',
    'renderer.carousel.page': 'Open page',
    'renderer.carousel.slide': 'View slide',
  } })
  const data = { version: '2.0.0', blocks: [{
    id: 'moved-carousel', type: 'carousel', dataVersion: 1, revision: 'same-content', data: {
      slides: [1, 2].map(index => ({ id: `slide-${index}`, type: 'image', src: pixel, alt: `Image ${index}` })),
      options: { ...options, thumbnails: true },
    },
  }] }
  const stylesheetLinks = () => [...document.querySelectorAll('link[data-oe-style]')]
  const before = new Set(stylesheetLinks())
  try {
    renderer.renderTo(data, holder)
    const initial = holder.querySelector('.editor-carousel-block')
    assert(initial.querySelector('.carousel'), 'initial rendering must use the interactive carousel')
    const released = stylesheetLinks().filter(link => !before.has(link))
    assert(released.length > 0, 'the original document must acquire renderer styles')
    renderer.renderTo(data, holder)
    assert(holder.querySelector('.editor-carousel-block') === initial, 'a repeated render in the same document must retain the block')

    phase('foreign document: stylesheet and adoption')
    const owner = frame.contentDocument
    errors.observe(owner.defaultView, 'foreign document')
    const applicationStyles = await loadCarouselStyles(owner)
    owner.body.append(holder)
    renderer.renderTo(data, holder)
    const moved = holder.querySelector('.editor-carousel-block')
    assert(moved.ownerDocument === owner, 'the current result belongs to the new document')
    assert(moved !== initial && !initial.querySelector('.carousel'), 'the original document’s carousel must retire')
    const interactive = moved.querySelector('.carousel')
    assert(interactive, 'a same-origin document must retain the interactive carousel')
    assert(interactive.ariaLabel === 'Image collection', 'the carousel region uses the localized label')
    assert([...interactive.querySelectorAll('.carousel__slide img')].map(img => img.alt).join(',') === 'Image 1,Image 2',
      'the new document retains every slide in order')
    assert(released.every(link => !link.isConnected), 'moving the last mount releases the automatic styles in the original document')
    assert(owner.querySelectorAll('link[data-oe-style]').length > 0, 'the new document acquires automatic renderer styles')

    const previous = interactive.querySelector('.carousel__arrow--prev')
    const next = interactive.querySelector('.carousel__arrow--next')
    const dots = () => [...interactive.querySelectorAll('.carousel__dot')]
    const thumbs = () => [...interactive.querySelectorAll('.carousel__thumb')]
    assert(previous?.ariaLabel === 'Previous image' && next?.ariaLabel === 'Next image', 'arrow labels remain localized')
    const initialDot = dots()[0]
    phase('foreign document: resize and pagination rebuild')
    holder.style.width = '140px'
    await waitFor(() => dots()[0] && dots()[0] !== initialDot, 'resizing must exercise the rebuilt pagination')
    assert(dots().map(dot => dot.ariaLabel).join(',') === 'Open page 1,Open page 2', 'rebuilt pagination remains localized')
    assert(thumbs().map(thumb => thumb.ariaLabel).join(',') === 'View slide 1,View slide 2', 'rebuilt thumbnails remain localized')
    phase('foreign document: navigation and focus')
    next.focus()
    assert(owner.activeElement === next, 'the new document owns arrow focus')
    next.click()
    await waitFor(() => dots()[1]?.getAttribute('aria-current') === 'page', 'the foreign next control did not navigate')
    assert(owner.activeElement === previous, 'focus follows the available arrow at the end of the carousel')
    thumbs()[0].click()
    await waitFor(() => dots()[0]?.getAttribute('aria-current') === 'page', 'the foreign thumbnail did not navigate')

    phase('foreign document: return to original realm')
    sandbox.append(holder)
    renderer.renderTo(data, holder)
    assert(holder.querySelector('.carousel'), 'moving back restores the interactive carousel')
    assert(owner.querySelectorAll('link[data-oe-style]').length === 0, 'the departed document releases its automatic styles')
    assert(applicationStyles.isConnected, 'the renderer leaves the application stylesheet connected')
  } finally {
    phase('foreign document: teardown')
    renderer.destroy(); holder.remove(); frame.remove()
  }
}

async function renderWithTrustedTypes() {
  const frame = document.createElement('iframe')
  sandbox.append(frame)
  const ownerDocument = frame.contentDocument
  const view = ownerDocument.defaultView
  errors.observe(view, 'Trusted Types document')
  const policy = ownerDocument.createElement('meta')
  policy.httpEquiv = 'Content-Security-Policy'
  policy.content = "require-trusted-types-for 'script'; trusted-types rector dompurify"
  ownerDocument.head.append(policy)

  const holder = ownerDocument.createElement('main')
  ownerDocument.body.append(holder)
  const renderer = new EditorRenderer({ blockTypes: ['carousel'] })
  const slides = [1, 2].map(index => ({ id: `slide-${index}`, type: 'image', src: pixel, caption: `Caption ${index}` }))
  const render = flags => renderer.renderTo({ version: '2.0.0', blocks: [{
    id: 'trusted-carousel', type: 'carousel', dataVersion: 1, data: { slides, options: { ...options, ...flags } },
  }] }, holder)
  try {
    let blocked = false
    try { ownerDocument.createElement('template').innerHTML = '' }
    catch (error) { blocked = error instanceof view.TypeError }
    assert(blocked && view.trustedTypes.defaultPolicy === null, 'the target document must enforce Trusted Types')
    await loadCarouselStyles(ownerDocument)

    phase('Trusted Types: static render')
    render({ thumbnails: true })
    assert(holder.querySelector('.editor-carousel-block--static'), 'controls that depend on string markup require static output')
    const captions = () => [...holder.querySelectorAll('figcaption')].map(caption => caption.textContent).join(',')
    assert(captions() === 'Caption 1,Caption 2', 'static output retains both captions')

    phase('Trusted Types: interactive render')
    render({ navigation: false, pagination: false, thumbnails: false })
    const interactive = holder.querySelector('.carousel')
    assert(interactive, 'DOM-only carousel should remain interactive under Trusted Types')
    assert(captions() === 'Caption 1,Caption 2', 'interactive output retains both captions')
    assert(!interactive.querySelector('.carousel__arrow, .carousel__dot, .carousel__thumb'), 'disabled controls stay absent')

    const viewport = interactive.querySelector('.carousel__viewport')
    const track = interactive.querySelector('.carousel__track')
    const [first, second] = track.querySelectorAll('.carousel__slide')
    const visible = slide => {
      const bounds = viewport.getBoundingClientRect()
      return bounds.width > 0 && Math.abs(slide.getBoundingClientRect().left - bounds.left) < 1
    }
    await waitFor(() => view.getComputedStyle(track).display === 'flex' && visible(first), 'the styled first slide must be visible')
    phase('Trusted Types: navigation')
    interactive.focus()
    assert(ownerDocument.activeElement === interactive, 'the carousel accepts keyboard focus')
    interactive.dispatchEvent(new view.KeyboardEvent('keydown', { bubbles: true, cancelable: true, key: 'ArrowRight' }))
    await waitFor(() => visible(second), 'ArrowRight must move to the second rendered slide')
  } finally {
    phase('Trusted Types: teardown')
    renderer.destroy(); frame.remove()
  }
}

async function renderAuthoredLayout() {
  const definition = createCarouselRenderer('editor', { ...rendererLocaleRu, 'renderer.carousel.counter': '' })
  const holder = document.createElement('main')
  holder.style.width = '320px'
  sandbox.append(holder)
  const slides = [1, 2, 3].map(index => ({ id: `slide-${index}`, type: 'image', src: pixel, alt: `Image ${index}` }))
  const block = { id: 'authored-layout', type: 'carousel', dataVersion: 1, data: { slides, options: {
    ...options, orientation: 'vertical', viewportHeight: 180, startIndex: 1, gap: 12,
    transitionDuration: 0, ariaLabel: 'Authored carousel', thumbnails: true, autoplay: true, autoplayDelay: 30_000,
    plugins: {
      dots: { clickable: false }, thumbnails: { position: 'right', width: 44, height: 30 },
      controls: { position: 'overlay', progress: 'bar', labels: { pause: 'Приостановить показ' } },
    },
  } } }
  let output
  try {
    output = definition.render(block, () => document.createDocumentFragment(), { ownerDocument: document })
    holder.append(output)
    const region = output.querySelector('.carousel')
    assert(region?.classList.contains('carousel--vertical'), 'the renderer must use the authored vertical orientation')
    assert(region.ariaLabel === 'Authored carousel', 'the renderer must expose the authored region label')
    assert(region.querySelector('.carousel__viewport').style.height === '180px', 'the vertical height must reach the runtime')
    assert(region.querySelectorAll('.carousel__dot')[1]?.getAttribute('aria-current') === 'page', 'the configured second slide starts active')
    assert(region.querySelector('.carousel__dot').tagName === 'SPAN', 'noninteractive pagination uses an indicator')
    const thumbnail = region.querySelector('.carousel__thumbnails--right .carousel__thumb')
    assert(thumbnail?.style.width.includes('44px') && thumbnail.style.height.includes('30px'), 'thumbnail position and dimensions were applied')
    const controls = region.querySelector('.carousel__viewport .carousel__controls--overlay')
    const playback = controls?.querySelector('.carousel__play-pause')
    assert(controls?.ariaLabel === 'Управление каруселью', 'playback controls use the renderer locale')
    assert(controls.querySelector('.carousel__autoplay-progress--bar')?.ariaLabel === 'Ход автовоспроизведения',
      'the selected progress display uses the renderer locale')
    assert(controls.querySelector('.carousel__counter')?.ariaLabel?.startsWith('Slide position '),
      'a blank locale override falls back to an accessible label')
    assert(playback?.ariaLabel === 'Приостановить показ', 'an authored label overrides the locale')
    playback.click()
    assert(playback.ariaLabel === 'Воспроизвести', 'the playback toggle uses the localized default play label')
    region.focus()
    region.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, cancelable: true, key: 'ArrowDown' }))
    await waitFor(() => region.querySelectorAll('.carousel__dot')[2]?.getAttribute('aria-current') === 'page', 'ArrowDown must navigate vertically')
  } finally {
    if (output) definition.destroy(output)
    holder.remove()
  }
}

async function renderLazyCaption() {
  const holder = document.createElement('main')
  const outside = document.createElement('span')
  outside.className = 'lazy-caption-tone'
  holder.style.width = '320px'
  sandbox.append(holder, outside)
  const color = 'rgb(37, 149, 91)'
  const renderer = new EditorRenderer({ blockTypes: ['carousel'], classPrefix: 'article',
    contentStyles: [`.lazy-caption-tone { color: ${color}; }`],
  })
  const beforeSheets = [...document.adoptedStyleSheets]
  const data = { version: '2.0.0', blocks: [{ id: 'late-caption', type: 'carousel', dataVersion: 1, data: {
    slides: [
      { id: 'first', type: 'image', src: pixel, alt: 'Start', lazy: false },
      { id: 'second', type: 'html', html: '<p>Second slide</p>', caption: '<span class="lazy-caption-tone">Late caption</span>' },
    ],
    options: { ...options, transitionDuration: 0, plugins: { lazyLoad: { rootMargin: '0px', preload: 0 } } },
  } }] }
  try {
    renderer.renderTo(data, holder)
    assert(holder.querySelector('img')?.alt === 'Start', 'eager content remains available before navigation')
    assert(!holder.querySelector('figcaption, iframe'), 'the unvisited caption and HTML frame stay deferred')
    holder.querySelector('.carousel__arrow--next').click()
    await waitFor(() => holder.querySelector('figcaption')?.textContent === 'Late caption', 'navigation must load the deferred caption')
    const caption = holder.querySelector('figcaption span')
    const frame = holder.querySelector('iframe')
    assert(frame?.getAttribute('sandbox') === 'allow-same-origin', 'deferred HTML retains its scriptless frame')
    assert(caption.closest('figure').classList.contains('editor-carousel-block__slide'), 'deferred content retains bundled classes')
    assert(getComputedStyle(caption).color === color, 'a late caption receives its acquired content styles')
    assert(getComputedStyle(outside).color !== color, 'the style does not reach application content')
    renderer.destroy(holder)
    assert(holder.childNodes.length === 0 && !frame.isConnected, 'disposing the output releases the deferred frame')
    assert(document.adoptedStyleSheets.length === beforeSheets.length
      && beforeSheets.every((sheet, index) => document.adoptedStyleSheets[index] === sheet), 'the associated stylesheet is released')
  } finally {
    renderer.destroy()
    holder.remove()
    outside.remove()
  }
}

async function renderApplicationPreset() {
  const log = []
  const presets = { featured({ root, ownerDocument, options, slides, plugins }) {
    assert(root.ownerDocument === ownerDocument && !root.isConnected, 'preset receives the active render document and detached root')
    assert(plugins.some(plugin => plugin.name === 'arrows'), 'the preset can use the selected built-in controls')
    assert(slides.map(slide => slide.id).join(',') === 'first,second', 'preset receives stable saved slide identities')
    options.gap = 777
    slides[0].meta.category = 'mutated copy'
    return { orientation: 'vertical', viewportHeight: 180, transitionDuration: 0, plugins: [{
      name: 'fixture-events',
      install(context) {
        log.push(context.getSlide(0).meta.category)
        context.on('slide:change', ({ slide }) => { log.push(slide.id) })
      },
      destroy() { log.push('disposed') },
    }] }
  } }
  const config = { runtimePresets: presets }
  const renderer = new EditorRenderer({ blockTypes: ['carousel'], blockConfigs: { carousel: config } })
  const pending = createDefaultRenderersAsync('editor', {}, ['carousel'], { carousel: config })
  presets.featured = () => { throw new Error('The captured preset was overwritten') }
  const asyncRenderer = new EditorRenderer({ blockTypes: [] })
  asyncRenderer.registerRenderer((await pending).get('carousel'))
  const data = { version: '2.0.0', blocks: [{ id: 'host-preset', type: 'carousel', dataVersion: 1, data: {
    options: { ...options, runtimePreset: 'featured', gap: 7 },
    slides: ['first', 'second'].map(id => ({ id, type: 'image', src: pixel, meta: { category: 'saved' } })),
  } }] }
  const original = JSON.stringify(data)
  const holder = document.createElement('main')
  holder.style.width = '320px'
  sandbox.append(holder)
  try {
    for (const owner of [renderer, asyncRenderer]) {
      owner.renderTo(data, holder)
      const region = holder.querySelector('.carousel--vertical')
      const next = region?.querySelector('.carousel__arrow--next')
      assert(next, 'the application plugin extends the existing authored navigation')
      next.click()
      assert(log.at(-1) === 'second', 'the host plugin saw the actual Carousel navigation event')
      owner.destroy(holder)
    }
    assert(log.join(',') === 'saved,second,disposed,saved,second,disposed', 'both registrations capture, use and dispose the same preset once per output')
    assert(JSON.stringify(data) === original, 'a trusted callback does not change the persisted block supplied by the caller')
    data.blocks[0].data.options.runtimePreset = 'constructor'
    renderer.renderTo(data, holder)
    assert(holder.querySelector('.carousel') && !holder.querySelector('.carousel--vertical'), 'an unregistered preset name retains authored defaults')
  } finally {
    renderer.destroy()
    asyncRenderer.destroy()
    holder.remove()
  }
}


function rejectRetiredCarouselConstruction() {
  let definition, root, retire = false, installs = 0, releases = 0
  definition = createCarouselRenderer('editor', {}, { runtimePresets: {
    lifecycle({ root: staged }) {
      root = staged
      return { plugins: [{
        name: 'fixture-retire-renderer',
        install() { installs++; if (retire) definition.destroy(staged) },
        destroy() { releases++ },
      }] }
    },
  } })
  const block = { id: 'retired', type: 'carousel', dataVersion: 1, data: {
    slides: [{ id: 'cover', type: 'image', src: pixel, alt: 'Cover' }],
    options: { ...options, navigation: false, pagination: false, thumbnails: false,
      autoplay: false, runtimePreset: 'lifecycle' },
  } }
  let sibling
  try {
    sibling = definition.render(block, () => document.createDocumentFragment(), { ownerDocument: document })
    assert(sibling.querySelector('.carousel'), 'control output must own its interactive instance')
    retire = true
    let failure
    try { definition.render(block, () => document.createDocumentFragment(), { ownerDocument: document }) }
    catch (error) { failure = error }
    assert(failure instanceof TypeError, 'retired construction must not be published')
    assert(installs === 2, 'both plugin installations must actually run')
    assert(releases === 1, 'a Carousel returned after its renderer retired must be disposed')
    assert(!root.querySelector('.carousel'), 'late instance must release its DOM')
    assert(sibling.querySelector('.carousel'), 'retirement must not affect a separate output')
    definition.destroy(root)
    assert(releases === 1, 'the late instance must not be disposed twice')
  } finally { if (sibling) definition.destroy(sibling); if (root) definition.destroy(root) }
  assert(releases === 2, 'the surviving instance must also be disposed')
}

function rejectClaimedCarouselRoot() {
  const holder = document.createElement('main')
  const outside = document.createElement('aside')
  sandbox.append(holder, outside)
  const existing = document.createElement('b')
  existing.textContent = 'Existing mount'
  holder.append(existing)
  let installed = 0
  let released = 0
  let claimed
  const renderer = new EditorRenderer({ blockTypes: ['carousel'], blockConfigs: { carousel: { runtimePresets: {
    claim({ root }) {
      return { plugins: [{
        name: 'claim-root',
        install() { installed++; claimed = root; outside.append(root) },
        destroy() { released++ },
      }] }
    },
  } } } })
  const data = { version: '2.0.0', blocks: [{ id: 'claimed', type: 'carousel', dataVersion: 1, data: {
    options: { ...options, runtimePreset: 'claim' },
    slides: [{ id: 'first', type: 'image', src: pixel }],
  } }] }
  try {
    let failure
    try { renderer.renderTo(data, holder) } catch (error) { failure = error }
    assert(failure instanceof TypeError, 'the render rejects a wrapper claimed before publication')
    assert(holder.firstChild === existing, 'failed setup keeps the existing mount')
    assert(claimed.parentNode === outside, 'cleanup leaves the adopted wrapper in its new host')
    assert(installed === 1 && released === 1 && !claimed.querySelector('.carousel'), 'the failed result releases its runtime exactly once')
  } finally {
    renderer.destroy()
    holder.remove()
    outside.remove()
  }
}

async function verifyEditorAutoplayOwnership() {
  const outside = document.createElement('button')
  outside.textContent = 'Outside carousel'
  sandbox.appendChild(outside)
  const entry = mount({}, {
    slides: [
      { id: 'first', type: 'image', src: pixel, alt: 'First', caption: 'Alpha' },
      { id: 'second', type: 'image', src: pixel, alt: 'Second', caption: 'Bravo' },
    ],
    options: { ...options, autoplay: true, autoplayDelay: 300, loop: false },
  })
  const caption = () => entry.element.querySelector('.oe-carousel-block__caption')
  const stage = () => entry.element.querySelector('.oe-carousel-block__stage')
  const wait = ms => new Promise(resolve => setTimeout(resolve, ms))
  let commits = 0
  entry.editor.on('transaction:committed', () => { commits++ })
  try {
    const first = caption()
    assert(first instanceof HTMLElement, 'missing initial autoplay caption')
    first.focus()
    const firstStage = stage()
    await wait(700)
    assert(document.activeElement === first && caption() === first && stage() === firstStage,
      'autoplay retired the focused author caption')
    assert(first.dataset.slideId === 'first', 'autoplay advanced during caption editing')

    const settings = entry.element.querySelector('.oe-carousel-block__settings-toggle')
    assert(settings instanceof HTMLButtonElement, 'settings control missing')
    settings.focus()
    await waitFor(() => caption()?.dataset.slideId === 'second', 'autoplay did not resume after focus left the caption')
    outside.focus()
    const last = caption()
    const lastStage = stage()
    await wait(700)
    assert(caption() === last && stage() === lastStage,
      'non-looping autoplay repeatedly reconstructed its final slide')
    const currentDot = entry.element.querySelector('.oe-carousel-block__dot--active')
    assert(currentDot instanceof HTMLButtonElement, 'active pagination control missing')
    currentDot.click()
    assert(caption() === last && stage() === lastStage, 'click on the current dot reconstructed its slide')
    assert(commits === 0, 'presentation-only autoplay changed canonical history')
  } finally {
    entry.editor.destroy()
    entry.holder.remove()
    outside.remove()
  }
}

async function run() {
  phase('initial stylesheet')
  await loadCarouselStyles(document)
  phase('editor autoplay and focus')
  await verifyEditorAutoplayOwnership()
  phase('editor mount')
  let mutations = 0
  const entry = mount({
    actions: [{
      label: 'Library',
      async handler() {
        return [
          {
            id: 'library',
            type: 'html',
            html: '<img src="javascript:x"><script>window.carouselXss=1</script><p>Safe</p>',
            caption: 'Library',
          },
          { id: 'invalid-image', type: 'image', src: 'javascript:alert(1)' },
          { id: 'invalid-html', type: 'html', html: '<script>window.carouselXss=2</script>' },
        ]
      },
    }],
  }, {
    slides: [
      { id: 'first', type: 'image', src: pixel, alt: 'First', caption: '' },
      { id: 'second', type: 'image', src: pixel, alt: 'Second', caption: '' },
    ],
    options,
  })
  entry.editor.on('transaction:committed', () => { mutations++ })

  assert(entry.element.querySelector('.oe-carousel-block__stage'), 'carousel media stage is missing')
  const editorStage = entry.element.querySelector('.oe-carousel-block__stage')
  const editorImage = entry.element.querySelector('.oe-carousel-block__media > img')
  assert(editorStage instanceof HTMLElement && editorImage instanceof HTMLImageElement, 'carousel editor image is missing')
  await waitFor(() => editorImage.getBoundingClientRect().width > 0, 'carousel editor styles did not load')
  assert(getComputedStyle(editorImage).maxHeight === 'none', 'carousel editor still clamps image height')
  assert(
    Math.abs(editorStage.getBoundingClientRect().width - editorImage.getBoundingClientRect().width) < 1,
    'carousel editor image does not fill the available width',
  )
  assert(!entry.element.querySelector('.oe-carousel-block__toolbar'), 'legacy carousel toolbar is still rendered')

  phase('editor: custom slide source')
  const library = buttonByText(entry.element, '.oe-carousel-block__action-btn', 'Library')
  assert(library instanceof HTMLButtonElement, 'filled carousel lost custom source actions')
  library.click()
  await tick()
  assert(mutations === 1, 'custom source did not commit one canonical transaction')
  let saved = entry.editor.save().blocks[0].data
  assert(saved.slides.length === 3, 'custom source valid slide was not added or invalid slides were retained')
  assert(!saved.slides[2].html.includes('<script'), 'custom HTML slide retained a script in canonical data')
  assert(!saved.slides[2].html.includes('javascript:'), 'custom HTML slide retained an active URL in canonical data')

  phase('editor: URL slide source')
  const urlButton = buttonByText(entry.element, '.oe-carousel-block__action-btn', 'URL')
  assert(urlButton instanceof HTMLButtonElement, 'filled carousel lost URL source')
  urlButton.click()
  submitSource(entry, 'url', 'https://example.com/added.png')
  await tick()
  saved = entry.editor.save().blocks[0].data
  assert(saved.slides.some(slide => slide.src === 'https://example.com/added.png'), 'filled URL source was not persisted')

  phase('editor: HTML slide source')
  const htmlButton = buttonByText(entry.element, '.oe-carousel-block__action-btn', 'HTML')
  assert(htmlButton instanceof HTMLButtonElement, 'filled carousel lost HTML source')
  htmlButton.click()
  submitSource(entry, 'html', '<article><strong>Safe</strong><script>unsafe()</script></article>')
  await tick()
  saved = entry.editor.save().blocks[0].data
  const htmlSlide = saved.slides.find(slide => slide.type === 'html' && slide.html.includes('<strong>Safe</strong>'))
  assert(htmlSlide && !htmlSlide.html.includes('<script'), 'filled HTML source was not sanitized and persisted')

  phase('editor: navigation and settings')
  const firstDot = entry.element.querySelector('.oe-carousel-block__dot')
  assert(firstDot instanceof HTMLButtonElement, 'carousel pagination control is missing')
  firstDot.click()

  let panel = await openSettings(entry)
  const sourceLabel = [...panel.querySelectorAll('.oe-carousel-block__field')]
    .find(label => label.textContent?.includes('Source URL'))
  const sourceInput = sourceLabel?.querySelector('input')
  assert(sourceInput instanceof HTMLInputElement, 'source URL setting is missing')
  const beforeInvalid = entry.editor.save().blocks[0].data.slides[0].src
  assert(sourceInput.value === '', 'embedded image data was copied into the source URL setting')
  assert(sourceInput.dataset.oeEmbeddedSource === 'true', 'embedded source is not marked compact')
  sourceInput.value = 'javascript:alert(1)'
  sourceInput.dispatchEvent(new Event('change', { bubbles: true }))
  assert(entry.editor.save().blocks[0].data.slides[0].src === beforeInvalid, 'invalid source URL replaced valid media')

  phase('editor: media source replacement')
  panel = await openSettings(entry)
  const currentSource = [...panel.querySelectorAll('.oe-carousel-block__field')]
    .find(label => label.textContent?.includes('Source URL'))?.querySelector('input')
  currentSource.value = 'https://example.com/replaced.png'
  currentSource.dispatchEvent(new Event('change', { bubbles: true }))
  await tick()
  assert(entry.editor.save().blocks[0].data.slides[0].src === 'https://example.com/replaced.png', 'source URL replacement did not update canonical data')

  phase('editor: pagination setting')
  panel = await openSettings(entry)
  const pagination = [...panel.querySelectorAll('.oe-carousel-block__switch')]
    .find(label => label.textContent?.toLowerCase().includes('pagination'))?.querySelector('input')
  assert(pagination instanceof HTMLInputElement, 'pagination setting is missing')
  pagination.checked = false
  pagination.dispatchEvent(new Event('change', { bubbles: true }))
  await tick()
  assert(entry.editor.save().blocks[0].data.options.pagination === false, 'pagination setting did not update canonical data')

  phase('editor: autoplay delay setting')
  panel = await openSettings(entry)
  const delayInput = [...panel.querySelectorAll('.oe-carousel-block__field')]
    .find(label => label.textContent?.includes('Autoplay delay'))?.querySelector('input')
  assert(delayInput instanceof HTMLInputElement, 'autoplay delay setting is missing')
  delayInput.value = '4500'
  delayInput.dispatchEvent(new Event('change', { bubbles: true }))
  await tick()
  assert(entry.editor.save().blocks[0].data.options.autoplayDelay === 4500, 'autoplay delay setting did not persist')

  phase('editor: aspect ratio setting')
  panel = await openSettings(entry)
  const aspectInput = [...panel.querySelectorAll('.oe-carousel-block__field')]
    .find(label => label.textContent?.includes('Aspect ratio'))?.querySelector('input')
  assert(aspectInput instanceof HTMLInputElement, 'aspect ratio setting is missing')
  aspectInput.value = '4 / 3'
  aspectInput.dispatchEvent(new Event('change', { bubbles: true }))
  await tick()
  assert(entry.editor.save().blocks[0].data.options.aspectRatio === '4 / 3', 'aspect ratio setting did not persist')

  phase('editor: slide reorder')
  const position = panel.querySelector('select[name="slidePosition"]')
  assert(position instanceof HTMLSelectElement, 'slide position control is missing')
  position.value = '2'
  position.dispatchEvent(new Event('change', { bubbles: true }))
  await tick()
  assert(entry.editor.save().blocks[0].data.slides[0].id !== 'first', 'slide reorder failed')

  phase('editor: slide removal')
  const remove = entry.element.querySelector('[aria-label="Delete slide"]')
  assert(remove instanceof HTMLButtonElement, 'remove slide control is missing')
  const countBeforeRemove = entry.editor.save().blocks[0].data.slides.length
  remove.click()
  await tick()
  assert(entry.editor.save().blocks[0].data.slides.length === countBeforeRemove - 1, 'slide removal failed')

  phase('editor: upload control and teardown')
  const add = buttonByText(entry.element, '.oe-carousel-block__action-btn', 'Add')
  assert(add instanceof HTMLButtonElement, 'carousel Add control is missing')
  add.click()
  const upload = buttonByText(entry.element, '.oe-carousel-block__action-btn', 'Upload')
  assert(upload instanceof HTMLButtonElement && upload.checkVisibility(), 'carousel Add did not expose its upload source')
  const originalInputClick = HTMLInputElement.prototype.click
  HTMLInputElement.prototype.click = function () {}
  try {
    upload.click()
  } finally {
    HTMLInputElement.prototype.click = originalInputClick
  }
  assert(document.body.querySelector('input[type="file"]'), 'carousel upload did not create a temporary file input')
  entry.editor.destroy()
  entry.holder.remove()
  assert(!document.body.querySelector('input[type="file"]'), 'destroying carousel leaked a temporary file input')

  phase('editor: pending upload cancellation')
  let resolveUpload
  let lateCommits = 0
  const pending = mount({
    uploadFile: () => new Promise(resolve => { resolveUpload = resolve }),
  })
  pending.editor.on('transaction:committed', () => { lateCommits++ })
  const transfer = new DataTransfer()
  transfer.items.add(new File(['x'], 'x.png', { type: 'image/png' }))
  pending.element.dispatchEvent(new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer: transfer }))
  await tick()
  const beforeDestroy = lateCommits
  pending.editor.destroy()
  pending.holder.remove()
  resolveUpload({ url: pixel })
  await tick()
  assert(lateCommits === beforeDestroy, 'upload callback mutated a destroyed carousel block')

  phase('editor: unsupported drop')
  let unsupportedUploads = 0
  const unsupported = mount({
    async uploadFile() {
      unsupportedUploads++
      return { url: pixel }
    },
  })
  const unsupportedTransfer = new DataTransfer()
  unsupportedTransfer.items.add(new File(['plain text'], 'notes.txt', { type: 'text/plain' }))
  unsupported.element.dispatchEvent(new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer: unsupportedTransfer }))
  await tick()
  assert(unsupportedUploads === 0, 'dropzone sent unsupported file to uploadFile')
  assert(unsupported.editor.save().blocks[0].data.slides.length === 0, 'unsupported file became a slide')
  unsupported.editor.destroy()
  unsupported.holder.remove()

  phase('editor: extension fallback')
  const extensionFallback = mount({
    async uploadFile() {
      return { url: pixel }
    },
  })
  const extensionTransfer = new DataTransfer()
  extensionTransfer.items.add(new File(['video'], 'clip.mp4'))
  extensionFallback.element.dispatchEvent(new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer: extensionTransfer }))
  await tick()
  assert(extensionFallback.editor.save().blocks[0].data.slides[0]?.type === 'video', 'extension-only video was classified as image')
  extensionFallback.editor.destroy()
  extensionFallback.holder.remove()

  phase('editor: empty carousel source')
  let emptyCommits = 0
  const empty = mount({
    actions: [{
      label: 'Library',
      async handler() {
        let captured = false
        return [{
          get id() {
            if (captured) throw new Error('Slide identity was already supplied')
            captured = true
            return 'empty-library'
          },
          type: 'image', src: pixel, alt: 'Library',
        }]
      },
    }],
  })
  empty.editor.on('transaction:committed', () => { emptyCommits++ })
  const emptyLibrary = buttonByText(empty.element, 'button', 'Library')
  assert(emptyLibrary instanceof HTMLButtonElement, 'custom source is missing from empty carousel')
  emptyLibrary.click()
  await tick()
  assert(emptyCommits === 1 && empty.editor.save().blocks[0].data.slides.length === 1, 'empty source did not create one canonical transaction')
  assert(empty.editor.save().blocks[0].data.slides[0].id === 'empty-library', 'source slide identity was lost')
  empty.editor.destroy()
  empty.holder.remove()

  phase('editor: read-only projection')
  const readOnly = mount({}, saved, true)
  assert(readOnly.element.querySelector('.oe-carousel-block__stage'), 'read-only carousel did not render its stage')
  assert(!readOnly.element.querySelector('.oe-carousel-block__actions'), 'read-only carousel exposed editing controls')
  readOnly.editor.destroy()
  readOnly.holder.remove()

  phase('renderer: main document mount')
  const renderer = new EditorRenderer({ blockTypes: ['carousel'] })
  const container = document.createElement('div')
  sandbox.appendChild(container)
  renderer.renderTo({ version: '2.0.0', blocks: [{ id: 'carousel', type: 'carousel', dataVersion: 1, data: saved }] }, container)
  assert(container.querySelector('.carousel'), 'carousel renderer did not mount external instance')
  const renderedViewport = container.querySelector('.carousel__viewport')
  const renderedImage = container.querySelector('.editor-carousel-block__slide img')
  assert(renderedViewport instanceof HTMLElement && renderedImage instanceof HTMLImageElement, 'carousel renderer image is missing')
  await waitFor(() => {
    const viewportWidth = renderedViewport.getBoundingClientRect().width
    const imageWidth = renderedImage.getBoundingClientRect().width
    return imageWidth > 0 && Math.abs(viewportWidth - imageWidth) < 1
  }, 'carousel renderer image did not settle to available width')
  assert(getComputedStyle(renderedImage).maxHeight === 'none', 'carousel renderer still clamps image height')
  assert(!container.querySelector('script'), 'carousel renderer mounted unsafe HTML')
  phase('renderer: main document teardown')
  renderer.destroy(container)
  renderer.destroy()
  assert(container.childNodes.length === 0, 'carousel renderer leaked DOM on destroy')
  container.remove()
  phase('renderer: initial foreign document test')
  await renderAcrossDocuments()
  phase('renderer: Trusted Types setup')
  await renderWithTrustedTypes()
  phase('renderer: authored vertical layout')
  await renderAuthoredLayout()
  phase('renderer: lazy HTML and caption')
  await renderLazyCaption()
  phase('renderer: application preset')
  await renderApplicationPreset()
  phase('editor: sibling teardown')
  await verifySiblingTeardown()

  return {
    operations: [
      'custom source', 'filled URL/HTML source', 'model-first settings', 'source replacement',
      'reorder', 'remove', 'read-only', 'upload abort', 'drop validation', 'extension fallback', 'renderer',
      'renderer document changes', 'Trusted Types renderer', 'authored renderer settings', 'lazy slide ownership',
      'application runtime preset', 'sibling teardown', 'editor autoplay focus and terminal slide',
    ],
    mutations,
  }
}

errors.observe(window, 'main document')
let summary, failure
try {
  phase('renderer: reject claimed root')
  rejectClaimedCarouselRoot()
  phase('renderer: reject retired constructor result')
  rejectRetiredCarouselConstruction()
  summary = await run()
} catch (error) {
  failure = describeBrowserError(error)
} finally {
  // Retain observers through final layout and error delivery, including
  // teardown. Do not retry the operation or cancel any reported error.
  phase('final layout and cleanup')
  await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))
  await tick()
  const browserErrors = errors.snapshot()
  errors.dispose()
  const passed = !failure && browserErrors.length === 0
  document.querySelector('#result').textContent = passed
    ? JSON.stringify({ ...summary, browserErrors })
    : JSON.stringify({ failure: failure ?? null, browserErrors, summary: summary ?? null }, null, 2)
  document.body.dataset.status = passed ? 'pass' : 'fail'
}
