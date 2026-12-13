// @ts-check
import {
  createArrows, createAutoScroll, createAutoplay, createControls, createDots,
  createFocusEffect, createKeyboard, createLazyLoad, createParallax,
  createSurfaceCrossfade, createSurfacePageTurn, createSwipe, createThumbnails,
} from '@shelamkoff/carousel'
import { cloneEditorData } from '../../../shared/cloneEditorData.js'
import { synchronousResult } from '../../../shared/synchronousResult.js'

/** @typedef {import('../../../shared/blockDataTypes.js').CarouselOptions} DocumentOptions */
/** @typedef {import('@shelamkoff/carousel').CarouselOptions} RuntimeOptions */

const responsiveKeys = /** @type {const} */ ([
  'slidesPerView', 'slidesPerScroll', 'orientation', 'layout', 'expandVisible',
  'expandRatio', 'expandPeek', 'viewportHeight', 'gap', 'transitionDuration', 'ariaLabel', 'loop',
])

/** @param {import('../../../shared/blockDataTypes.js').CarouselTransitionSetting} setting */
function createTransition(setting) {
  if (typeof setting === 'string') return setting
  const { kind, ...options } = setting
  return kind === 'surface-crossfade' ? createSurfaceCrossfade(options) : createSurfacePageTurn(options)
}

/** @param {import('../../../shared/blockDataTypes.js').CarouselResponsiveSettings} settings */
function mapResponsiveSettings(settings) {
  const options = Object.fromEntries(responsiveKeys
    .filter(key => settings[key] !== undefined)
    .map(key => [key, settings[key]]))
  return {
    .../** @type {import('@shelamkoff/carousel').CarouselResponsiveOptions} */ (options),
    ...(settings.transition === undefined ? {} : { transition: createTransition(settings.transition) }),
  }
}

/** Translate persisted settings into fresh Carousel options and plugins.
 * @param {DocumentOptions} settings
 * @param {string} label
 * @param {boolean} lazy
 * @param {(key: string, fallback: string) => string} t
 * @returns {RuntimeOptions}
 */
export function createRuntimeOptions(settings, label, lazy, t) {
  const config = settings.plugins ?? {}
  /** @type {import('@shelamkoff/carousel').CarouselPlugin[]} */
  const plugins = []
  if (config.keyboard !== false) plugins.push(createKeyboard(config.keyboard))
  if (config.swipe !== false) plugins.push(createSwipe({ mouse: true, ...config.swipe }))
  if (settings.navigation) plugins.push(createArrows(config.arrows))
  if (settings.pagination) plugins.push(createDots(config.dots))
  if (settings.thumbnails) plugins.push(createThumbnails(config.thumbnails))
  if (settings.autoplay) plugins.push(createAutoplay({ ...config.autoplay, interval: settings.autoplayDelay }))
  if (config.autoScroll) plugins.push(createAutoScroll(config.autoScroll))
  if (config.controls) {
    /** @type {typeof t} */
    const localized = (key, fallback) => t(key, fallback).trim() || fallback
    plugins.push(createControls({ ...config.controls, labels: {
      play: localized('play', 'Play'),
      pause: localized('pause', 'Pause'),
      progress: localized('progress', 'Autoplay progress'),
      counter: localized('counter', 'Slide position'),
      controls: localized('controls', 'Carousel controls'),
      ...config.controls.labels,
    } }))
  }
  if (lazy) plugins.push(createLazyLoad(config.lazyLoad))
  if (config.parallax) plugins.push(createParallax(config.parallax))
  if (config.focusEffect) plugins.push(createFocusEffect(config.focusEffect))

  return {
    ariaLabel: label,
    ...mapResponsiveSettings(settings),
    ...(settings.startIndex === undefined ? {} : { startIndex: settings.startIndex }),
    ...(settings.breakpoints === undefined ? {} : {
      breakpoints: Object.fromEntries(Object.entries(settings.breakpoints).map(([width, override]) =>
        [width, mapResponsiveSettings(override)])),
    }),
    plugins,
  }
}

/** Apply a host preset while retaining built-in plugins unless it replaces them by name.
 * @param {RuntimeOptions} options
 * @param {import('../../carouselTypes.js').CarouselRuntimePreset | undefined} preset
 * @param {Omit<import('../../carouselTypes.js').CarouselRuntimePresetContext,'plugins'>} context
 * @returns {RuntimeOptions}
 */
export function applyRuntimePreset(options, preset, context) {
  if (!preset) return options
  const { root, ownerDocument, options: settings, slides } = context
  const defaults = options.plugins ?? []
  const overrides = synchronousResult(preset({
    root, ownerDocument,
    ...cloneEditorData({ options: settings, slides }),
    plugins: Object.freeze([...defaults]),
  }))
  if (!overrides || typeof overrides !== 'object' || Array.isArray(overrides)) {
    throw new TypeError('Carousel runtime preset must return an options object')
  }
  const { plugins, ...values } = overrides
  if (plugins === undefined) return { ...options, ...values }
  if (!Array.isArray(plugins)) throw new TypeError('Carousel runtime preset plugins must be an array')
  const names = new Set(plugins.map(plugin => plugin?.name))
  return { ...options, ...values, plugins: [...defaults.filter(plugin => !names.has(plugin.name)), ...plugins] }
}
