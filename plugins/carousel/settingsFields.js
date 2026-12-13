// @ts-check

/**
 * Describe a label for the Carousel settings panel.
 * @param {string} key
 * @param {string} fallback
 * @returns {{key:string,fallback:string}}
 */
export function carouselLabel(key, fallback) {
  return { key, fallback }
}

/** @typedef {ReturnType<typeof carouselLabel>} Label */
/** @typedef {readonly [string | boolean, Label]} Choice */
/** @typedef {{name:string,label:Label,type:string,choices?:Choice[],min?:number,max?:number,step?:number,initial?:boolean|string|number}} Field */

/** @param {string} name @param {Label} label @param {Omit<Field, 'name' | 'label'>} options @returns {Field} */
function field(name, label, options) {
  return { name, label, ...options }
}

/** @param {string} name @param {Label} label @param {Omit<Field, 'name' | 'label' | 'type'>} [options] */
const number = (name, label, options = {}) => field(name, label, { type: 'number', ...options })

/** @param {string} name @param {Label} label @param {boolean} initial */
const check = (name, label, initial) => field(name, label, { type: 'checkbox', initial })

/** @param {string} name @param {Label} label @param {Choice[]} choices @param {string} [initial] */
const choose = (name, label, choices, initial) => field(name, label, { type: 'select', choices, initial })

export const transitionChoices = /** @type {Choice[]} */ ([
  ['slide', carouselLabel('transitionSlide', 'Slide')],
  ['fade', carouselLabel('transitionFade', 'Fade')],
  ['stairs', carouselLabel('transitionStairs', 'Vertical stairs')],
  ['stairs-horizontal', carouselLabel('transitionStairsHorizontal', 'Horizontal stairs')],
  ['pixel', carouselLabel('transitionPixel', 'Pixel')],
  ['curtain', carouselLabel('transitionCurtain', 'Curtain')],
  ['diamond-wipe', carouselLabel('transitionDiamondWipe', 'Diamond wipe')],
  ['directional-wipe', carouselLabel('transitionDirectionalWipe', 'Directional wipe')],
  ['clock-wipe', carouselLabel('transitionClockWipe', 'Clock wipe')],
  ['aperture-wipe', carouselLabel('transitionApertureWipe', 'Aperture wipe')],
  ['polka-dots', carouselLabel('transitionPolkaDots', 'Polka dots')],
  ['grid-flip', carouselLabel('transitionGridFlip', 'Grid flip')],
  ['doorway', carouselLabel('transitionDoorway', 'Doorway')],
  ['water-drop', carouselLabel('transitionWaterDrop', 'Water drop')],
  ['surface-crossfade', carouselLabel('transitionSurfaceCrossfade', 'Slide crossfade')],
  ['surface-page-turn', carouselLabel('transitionSurfacePageTurn', 'Page turn')],
])

export const layoutFields = [
  choose('orientation', carouselLabel('orientation', 'Orientation'), [
    ['horizontal', carouselLabel('horizontal', 'Horizontal')],
    ['vertical', carouselLabel('vertical', 'Vertical')],
  ]),
  choose('layout', carouselLabel('layout', 'Layout'), [
    ['standard', carouselLabel('standard', 'Standard')],
    ['expand', carouselLabel('expand', 'Expanding cards')],
  ]),
  number('slidesPerView', carouselLabel('slidesPerView', 'Slides per view'), { min: 0, initial: 1 }),
  field('slidesPerScroll', carouselLabel('slidesPerScroll', 'Slides per scroll'), { type: 'scroll-step', initial: 1 }),
  number('gap', carouselLabel('gap', 'Gap, px'), { min: 0, initial: 0 }),
  number('viewportHeight', carouselLabel('viewportHeight', 'Vertical height, px'), { min: 0, initial: 400 }),
  number('expandVisible', carouselLabel('expandVisible', 'Visible card equivalents'), { min: 1, initial: 2.5 }),
  number('expandRatio', carouselLabel('expandRatio', 'Active card size ratio'), { min: 1, initial: 2.5 }),
  number('expandPeek', carouselLabel('expandPeek', 'Leading inset, px'), { min: 0, initial: 32 }),
]

export const motionFields = [
  field('transition', carouselLabel('transition', 'Transition'), { type: 'transition', choices: transitionChoices }),
  number('transitionDuration', carouselLabel('transitionDuration', 'Transition duration, ms'), { min: 0, initial: 400 }),
]

export const accessibleName = field('ariaLabel', carouselLabel('ariaLabel', 'Accessible name'), { type: 'text' })
export const startIndex = number('startIndex', carouselLabel('startIndex', 'Starting slide index (zero-based)'), { min: 0, step: 1, initial: 0 })
export const responsiveLoop = choose('loop', carouselLabel('loop', 'Loop'), [
  [true, carouselLabel('optionOn', 'On')],
  [false, carouselLabel('optionOff', 'Off')],
])

export const thumbField = field('thumb', carouselLabel('thumb', 'Thumbnail URL'), { type: 'text' })
export const slideLazyField = choose('lazy', carouselLabel('slideLazy', 'Lazy-load slide'), [
  [true, carouselLabel('optionOn', 'On')],
  [false, carouselLabel('optionOff', 'Off')],
])
export const slideMetadataField = field('meta', carouselLabel('slideMetadata', 'Slide metadata (JSON object)'), { type: 'json' })
export const runtimePresetField = field('runtimePreset', carouselLabel('runtimePreset', 'Runtime preset'), { type: 'text' })

/** @typedef {{name:keyof import('../../shared/blockDataTypes.js').CarouselPluginSettings,label:Label,activation:'always'|'default-on'|'opt-in',fields:Field[]}} PluginFields */

/** @type {PluginFields[]} */
export const navigationPlugins = [
  {
    name: 'arrows', label: carouselLabel('arrowsOptions', 'Arrows'), activation: 'always',
    fields: [
      check('hideOnEdge', carouselLabel('arrowsHideOnEdge', 'Hide at the first and last slide'), true),
      check('hideOnIdle', carouselLabel('arrowsHideOnIdle', 'Reveal on hover or focus'), false),
    ],
  },
  {
    name: 'dots', label: carouselLabel('dotsOptions', 'Pagination dots'), activation: 'always',
    fields: [check('clickable', carouselLabel('dotsClickable', 'Clickable dots'), true)],
  },
  {
    name: 'thumbnails', label: carouselLabel('thumbnails', 'Thumbnails'), activation: 'always',
    fields: [
      choose('position', carouselLabel('thumbnailsPosition', 'Thumbnail position'), [
        ['bottom', carouselLabel('positionBottom', 'Bottom')],
        ['left', carouselLabel('positionLeft', 'Left')],
        ['right', carouselLabel('positionRight', 'Right')],
      ]),
      number('width', carouselLabel('thumbnailsWidth', 'Thumbnail width, px'), { min: 0, initial: 60 }),
      number('height', carouselLabel('thumbnailsHeight', 'Thumbnail height, px'), { min: 0, initial: 40 }),
    ],
  },
  {
    name: 'keyboard', label: carouselLabel('keyboardOptions', 'Keyboard'), activation: 'default-on',
    fields: [choose('scope', carouselLabel('keyboardScope', 'Keyboard scope'), [
      ['container', carouselLabel('scopeContainer', 'Carousel')],
      ['document', carouselLabel('scopeDocument', 'Document')],
    ])],
  },
  {
    name: 'swipe', label: carouselLabel('swipeOptions', 'Swipe'), activation: 'default-on',
    fields: [
      check('mouse', carouselLabel('swipeMouse', 'Mouse drag'), true),
      number('threshold', carouselLabel('swipeThreshold', 'Swipe threshold, px'), { min: 0, initial: 50 }),
      number('resistance', carouselLabel('swipeResistance', 'Swipe resistance'), { min: 0, max: 1, initial: .3 }),
    ],
  },
]

const pauseOnHover = check('pauseOnHover', carouselLabel('pauseOnHover', 'Pause on hover'), true)
const pauseOnFocus = check('pauseOnFocus', carouselLabel('pauseOnFocus', 'Pause on focus'), true)

/** @type {PluginFields[]} */
export const playbackPlugins = [
  {
    name: 'autoplay', label: carouselLabel('autoplay', 'Autoplay'), activation: 'always',
    fields: [pauseOnHover, pauseOnFocus, check('pauseOnInteraction', carouselLabel('pauseOnInteraction', 'Stop after interaction'), true)],
  },
  {
    name: 'autoScroll', label: carouselLabel('autoScrollOptions', 'Continuous scroll'), activation: 'opt-in',
    fields: [
      number('speed', carouselLabel('autoScrollSpeed', 'Speed, px/s'), { min: 0, initial: 40 }),
      choose('direction', carouselLabel('autoScrollDirection', 'Scroll direction'), [
        ['forward', carouselLabel('directionForward', 'Forward')],
        ['backward', carouselLabel('directionBackward', 'Backward')],
      ]),
      check('autoStart', carouselLabel('autoScrollStart', 'Start automatically'), true),
      pauseOnHover, pauseOnFocus,
      check('pauseOnInteraction', carouselLabel('pauseOnInteraction', 'Stop after interaction'), false),
      check('respectReducedMotion', carouselLabel('respectReducedMotion', 'Respect reduced motion'), true),
    ],
  },
  {
    name: 'controls', label: carouselLabel('controlsOptions', 'Playback controls'), activation: 'opt-in',
    fields: [
      check('playPause', carouselLabel('controlsPlayPause', 'Play and pause button'), true),
      check('counter', carouselLabel('controlsCounter', 'Slide count'), true),
      choose('progress', carouselLabel('controlsProgress', 'Time indicator'), [
        ['circle', carouselLabel('progressCircle', 'Circle')],
        ['bar', carouselLabel('progressBar', 'Bar')],
        [false, carouselLabel('optionOff', 'Off')],
      ]),
      choose('position', carouselLabel('controlsPosition', 'Controls position'), [
        ['below', carouselLabel('positionBelow', 'Below the slides')],
        ['overlay', carouselLabel('positionOverlay', 'Over the slides')],
      ]),
    ],
  },
]

/** @type {PluginFields[]} */
export const appearancePlugins = [
  {
    name: 'lazyLoad', label: carouselLabel('lazyLoadOptions', 'Lazy loading'), activation: 'opt-in',
    fields: [
      field('rootMargin', carouselLabel('lazyLoadRootMargin', 'Preload margin'), { type: 'text', initial: '200px' }),
      number('preload', carouselLabel('lazyLoadPreload', 'Nearby slides to preload'), { min: 0, step: 1, initial: 1 }),
      number('threshold', carouselLabel('lazyLoadThreshold', 'Visibility threshold'), { min: 0, max: 1, initial: 0 }),
    ],
  },
  {
    name: 'parallax', label: carouselLabel('parallaxOptions', 'Parallax'), activation: 'opt-in',
    fields: [number('factor', carouselLabel('parallaxFactor', 'Parallax factor'), { initial: .2 })],
  },
  {
    name: 'focusEffect', label: carouselLabel('focusEffectOptions', 'Active slide emphasis'), activation: 'opt-in',
    fields: [
      number('scale', carouselLabel('focusEffectScale', 'Inactive slide scale'), { min: 0, max: 1, initial: .9 }),
      number('opacity', carouselLabel('focusEffectOpacity', 'Inactive slide opacity'), { min: 0, max: 1, initial: .6 }),
      number('offset', carouselLabel('focusEffectOffset', 'Inactive slide offset, px'), { initial: 0 }),
      field('selector', carouselLabel('focusEffectSelector', 'Target selector'), { type: 'text' }),
      field('name', carouselLabel('focusEffectName', 'Effect name'), { type: 'text' }),
    ],
  },
]

export const controlsLabelFields = [
  field('play', carouselLabel('controlsPlayLabel', 'Play label'), { type: 'text' }),
  field('pause', carouselLabel('controlsPauseLabel', 'Pause label'), { type: 'text' }),
  field('progress', carouselLabel('controlsProgressLabel', 'Time indicator label'), { type: 'text' }),
  field('counter', carouselLabel('controlsCounterLabel', 'Slide counter label'), { type: 'text' }),
  field('controls', carouselLabel('controlsGroupLabel', 'Playback controls label'), { type: 'text' }),
]
