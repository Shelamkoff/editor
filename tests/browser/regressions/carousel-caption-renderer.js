import { EditorRenderer } from '../../../renderer/index.js'
import carouselCssUrl from '@shelamkoff/carousel/styles.css?url'
import { test, assert, equal } from './harness.js'
import { waitForStyles } from '../native-input-helpers.js'
import { carouselCaptionDocument, assertCarouselCaptions } from './carousel-caption-fixture.js'

test('Carousel captions render authored marks while decoding literal entities exactly once', async () => {
  const data = carouselCaptionDocument([
    '<b>Rich</b> Literal &lt;b&gt;name&lt;/b&gt; &amp; &amp;lt;twice&amp;gt; {{literal}}',
    'Independent &lt;script&gt;literal&lt;/script&gt;',
  ])
  await assertCarouselCaptions(data, ['Rich Literal <b>name</b> & &lt;twice&gt; {{literal}}', 'Independent <script>literal</script>'], captions => {
    equal([...captions[0].querySelectorAll('b')].map(element => element.textContent), ['Rich'])
    equal(captions[0].querySelectorAll('[data-inline-plugin]').length, 0)
    equal(captions[1].querySelectorAll('script').length, 0)
  })
})

test('Carousel captions render actual Mention and Color sidecars inside author formatting', async () => {
  const data = carouselCaptionDocument(['<b>Alpha</b> <i>{{mention}}</i> <s>{{swatch}}</s> tail', 'Untouched sibling'], {
    mention: { type: 'mention', dataVersion: 1, data: { id: 'ada', name: 'Ada <&>' } },
    swatch: { type: 'color', dataVersion: 1, data: { value: '#123456' } },
  })
  await assertCarouselCaptions(data, ['Alpha @Ada <&> #123456 tail', 'Untouched sibling'], captions => {
    equal(captions[0].querySelector('i [data-inline-plugin="mention"]')?.textContent, '@Ada <&>')
    equal(captions[0].querySelector('s [data-inline-plugin="color"]')?.textContent, '#123456')
    equal(captions[1].querySelectorAll('[data-inline-plugin]').length, 0)
  })
})

test('Carousel rendered controls are themed and reachable in a narrow mixed-media carousel', async () => {
  const holder = document.createElement('section')
  holder.style.width = '288px'
  document.body.append(holder)
  const renderer = new EditorRenderer({ classPrefix: 'article', blockTypes: ['carousel'], injectStyles: false })
  const links = [
    new URL('../../../renderer/styles/base.css', import.meta.url),
    new URL('../../../renderer/renderers/carousel/styles.css', import.meta.url),
    new URL(carouselCssUrl, import.meta.url),
  ].map(url => {
    const link = document.createElement('link')
    link.rel = 'stylesheet'
    link.href = url.href
    return document.head.appendChild(link)
  })
  const data = carouselCaptionDocument(Array.from({ length: 14 }, (_, index) => `Slide ${index + 1}`))
  const carousel = data.blocks[0].data
  carousel.slides[1] = { id: 'slide-1', type: 'video', src: new URL('../carousel-roundtrip-16x16.webm', import.meta.url).href, alt: 'Video' }
  carousel.slides[2] = { id: 'slide-2', type: 'html', html: '<p>HTML slide</p>' }
  Object.assign(carousel.options, {
    thumbnails: true, autoplay: true, autoplayDelay: 30_000,
    transitionDuration: 0, plugins: { controls: { progress: 'bar' } },
  })
  const before = structuredClone(data)

  try {
    renderer.renderTo(data, holder)
    const article = holder.querySelector('.article-content')
    article.style.setProperty('--er-surface-hover', '#343434')
    article.style.setProperty('--er-text-1', '#f0f0f0')
    article.style.setProperty('--er-focus-ring', '#6d9afb')
    await waitForStyles(document)

    const root = holder.querySelector('.article-carousel-block')
    const next = root.querySelector('.carousel__arrow--next')
    const glyph = next.querySelector('.carousel__arrow-icon')
    const play = root.querySelector('.carousel__play-pause')
    const initialDots = [...root.querySelectorAll('.carousel__dot')]
    const thumbnails = root.getElementsByClassName('carousel__thumb')
    // The stylesheets can arrive after the connected controls' first paint.
    // Wait for their actual finite color transitions, not a guessed delay or
    // disabled animation. The settled theme must still match exactly.
    const initialColors = [getComputedStyle(next).backgroundColor, getComputedStyle(next).color]
    await new Promise(requestAnimationFrame)
    const transitions = next.getAnimations().filter(animation =>
      ['background', 'background-color', 'color'].includes(animation.transitionProperty))
    await Promise.all(transitions.map(animation => animation.finished.catch(error => {
      if (error?.name !== 'AbortError') throw error
    })))
    await new Promise(requestAnimationFrame)
    const observed = ' (initial colors: ' + JSON.stringify(initialColors)
      + ', transitions: ' + JSON.stringify(transitions.map(animation => animation.transitionProperty)) + ')'
    equal(getComputedStyle(next).backgroundColor, 'rgb(52, 52, 52)', 'Arrow did not use the renderer control surface' + observed)
    equal(getComputedStyle(next).color, 'rgb(240, 240, 240)', 'Arrow did not use the renderer foreground' + observed)
    equal(next.getBoundingClientRect().width, 40)
    equal(glyph.getBoundingClientRect().width, 18)
    equal(play.getBoundingClientRect().width, 40)
    // Carousel reconciles pagination on resize. Measure the live controls,
    // not a detached snapshot taken before the stylesheet transitions settled.
    const dots = [...root.querySelectorAll('.carousel__dot')]
    const dimensions = dots.map(dot => {
      const { width, height, top } = dot.getBoundingClientRect()
      return { width, height, top, connected: dot.isConnected }
    })
    const retired = initialDots.filter(dot => !root.contains(dot)).length
    equal(dots.length, carousel.slides.length, 'Pagination lost slide targets')
    assert(dimensions.every(dot => dot.connected && dot.width >= 24 && dot.height >= 24),
      'Pagination has undersized targets: ' + JSON.stringify({ retired, dimensions }))
    assert(thumbnails.length === carousel.slides.length, 'Thumbnails lost slide targets')
    assert(new Set(dots.map(dot => dot.getBoundingClientRect().top)).size > 1, 'Pagination did not wrap at a narrow width')
    assert(root.scrollWidth <= root.clientWidth + 1, 'Controls overflow the rendered carousel')
    const viewport = root.querySelector('.carousel__viewport').getBoundingClientRect()
    assert(Math.abs(viewport.height - viewport.width * 9 / 16) < 1, 'Navigation changed the fixed ratio of the media viewport')
    const controls = [...root.querySelectorAll('.carousel__dots, .carousel__thumbnails, .carousel__controls')]
    const bottom = root.getBoundingClientRect().bottom
    assert(controls.every(group => group.getBoundingClientRect().bottom <= bottom + 1), 'Controls extend into the next block')
    assert(!['none', 'normal'].includes(getComputedStyle(thumbnails[1], '::before').content), 'Video thumbnail has no visible fallback')
    assert(!['none', 'normal'].includes(getComputedStyle(thumbnails[2], '::before').content), 'HTML thumbnail has no visible fallback')

    const activePage = () => root.querySelector('.carousel__dot[aria-current="page"]')?.getAttribute('aria-label')
    next.click()
    await new Promise(resolve => requestAnimationFrame(resolve))
    equal(activePage(), 'Go to page 2')
    thumbnails[2].click()
    await new Promise(resolve => requestAnimationFrame(resolve))
    equal(activePage(), 'Go to page 3')
    equal(thumbnails[2].getAttribute('aria-label'), 'Go to slide 3')
    equal(data, before)
  } finally {
    renderer.destroy()
    for (const link of links) link.remove()
    holder.remove()
  }
})
