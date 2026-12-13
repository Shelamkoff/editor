// @ts-check
import { RendererRuntime } from './RendererRuntime.js'
import { snapshotDataSchema } from '@shelamkoff/rector-model/shared/snapshotDataSchema.js'
import { snapshotContentStyles } from '@shelamkoff/rector-model/shared/contentStyles.js'
import { snapshotArrayLength } from '@shelamkoff/rector-model/shared/jsonData.js'

/** @param {unknown} value @param {string} label */
export function assertOptionalRecord(value, label) {
  if (value !== undefined && (!value || typeof value !== 'object' || Array.isArray(value))) {
    throw new TypeError(`EditorRenderer ${label} must be an object`)
  }
}

/** @template T @template U
 * @param {readonly T[]} value @param {string} label @param {(entry: T) => U} read
 * @returns {U[]} */
export function snapshotDenseArray(value, label, read) {
  const length = snapshotArrayLength(value, `EditorRenderer ${label}`)
  const error = `EditorRenderer ${label} must be a dense array`
  for (let index = 0; index < length; index++) {
    if (!Object.hasOwn(value, index)) throw new TypeError(error)
  }
  const entries = []
  for (let index = 0; index < length; index++) {
    if (!Object.hasOwn(value, index)) throw new TypeError(error)
    entries.push(read(value[index]))
  }
  return entries
}

/** @param {unknown} input @param {string} label */
function snapshotStyles(input, label) {
  if (!Array.isArray(input)) throw new TypeError(`EditorRenderer ${label} must be an array of strings`)
  return snapshotDenseArray(input, label, url => {
    if (typeof url !== 'string') throw new TypeError(`EditorRenderer ${label} must be an array of strings`)
    return url
  })
}

/** @param {import('./runtimeTypes.js').RendererConfig} config
 * @param {RendererPreset['prepareConfig']} prepareConfig */
function validateRendererConfig(config, prepareConfig) {
  config.contentStyles = snapshotContentStyles(config.contentStyles, 'EditorRenderer contentStyles')
  if(Object.hasOwn(config,'validationMode')){
    throw new TypeError('EditorRenderer validationMode is no longer supported')
  }
  if (config.injectStyles !== undefined && typeof config.injectStyles !== 'boolean') {
    throw new TypeError('EditorRenderer injectStyles must be a boolean')
  }
  if (config.classPrefix !== undefined && typeof config.classPrefix !== 'string') {
    throw new TypeError('EditorRenderer classPrefix must be a string')
  }
  if (config.throwOnUnknown !== undefined && typeof config.throwOnUnknown !== 'boolean') {
    throw new TypeError('EditorRenderer throwOnUnknown must be a boolean')
  }
  if (config.theme !== undefined && !['dark', 'light', 'graphite'].includes(config.theme)) {
    throw new TypeError('EditorRenderer theme must be "dark", "light", or "graphite"')
  }
  if (config.onValidationError !== undefined && typeof config.onValidationError !== 'function') {
    throw new TypeError('EditorRenderer onValidationError must be a function')
  }
  assertOptionalRecord(config.locale, 'locale')
  prepareConfig?.(config)
  if (config.inlineRenderers !== undefined) {
    if (!Array.isArray(config.inlineRenderers)) {
      throw new TypeError('EditorRenderer inlineRenderers must be an array')
    }
    const types = new Set()
    config.inlineRenderers = snapshotDenseArray(config.inlineRenderers, 'inlineRenderers', source => {
      if (!source || typeof source !== 'object' || Array.isArray(source)) {
        throw new TypeError('EditorRenderer inline renderer must have a non-empty string type')
      }
      const type = source.type
      if (typeof type !== 'string' || !type) {
        throw new TypeError('EditorRenderer inline renderer must have a non-empty string type')
      }
      let schema
      try {
        schema = snapshotDataSchema(source.schema, `EditorRenderer inline renderer "${type}"`)
      } catch (error) {
        if (!(error instanceof TypeError)) throw error
        throw new TypeError(`EditorRenderer inline renderer "${type}" must provide a current exact-version schema: ${error.message}`, { cause: error })
      }
      const render = source.render
      if (typeof render !== 'function') {
        throw new TypeError(`EditorRenderer inline renderer "${type}" must implement render()`)
      }
      let styles
      const inputStyles = source.styles
      if (inputStyles !== undefined) {
        styles = snapshotStyles(inputStyles, `inline renderer "${type}" styles`)
      }
      if (types.has(type)) throw new Error(`Duplicate renderer inline renderer type: "${type}"`)
      types.add(type)
      return Object.freeze({
        type,
        schema,
        render: Reflect.apply(Function.prototype.bind, render, [source]),
        ...(styles ? { styles: Object.freeze(styles) } : {}),
      })
    })
  }

}

/** @param {unknown} renderer @returns {import('./runtimeTypes.js').BlockRendererDefinition} */
function snapshotCustomRenderer(renderer) {
  if (!renderer || typeof renderer !== 'object' || Array.isArray(renderer)) {
    throw new TypeError('EditorRenderer custom renderer must be an object')
  }
  const candidate = /** @type {Record<string, unknown>} */ (renderer)
  const type = candidate.type
  if (typeof type !== 'string' || !type) {
    throw new TypeError('EditorRenderer custom renderer must have a non-empty string type')
  }
  const schemaValue = candidate.schema
  if (!schemaValue || typeof schemaValue !== 'object' || Array.isArray(schemaValue)) {
    throw new TypeError(`EditorRenderer custom renderer "${type}" must provide a block data schema`)
  }
  let schema
  try {
    schema = snapshotDataSchema(schemaValue, `EditorRenderer custom renderer "${type}"`, { validateDefault: false })
  } catch (error) {
    if (!(error instanceof TypeError)) throw error
    throw new TypeError(`EditorRenderer custom renderer "${type}" must provide a block data schema: ${error.message}`, { cause: error })
  }
  const render = candidate.render
  if (typeof render !== 'function') {
    throw new TypeError(`EditorRenderer custom renderer "${type}" must implement render()`)
  }

  const inputStyles = candidate.styles
  const styles = inputStyles === undefined ? undefined : snapshotStyles(inputStyles, `custom renderer "${type}" styles`)

  const destroy = candidate.destroy
  if (destroy !== undefined && typeof destroy !== 'function') {
    throw new TypeError(`EditorRenderer custom renderer "${type}" destroy must be a function`)
  }
  return {
    type,
    schema: /** @type {any} */ (schema),
    render: Reflect.apply(Function.prototype.bind, render, [renderer]),
    ...(styles ? { styles } : {}),
    ...(typeof destroy === 'function' ? { destroy: Reflect.apply(Function.prototype.bind, destroy, [renderer]) } : {}),
  }
}

/** @typedef {{
 *   prepareConfig?: (config: import('./runtimeTypes.js').RendererConfig) => void,
 *   createRenderers: (classPrefix: string, locale: Record<string, import('@shelamkoff/rector-model/shared/localeTypes.js').LocaleValue>, config: import('./runtimeTypes.js').RendererConfig) => Map<string, import('./runtimeTypes.js').BlockRendererDefinition>,
 *   createInlineParser?: import('./RendererRuntime.js').InlineParserFactory,
 * }} RendererPreset */

export class PublicRenderer extends RendererRuntime {
  /** @param {import('./runtimeTypes.js').RendererConfig | undefined} input
   * @param {RendererPreset} preset */
  constructor(input, preset) {
    const config = input === undefined ? {} : input
    if (!config || typeof config !== 'object' || Array.isArray(config)) {
      throw new TypeError('EditorRenderer config must be an object')
    }
    const ownConfig = /** @type {import('./runtimeTypes.js').RendererConfig} */ ({ ...config })
    validateRendererConfig(ownConfig, preset.prepareConfig)
    super(ownConfig, (prefix, locale) => preset.createRenderers(prefix, locale, ownConfig), preset.createInlineParser, { validateEnvelopes: true })
  }

  /** @param {import('./runtimeTypes.js').BlockRendererDefinition} renderer @returns {this} */
  registerRenderer(renderer) {
    const stable = snapshotCustomRenderer(renderer)
    return super.registerRenderer(stable, stable.type)
  }
}
