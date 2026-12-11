import test from 'node:test'
import assert from 'node:assert/strict'

import { normalizeCarouselAspectRatio } from './carouselData.js'
import { carouselDataSchema } from './blockSchemas/carousel.js'

test('Carousel data keeps positive autoplay delays within the supported timer range', () => {
  const data = (autoplayDelay) => ({ slides: [], options: { autoplay: true, autoplayDelay } })
  assert.equal(carouselDataSchema.encode(data(0.5)).data.options.autoplayDelay, 1)
  assert.equal(carouselDataSchema.encode(data(2 ** 31)).data.options.autoplayDelay, 2 ** 31 - 1)
  assert.equal(carouselDataSchema.encode(data(2300)).data.options.autoplayDelay, 2300)
})

const options = {
  loop: true, autoplay: false, autoplayDelay: 3000,
  navigation: true, pagination: true, thumbnails: false,
}

test('Carousel wire data accepts its media variants and requires valid media sources', () => {
  const slides = [
    { id: 'image', type: 'image', src: '/image.jpg', alt: '', caption: '' },
    { id: 'video', type: 'video', src: '/video.mp4', poster: '/poster.jpg', alt: '', caption: '' },
    { id: 'html', type: 'html', html: '', caption: '' },
  ]
  const encoded = carouselDataSchema.encode({ slides, options: { ...options, aspectRatio: '16 / 9' } })
  assert.deepEqual(carouselDataSchema.decode(encoded).data.slides, slides)
  assert.equal(encoded.data.options.aspectRatio, '16 / 9')
  const [image, video] = slides
  for (const [slide, src] of [[image, ' /image.jpg'], [image, 'javascript:x'], [image, ''], [video, '']]) {
    assert.throws(
      () => carouselDataSchema.encode({ slides: [{ ...slide, src }], options }),
      { name: 'TypeError', message: /URL value is not canonical for policy "media"/ },
    )
  }
})

test('carousel aspect ratio normalization rejects zero and malformed components', () => {
  assert.equal(normalizeCarouselAspectRatio(' auto '), 'auto')
  assert.equal(normalizeCarouselAspectRatio('16 / 9'), '16 / 9')
  assert.equal(normalizeCarouselAspectRatio('0 / 9'), undefined)
  assert.equal(normalizeCarouselAspectRatio('16 / 0'), undefined)
  assert.equal(normalizeCarouselAspectRatio('Infinity / 9'), undefined)
})

test('Carousel v1 persists authored controls, responsive options and slide metadata through rich-text mapping', () => {
  const settings = {
    slidesPerView: 1.25, slidesPerScroll: 'auto', orientation: 'vertical', viewportHeight: 420,
    gap: 12, transitionDuration: 0, startIndex: 2, ariaLabel: 'Photo carousel',
    transition: { kind: 'surface-page-turn', name: 'Page turn', commitAt: 0.6, perspective: 900 },
    breakpoints: { 640: { loop: true, gap: 20 }, 900: { slidesPerView: 1, layout: 'expand', expandVisible: 2.5, expandPeek: 25, expandRatio: 2 } },
    runtimePreset: 'application-carousel',
    plugins: {
      arrows: { hideOnIdle: true, hideOnEdge: false },
      dots: { clickable: false },
      thumbnails: { width: 64, height: 48, position: 'right' },
      keyboard: false,
      swipe: { threshold: 25, resistance: 0.2, mouse: false },
      autoplay: { pauseOnHover: false, pauseOnInteraction: false, pauseOnFocus: true },
      autoScroll: { speed: 22, direction: 'backward', autoStart: false, pauseOnHover: true, pauseOnFocus: false, pauseOnInteraction: true, respectReducedMotion: true },
      controls: { progress: false, playPause: true, counter: true, position: 'overlay', labels: { play: 'Play', counter: 'Pictures' } },
      lazyLoad: { rootMargin: '10px 5%', threshold: 0.3, preload: 2 },
      parallax: { factor: -0.5 },
      focusEffect: { scale: 0.8, opacity: 0.6, offset: -3, selector: 'img', name: 'photo-focus' },
    },
  }
  const slide = { id: 'hero', type: 'image', src: '/hero.jpg', caption: 'Caption',
    lazy: false, thumb: '/hero-small.jpg', meta: { priority: 2, badges: ['intro', null], nested: { owned: true } } }
  const encoded = carouselDataSchema.encode({ slides: [slide], options: settings })
  assert.equal(encoded.dataVersion, 1)
  assert.deepEqual(encoded.data.options, { ...carouselDataSchema.createDefault().options, ...settings })
  assert.deepEqual(encoded.data.slides, [{ alt: '', ...slide }])
  const decoded = carouselDataSchema.decode(JSON.parse(JSON.stringify(encoded)))
  assert.deepEqual(decoded, encoded)
  const mapped = carouselDataSchema.mapRichText(encoded.data, (caption, key) => {
    assert.equal(key, 'slide:hero:caption')
    return `<strong>${caption}</strong>`
  })
  assert.deepEqual(mapped.options, encoded.data.options)
  assert.deepEqual(mapped.slides[0], { ...encoded.data.slides[0], caption: '<strong>Caption</strong>' })
  slide.meta.priority = 12
  assert.equal(mapped.slides[0].meta.priority, 2)
})

test('Carousel v1 decodes existing defaults, keeps extension names and retains opt-in empty options', () => {
  assert.deepEqual(carouselDataSchema.decode({ dataVersion: 1, data: { slides: [], options } }).data,
    { slides: [], options })
  const configured = carouselDataSchema.encode({ slides: [], options: {
    runtimePreset: 'future-extension',
    transition: { kind: 'surface-crossfade' },
    plugins: { keyboard: {}, swipe: false, autoScroll: {}, controls: {}, lazyLoad: {}, parallax: {}, focusEffect: {} },
  } }).data.options
  assert.deepEqual(configured, { ...carouselDataSchema.createDefault().options,
    runtimePreset: 'future-extension',
    transition: { kind: 'surface-crossfade' },
    plugins: { keyboard: {}, swipe: false, autoScroll: {}, controls: {}, lazyLoad: {}, parallax: {}, focusEffect: {} },
  })
})

test('Carousel validates the base and each cumulative breakpoint using upstream constraints', () => {
  const encode = options => carouselDataSchema.encode({ slides: [], options })
  assert.throws(() => encode({ layout: 'expand', transition: 'fade' }), /fade/i)
  assert.throws(() => encode({ layout: 'expand', slidesPerView: 2 }), /expand/i)
  assert.throws(() => encode({ breakpoints: { 1000: { layout: 'expand' }, 600: { slidesPerView: 2 } } }), /expand/i)
  assert.throws(() => encode({ transition: 'fade', breakpoints: { 700: { layout: 'expand' } } }), /fade/i)
  assert.throws(() => encode({ breakpoints: { 700: { startIndex: 1 } } }), /startIndex/i)
  assert.throws(() => encode({ breakpoints: { 700: { plugins: {} } } }), /plugins/i)
  assert.throws(() => encode({ breakpoints: { '700.0': {} } }), /breakpoint/i)
  assert.doesNotThrow(() => encode({ breakpoints: { 1000: { layout: 'expand', slidesPerView: 1 }, 600: { slidesPerView: 2 } } }))
  assert.doesNotThrow(() => encode({ layout: 'standard', transition: 'fade', slidesPerView: 2 }))
})

test('Carousel bounds actual loop copies and leaves finite views without copies available', () => {
  const slides = count => Array.from({ length: count }, (_, index) => ({
    id: `slide-${index}`, type: 'image', src: '/item.jpg',
  }))
  const encode = (count, options) => carouselDataSchema.encode({ slides: slides(count), options })
  assert.doesNotThrow(() => encode(130, { loop: true, slidesPerView: 129 }))
  assert.doesNotThrow(() => encode(1, { slidesPerView: 1000 }))
  assert.doesNotThrow(() => encode(0, { loop: true, slidesPerView: 1000 }))
  assert.throws(() => encode(1, { loop: true, slidesPerView: 129 }), /copies/i)
  assert.throws(() => encode(43, { loop: true, slidesPerView: 128 }), /copies/i)
  assert.throws(() => encode(1, { loop: true, layout: 'expand', expandVisible: 129 }), /copies/i)
  assert.throws(() => encode(1, { slidesPerView: 1000, breakpoints: { 700: { loop: true } } }), /copies/i)
  assert.doesNotThrow(() => encode(1, { loop: true, slidesPerView: 128 }))
})

test('Carousel enforces portable transition and plugin options and excludes simultaneous playback engines', () => {
  const encode = options => carouselDataSchema.encode({ slides: [], options })
  for (const transition of [
    'slide', 'fade', 'stairs', 'stairs-horizontal', 'pixel', 'curtain', 'diamond-wipe',
    'directional-wipe', 'clock-wipe', 'aperture-wipe', 'polka-dots', 'grid-flip', 'doorway', 'water-drop',
  ]) {
    assert.equal(encode({ transition }).data.options.transition, transition)
  }
  assert.throws(() => encode({ autoplay: true, plugins: { autoScroll: { autoStart: false } } }), /autoplay.*autoScroll/i)
  assert.throws(() => encode({ transition: 'surface-page-turn' }), /transition/i)
  assert.throws(() => encode({ transition: { kind: 'surface-crossfade', perspective: 200 } }), /perspective/i)
  assert.throws(() => encode({ transition: { kind: 'surface-page-turn', perspective: 0 } }), /perspective/i)
  assert.throws(() => encode({ transition: { kind: 'surface-crossfade', commitAt: 2 } }), /commitAt/i)
  assert.throws(() => encode({ runtimePreset: '' }), /runtimePreset/i)
  assert.throws(() => encode({ startIndex: 3.5 }), /startIndex/i)
  assert.throws(() => encode({ plugins: { autoplay: { interval: 500 } } }), /interval/i)
  assert.throws(() => encode({ plugins: { swipe: { resistance: 2 } } }), /resistance/i)
  assert.throws(() => encode({ plugins: { keyboard: true } }), /keyboard/i)
  assert.throws(() => encode({ plugins: { thumbnails: { width: 0 } } }), /width/i)
  assert.throws(() => encode({ plugins: { lazyLoad: { rootMargin: 'unknown' } } }), /rootMargin/i)
  assert.throws(() => encode({ plugins: { controls: { labels: { play: '' } } } }), /play/i)
  assert.throws(() => encode({ plugins: { controls: { formatCounter: () => '1 / 2' } } }), /formatCounter/i)
})

test('Carousel lazy load accepts finite CSS margin lengths, including exponent notation', () => {
  const encode = rootMargin => carouselDataSchema.encode({
    slides: [],
    options: { plugins: { lazyLoad: { rootMargin } } },
  }).data.options.plugins.lazyLoad.rootMargin
  for (const margin of ['1e2px', ' -0.5%\t+8PX\r\n3px ']) assert.equal(encode(margin), margin)
  for (const margin of ['10px\u00a03px', '1e1000px', '0', '1px 2px 3px 4px 5px']) {
    assert.throws(() => encode(margin), /rootMargin/i)
  }
})

test('Carousel slide metadata uses canonical objects and optional typed media thumbnails', () => {
  const encode = extra => carouselDataSchema.encode({
    slides: [{ id: 'photo', type: 'image', src: '/photo.jpg', ...extra }],
  })
  assert.throws(() => encode({ thumb: '/photo.jpg ' }), /canonical/i)
  assert.throws(() => encode({ lazy: 1 }), /lazy/i)
  assert.throws(() => encode({ meta: [] }), /meta/i)
  assert.throws(() => encode({ meta: { value: () => 1 } }), /meta/i)
  assert.deepEqual(encode({ thumb: '/thumb.jpg', lazy: true, meta: {} }).data.slides[0], {
    id: 'photo', type: 'image', src: '/photo.jpg', alt: '', caption: '', thumb: '/thumb.jpg', lazy: true, meta: {},
  })
})
