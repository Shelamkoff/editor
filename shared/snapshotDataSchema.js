// @ts-check
import { cloneEditorData } from './cloneEditorData.js'
import { equalJsonValue, MAX_BLOCK_JSON_DEPTH } from './jsonData.js'
import { markDocumentValidationFailure, schemaValidationBoundary } from './documentValidationIssue.js'
import { synchronousResult } from './synchronousResult.js'
import { isOwnedVersionedDataSchema } from './versionedDataSchema.js'

/** @template T @param {T} value @param {string} label */
function ownObject(value, label) {
  const owned = cloneEditorData(value, MAX_BLOCK_JSON_DEPTH - 1)
  if (!owned || typeof owned !== 'object' || Array.isArray(owned)) {
    throw new TypeError(`${label} must be a JSON object`)
  }
  return owned
}

/**
 * @template {unknown[]} Args
 * @template Result
 * @param {object} receiver
 * @param {((...args: Args) => Result) | undefined} method
 * @param {string} label
 * @returns {(...args: Args) => Result}
 */
function bindMethod(receiver, method, label) {
  if (typeof method !== 'function') throw new TypeError(`${label} must be a function`)
  return (...args) => synchronousResult(Reflect.apply(method, receiver, args))
}

/**
 * Capture an exact-version schema with fixed methods and receiver, guarding
 * every returned envelope and owning JSON data without freezing the caller.
 * @template {import('./documentTypes.js').EditorBlockData['data']} D
 * @param {Partial<import('../plugin-kit/types.js').BlockDataSchema<D>>} source Caller-owned descriptor whose required methods are checked at capture.
 * @param {string} label Contract label used in errors.
 * @param {{richText?: boolean, validateDefault?: boolean}} [options] Capture rich-text mapping and optionally probe the canonical default.
 * @returns {Readonly<import('../plugin-kit/types.js').BlockDataSchema<D>>}
 */
export function snapshotDataSchema(source, label, { richText = false, validateDefault = true } = {}) {
  if (!source || typeof source !== 'object' || Array.isArray(source)) {
    throw new TypeError(`${label} must provide a current exact-version data schema`)
  }
  if (Object.hasOwn(source, 'legacyVersion') || Object.hasOwn(source, 'migrations')) {
    throw new TypeError(`${label} schema contains removed compatibility members`)
  }
  const currentVersion = source.currentVersion
  // Validate the one declared version before invoking any plugin method
  // accessors. A malformed definition cannot run unrelated extension code
  // merely by being presented for registration.
  if (typeof currentVersion !== 'number' || !Number.isSafeInteger(currentVersion) || currentVersion < 1) {
    throw new TypeError(`${label} schema currentVersion must be a positive safe integer`)
  }
  // Factory methods already validate/own both inputs and results and contain
  // mapper failures. Keep registry admission/version classification, but avoid
  // repeating the same deep JSON ownership transfer at both boundaries.
  const factoryOwned = isOwnedVersionedDataSchema(source)
  const createDefault = bindMethod(source, source.createDefault, `${label} schema createDefault`)
  const decode = bindMethod(source, source.decode, `${label} schema decode`)
  const encode = bindMethod(source, source.encode, `${label} schema encode`)
  const mapper = richText ? source.mapRichText : undefined
  const mapRichText = mapper === undefined
    ? undefined
    : bindMethod(source, mapper, `${label} schema mapRichText`)

  /** @type {import('../plugin-kit/types.js').BlockDataSchema<D>} */
  const schema = {
    currentVersion,

    createDefault() {
      const result = createDefault()
      return factoryOwned ? result : ownObject(result, `${label} schema default`)
    },

    decode(input) {
      if (!input || typeof input !== 'object' || Array.isArray(input)) {
        throw new TypeError(`${label} schema decode input must be an object`)
      }
      // Schema decoding only owns these two envelope fields. Spreading the
      // entire caller object invokes unrelated getters (including symbols)
      // before the version gate and can inspect an unsupported payload.
      const dataVersion = Object.hasOwn(input, 'dataVersion') ? input.dataVersion : undefined
      if (dataVersion !== currentVersion) {
        // Formatting an arbitrary version object could invoke a hostile
        // toString/Symbol.toPrimitive callback before this rejection.
        const provided = dataVersion !== null
          && (typeof dataVersion === 'object' || typeof dataVersion === 'function')
          ? typeof dataVersion
          : String(dataVersion)
        throw markDocumentValidationFailure(
          new RangeError(`Unsupported ${label} data version ${provided}; current version is ${currentVersion}`),
          { reason: 'unsupported-data-version' },
        )
      }
      return schemaValidationBoundary({}, () => {
        const data = Object.hasOwn(input, 'data') ? input.data : undefined
        const result = decode({
          dataVersion: currentVersion,
          data: factoryOwned ? data : ownObject(data, `${label} schema input data`),
        })
        if (!result || typeof result !== 'object' || Array.isArray(result)
            || result.dataVersion !== currentVersion) {
          throw new TypeError(`${label} schema decode() must preserve currentVersion`)
        }
        return {
          dataVersion: currentVersion,
          data: factoryOwned ? result.data : ownObject(result.data, `${label} schema decoded data`),
        }
      })
    },

    encode(data) {
      const result = encode(factoryOwned ? data : ownObject(data, `${label} schema local data`))
      if (!result || typeof result !== 'object' || Array.isArray(result)
          || result.dataVersion !== currentVersion) {
        throw new TypeError(`${label} schema encode() must emit currentVersion`)
      }
      return {
        dataVersion: currentVersion,
        data: factoryOwned ? result.data : ownObject(result.data, `${label} schema encoded data`),
      }
    },
  }

  if (mapRichText) {
    schema.mapRichText = (data, transform) => {
      if (typeof transform !== 'function') throw new TypeError('Rich-text transform must be a function')
      if (factoryOwned) return mapRichText(data, transform)
      let transformFailed = false
      let transformError
      const mapped = mapRichText(ownObject(data, `${label} rich-text data`), (html, fieldKey) => {
        try {
          const result = synchronousResult(transform(html, fieldKey))
          if (typeof result !== 'string') {
            throw new TypeError('Rich-text transform must return a string')
          }
          return result
        } catch (error) {
          // A plugin mapper cannot suppress an invalid callback result and
          // submit its otherwise well-shaped data as a successful mapping.
          if (!transformFailed) {
            transformFailed = true
            transformError = error
          }
          throw error
        }
      })
      if (transformFailed) throw transformError
      return ownObject(mapped, `${label} rich-text result`)
    }
  }

  if (validateDefault) {
    const initial = schema.createDefault()
    const encoded = schema.encode(initial)
    const decoded = schema.decode(encoded)
    if (!equalJsonValue(decoded.data, encoded.data)) {
      throw new TypeError(`${label} default must round-trip through encode/decode`)
    }
  }

  return Object.freeze(schema)
}
