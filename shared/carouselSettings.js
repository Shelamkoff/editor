// @ts-check
import { normalizeCarouselAspectRatio } from './carouselData.js'
import { isRecord } from './blockSchemas/helpers.js'

/** @typedef {(value: unknown, label: string) => unknown} OptionReader */
/** @typedef {Record<string, OptionReader>} OptionReaders */
/** @typedef {import('./blockDataTypes.js').CarouselResponsiveSettings} ResponsiveSettings */
/** @typedef {import('./blockDataTypes.js').CarouselPluginSettings} PluginSettings */

/** @param {(value: unknown) => boolean} accepts @returns {OptionReader} */
function checked(accepts) {
  return (value, label) => {
    if (!accepts(value)) throw new TypeError('Invalid Carousel ' + label)
    return value
  }
}

/** @param {unknown[]} values */
const oneOf = (...values) => checked(value => values.includes(value))
const finite = /** @type {(value: unknown) => value is number} */ (Number.isFinite)
const safeInteger = /** @type {(value: unknown) => value is number} */ (Number.isSafeInteger)
/** @param {number} min @param {number} [max] */
const range = (min, max = Infinity) => checked(value => finite(value) && value >= min && value <= max)
const positive = checked(value => finite(value) && value > 0)
const nonNegative = range(0)
const fraction = range(0, 1)
const atLeastOne = range(1)
const number = checked(finite)
const boolean = checked(value => typeof value === 'boolean')
const text = checked(value => typeof value === 'string' && value.trim() !== '')
const safeIndex = checked(value => safeInteger(value) && value >= 0)

/**
 * @param {unknown} source
 * @param {OptionReaders} readers
 * @param {string} label
 * @param {boolean} [ignoreUnknown]
 * @returns {Record<string, unknown>}
 */
function readFields(source, readers, label, ignoreUnknown = false) {
  if (!isRecord(source)) throw new TypeError('Carousel ' + label + ' must be an object')
  if (!ignoreUnknown) {
    for (const key of Object.keys(source)) {
      if (!Object.hasOwn(readers, key)) throw new TypeError('Unknown Carousel ' + label + '.' + key)
    }
  }
  /** @type {Record<string, unknown>} */
  const result = {}
  for (const [key, read] of Object.entries(readers)) {
    if (Object.hasOwn(source, key)) result[key] = read(source[key], label + '.' + key)
  }
  return result
}

/** @param {OptionReaders} readers @param {boolean} [canDisable] @returns {OptionReader} */
const settings = (readers, canDisable = false) => (source, label) =>
  canDisable && source === false ? false : readFields(source, readers, label)

const namedTransition = oneOf(
  'slide', 'fade', 'stairs', 'stairs-horizontal', 'pixel', 'curtain', 'diamond-wipe',
  'directional-wipe', 'clock-wipe', 'aperture-wipe', 'polka-dots', 'grid-flip', 'doorway', 'water-drop',
)
const surfaceFields = {
  kind: text,
  name: text,
  commitAt: fraction,
}
const pageTurnFields = { ...surfaceFields, perspective: positive }

/** @type {OptionReader} */
const transition = (source, label) => {
  if (!isRecord(source)) return namedTransition(source, label)
  if (source.kind === 'surface-crossfade') return readFields(source, surfaceFields, label)
  if (source.kind === 'surface-page-turn') return readFields(source, pageTurnFields, label)
  throw new TypeError('Invalid Carousel ' + label + '.kind')
}

const coreFields = {
  slidesPerView: positive,
  slidesPerScroll: checked(value => value === 'auto' || safeInteger(value) && value > 0),
  orientation: oneOf('horizontal', 'vertical'),
  layout: oneOf('standard', 'expand'),
  expandVisible: atLeastOne,
  expandRatio: atLeastOne,
  expandPeek: nonNegative,
  viewportHeight: positive,
  gap: nonNegative,
  transition,
  transitionDuration: nonNegative,
  ariaLabel: text,
}
const responsiveFields = { ...coreFields, loop: boolean }
const baseFields = { ...coreFields, startIndex: safeIndex, runtimePreset: text }
const pauseOptions = { pauseOnHover: boolean, pauseOnFocus: boolean, pauseOnInteraction: boolean }
const marginLength = /^[+-]?(?:\d*\.)?\d+(?:e[+-]?\d+)?(?:px|%)$/i
const rootMargin = checked(value => {
  const tokens = typeof value === 'string' && value.match(/[^\t\n\f\r ]+/g)
  return !!tokens && tokens.length <= 4
    && tokens.every(token => marginLength.test(token) && Number.isFinite(Number.parseFloat(token)))
})
const pluginFields = {
  arrows: settings({ hideOnEdge: boolean, hideOnIdle: boolean }),
  dots: settings({ clickable: boolean }),
  thumbnails: settings({ width: positive, height: positive, position: oneOf('bottom', 'left', 'right') }),
  keyboard: settings({ scope: oneOf('container', 'document') }, true),
  swipe: settings({ threshold: nonNegative, mouse: boolean, resistance: fraction }, true),
  autoplay: settings(pauseOptions),
  autoScroll: settings({
    speed: positive, direction: oneOf('forward', 'backward'), autoStart: boolean,
    ...pauseOptions, respectReducedMotion: boolean,
  }),
  controls: settings({
    playPause: boolean, progress: oneOf('circle', 'bar', false), counter: boolean,
    position: oneOf('below', 'overlay'),
    labels: settings({ play: text, pause: text, progress: text, counter: text, controls: text }),
  }),
  lazyLoad: settings({ rootMargin, threshold: fraction, preload: safeIndex }),
  parallax: settings({ factor: number }),
  focusEffect: settings({ scale: fraction, opacity: fraction, offset: number, selector: text, name: text }),
}

/** @param {ResponsiveSettings} options @param {number} slideCount */
function validateEffectiveLayout({ layout, slidesPerView = 1, expandVisible = 2.5, loop, transition }, slideCount) {
  if (layout === 'expand' && slidesPerView !== 1) {
    throw new RangeError('Carousel expand layout requires slidesPerView to be 1')
  }
  if (layout === 'expand' && transition === 'fade') {
    throw new RangeError('Carousel fade transition requires the standard layout')
  }
  // Carousel 2 copies whole cycles for short loops. Empty carousels and
  // collections with sufficient originals have no copies to limit.
  const visible = layout === 'expand' ? expandVisible : slidesPerView
  if (loop && slideCount > 0 && slideCount <= Math.ceil(visible)
    && Math.ceil(visible / slideCount) * slideCount > 128) {
    throw new RangeError('Carousel loop layout allows at most 128 decorative slide copies')
  }
}

/** @param {unknown} source @param {ResponsiveSettings} base @param {number} slideCount */
function readBreakpoints(source, base, slideCount) {
  if (!isRecord(source)) throw new TypeError('Carousel breakpoints must be an object')
  /** @type {Record<number, ResponsiveSettings>} */
  const result = {}
  const effective = { ...base }
  for (const [key, value] of Object.entries(source).sort(([left], [right]) => Number(left) - Number(right))) {
    const width = Number(key)
    if (!Number.isFinite(width) || width < 0 || String(width) !== key) {
      throw new RangeError('Carousel breakpoint widths must be canonical non-negative numbers')
    }
    const override = /** @type {ResponsiveSettings} */ (readFields(value, responsiveFields, 'breakpoints.' + key))
    Object.assign(effective, override)
    validateEffectiveLayout(effective, slideCount)
    result[width] = override
  }
  return result
}

/** @param {unknown} input @param {number} slideCount @returns {import('./blockDataTypes.js').CarouselOptions} */
export function normalizeCarouselSettings(input, slideCount) {
  const source = isRecord(input) ? input : {}
  const delay = source.autoplayDelay
  /** @type {import('./blockDataTypes.js').CarouselOptions} */
  const options = {
    loop: source.loop === true,
    autoplay: source.autoplay === true,
    autoplayDelay: finite(delay) && delay > 0
      ? Math.min(2_147_483_647, Math.max(1, Math.floor(delay)))
      : 3000,
    navigation: source.navigation !== false,
    pagination: source.pagination !== false,
    thumbnails: source.thumbnails === true,
  }
  const aspectRatio = normalizeCarouselAspectRatio(source.aspectRatio)
  if (aspectRatio) options.aspectRatio = aspectRatio
  Object.assign(options, readFields(source, baseFields, 'options', true))
  validateEffectiveLayout(options, slideCount)
  if (Object.hasOwn(source, 'breakpoints')) options.breakpoints = readBreakpoints(source.breakpoints, options, slideCount)
  if (Object.hasOwn(source, 'plugins')) {
    options.plugins = /** @type {PluginSettings} */ (readFields(source.plugins, pluginFields, 'plugins'))
  }
  if (options.autoplay && options.plugins?.autoScroll) {
    throw new RangeError('Carousel autoplay and autoScroll cannot be enabled together')
  }
  return options
}
