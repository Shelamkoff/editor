import { waitForEmbeddedDocument } from '../embedded-html-helpers.js'
import { createCarouselPlugin } from '../../../plugins/carousel/index.js'
import { test, assert, equal, pause, make, blockElement } from './harness.js'

const pixel = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGPwKZz9HwAEvQJYppltbwAAAABJRU5ErkJggg=='

async function waitFor(read, message) {
  const deadline = performance.now() + 3000
  let value
  while (!(value = read())) {
    assert(performance.now() < deadline, message)
    await pause(10)
  }
  return value
}

test('Carousel Playback Preview renders the runtime and retires replaced or closed slides', async () => {
  const { mountCarouselPreview } = await import('../../../plugins/carousel/preview.js')
  const container = document.createElement('section')
  container.style.width = '600px'
  document.body.append(container)
  const lifetime = new AbortController()
  const data = {
    slides: [
      { id: 'image', type: 'image', src: pixel, caption: '<b><span class="preview-emphasis">Rich</span></b> &lt;b&gt;literal&lt;/b&gt;' },
      { id: 'html', type: 'html', html: '<p id="proof">Content slide</p>' },
    ],
    options: { loop: false, navigation: true, pagination: true, thumbnails: false, autoplay: false, autoplayDelay: 3000 },
  }
  const before = structuredClone(data)
  const existingStyles = new Set(document.querySelectorAll('link[data-oe-style]'))
  const existingSheets = new Set(document.adoptedStyleSheets)
  let preview
  try {
    preview = mountCarouselPreview({ container, data, context: {
      ownerDocument: document, signal: lifetime.signal,
      contentStyles: ['#proof { font-size: 29px; } .preview-emphasis { letter-spacing: 5px; }'],
      t: (key, fallback) => key === 'next' ? 'Next preview slide' : fallback,
    } })
    const styles = [...document.querySelectorAll('link[data-oe-style]')].filter(link => !existingStyles.has(link))
    assert(styles.length > 0, 'Opening Playback Preview did not acquire renderer styles')
    const first = container.firstElementChild
    const caption = first.querySelector('figcaption')
    equal(caption.textContent, 'Rich <b>literal</b>')
    equal(caption.querySelector('b').textContent, 'Rich')
    assert(!caption.isContentEditable, 'Playback Preview exposes an editable caption')
    equal(getComputedStyle(caption.querySelector('span')).letterSpacing, '5px', 'Application content CSS did not reach the read-only caption')
    const frame = first.querySelector('iframe')
    const child = await waitForEmbeddedDocument(frame)
    equal(child.defaultView.getComputedStyle(child.querySelector('#proof')).fontSize, '29px')

    const next = first.querySelector('.carousel__arrow--next')
    equal(next.getAttribute('aria-label'), 'Next preview slide')
    next.click()
    await waitFor(() => first.querySelectorAll('.carousel__dot')[1]?.getAttribute('aria-current') === 'page',
      'The live Carousel next control did not navigate')
    equal(data, before, 'Playback changed the staged input')

    preview.update({ ...data, slides: [data.slides[0]], options: { ...data.options, navigation: false } })
    assert(!first.isConnected && !frame.isConnected, 'The replaced preview left its old DOM or HTML slide connected')
    assert(!first.querySelector('.carousel'), 'The old Carousel instance still owns its controls')
    equal(container.querySelectorAll('figcaption').length, 1)
    assert(!container.querySelector('.carousel__arrow--next'), 'Draft settings did not reach the playback renderer')

    lifetime.abort()
    equal(container.childElementCount, 0)
    assert(styles.every(link => !link.isConnected), 'Closing Playback Preview retained its stylesheet leases')
    assert(document.adoptedStyleSheets.every(sheet => existingSheets.has(sheet)), 'Closing Playback Preview retained its content CSS')
    preview.update(data)
    equal(container.childElementCount, 0, 'An update reopened a closed preview')
  } finally {
    preview?.destroy()
    container.remove()
  }
})

for (const disabled of ['editor', 'plugin']) test(`Carousel Playback Preview respects automatic styles disabled on the ${disabled}`, async () => {
  const plugin = createCarouselPlugin({ injectStyles: disabled !== 'plugin' })
  const data = {
    ...plugin.schema.createDefault(),
    slides: [{ id: 'image', type: 'image', src: pixel, caption: '<b>Caption</b>' }],
  }
  const editor = make([{ id: 'carousel', type: plugin.type, dataVersion: plugin.schema.currentVersion, data }], {
    plugins: [plugin], injectStyles: disabled !== 'editor',
  })
  const wrapper = blockElement(editor, 'carousel')
  const settings = wrapper.querySelector('.oe-carousel-block__dropdown > button')
  settings.click()
  const advanced = await waitFor(() => wrapper.querySelector('.oe-carousel-block__advanced > summary'), 'Advanced Carousel settings did not mount')
  advanced.click()
  const toggle = await waitFor(() => wrapper.querySelector('button[name="previewSettings"]'), 'Playback Preview button did not mount')
  const styles = new Set(document.querySelectorAll('link[data-oe-style]'))
  const before = editor.save().blocks
  toggle.click()
  const output = await waitFor(() => wrapper.querySelector('.oe-carousel-block__preview .editor-carousel-block'), 'Playback Preview did not mount with manual styles')
  equal(output.querySelector('figcaption').textContent, 'Caption')
  const currentStyles = [...document.querySelectorAll('link[data-oe-style]')]
  assert(currentStyles.length === styles.size && currentStyles.every(link => styles.has(link)),
    'Opening Playback Preview created an automatic style link in manual CSS mode')
  const caption = wrapper.querySelector('.oe-carousel-block__caption')
  const orientation = wrapper.querySelector('select[name="orientation"]')
  orientation.value = 'vertical'
  orientation.dispatchEvent(new Event('change', { bubbles: true }))
  const updated = wrapper.querySelector('.oe-carousel-block__preview .editor-carousel-block')
  assert(updated.querySelector('.carousel--vertical'), 'The settings draft did not update the actual playback layout')
  assert(!output.isConnected && wrapper.querySelector('.oe-carousel-block__caption') === caption,
    'Updating the preview retained its obsolete player or replaced the author caption')
  equal(editor.save().blocks, before)
  equal(editor.canUndo, false)
  editor.setReadOnly(true)
  assert(!updated.isConnected, 'Changing to read-only mode retained the authoring Playback Preview')
  equal(wrapper.querySelector('.oe-carousel-block__caption').textContent, 'Caption')
})
