// @ts-check
import { cloneEditorData } from './cloneEditorData.js'
import { MAX_BLOCK_JSON_DEPTH } from './jsonData.js'
import { synchronousResult } from './synchronousResult.js'

// Only this factory can establish provenance. An externally frozen schema or
// a proxy around a genuine schema still crosses the full registry boundary.
const ownedSchemas = new WeakSet()

/** @param {unknown} schema */
export function isOwnedVersionedDataSchema(schema) {
  return Boolean(schema && typeof schema === 'object' && ownedSchemas.has(schema))
}

/**
 * @template {import('./documentTypes.js').EditorBlockData['data']} D
 * @typedef {{
 *   currentVersion: number,
 *   createDefault: () => D,
 *   normalize: (input: any) => D,
 *   mapRichText?: (data: D, transform: (html: string, fieldKey: string) => string) => void,
 * }} VersionedDataSchemaOptions
 */

/** @param {unknown} value @param {string} label */
function assertVersion(value, label) {
  if (!Number.isSafeInteger(value) || Number(value) < 1) {
    throw new RangeError(`${label} must be a positive safe integer`)
  }
  return Number(value)
}

/**
 * Own one JSON object returned by schema code.
 * @template {object} D
 * @param {unknown} value
 * @param {string} label
 * @returns {D}
 */
function ownObject(value, label) {
  const owned = cloneEditorData(value, MAX_BLOCK_JSON_DEPTH - 1)
  if (!owned || typeof owned !== 'object' || Array.isArray(owned)) {
    throw new TypeError(`${label} must be a JSON object`)
  }
  return /** @type {D} */ (owned)
}

/**
 * Build one immutable exact-version JSON-data schema.
 *
 * Serialized values must declare the schema's current dataVersion exactly.
 * Local values use encode(). No migration, implicit-version, or compatibility
 * path exists at this boundary.
 *
 * @template {import('./documentTypes.js').EditorBlockData['data']} D
 * @param {VersionedDataSchemaOptions<D>} options
 */
export function createVersionedDataSchema(options) {
  if (!options || typeof options !== 'object' || Array.isArray(options)) {
    throw new TypeError('Versioned data schema options must be an object')
  }

  // Reject unknown own option names before reading any caller-owned value.
  // Object spread would eagerly invoke removed/undeclared option accessors
  // and enumerable symbol getters before we could reject the descriptor.
  for (const key of Object.keys(options)) {
    if (!['currentVersion', 'createDefault', 'normalize', 'mapRichText'].includes(key)) {
      throw new TypeError(`Unknown versioned data schema option: ${key}`)
    }
  }
  // Read only declared own options, once. Inherited option getters must not
  // be promoted to schema methods or bypass the known-fields boundary.
  const supplied = /** @type {VersionedDataSchemaOptions<D> & Record<string, unknown>} */ ({
    currentVersion: Object.hasOwn(options, 'currentVersion') ? options.currentVersion : undefined,
    createDefault: Object.hasOwn(options, 'createDefault') ? options.createDefault : undefined,
    normalize: Object.hasOwn(options, 'normalize') ? options.normalize : undefined,
    mapRichText: Object.hasOwn(options, 'mapRichText') ? options.mapRichText : undefined,
  })

  const currentVersion = assertVersion(supplied.currentVersion, 'currentVersion')
  const createDefault = supplied.createDefault
  const normalize = supplied.normalize
  const mapRichText = supplied.mapRichText

  if (typeof createDefault !== 'function') {
    throw new TypeError('Versioned data schema requires createDefault()')
  }
  if (typeof normalize !== 'function') {
    throw new TypeError('Versioned data schema requires normalize()')
  }
  if (mapRichText !== undefined && typeof mapRichText !== 'function') {
    throw new TypeError('Versioned data schema mapRichText must be a function')
  }

  /** @param {unknown} input @returns {D} */
  const normalizeOwned = input => {
    const ownedInput = ownObject(input, 'Block data input')
    return ownObject(synchronousResult(normalize(ownedInput)), 'Block data normalizer result')
  }

  const schema = {
    currentVersion,

    /** @returns {D} */
    createDefault() {
      return normalizeOwned(synchronousResult(createDefault()))
    },

    /**
     * @param {{ dataVersion: number, data: unknown }} input
     * @returns {{ dataVersion: number, data: D }}
     */
    decode(input) {
      if (!input || typeof input !== 'object' || Array.isArray(input)) {
        throw new TypeError('Versioned block data input must be an object')
      }
      // Check the version first: a wrong-version serialized payload is
      // never inspected, and unrelated extension metadata has no authority
      // to run code during decoding.
      if (!Object.hasOwn(input, 'dataVersion')) {
        throw new TypeError('dataVersion is required')
      }
      const version = assertVersion(input.dataVersion, 'dataVersion')
      if (version !== currentVersion) {
        throw new RangeError(`Unsupported data version ${version}; current version is ${currentVersion}`)
      }
      if (!Object.hasOwn(input, 'data')) {
        throw new TypeError('Versioned block data input must contain data')
      }
      return {
        dataVersion: currentVersion,
        data: normalizeOwned(input.data),
      }
    },

    /**
     * Apply one rich-text transformation to every schema-declared rich field.
     * Returns a detached, normalized value; the caller's data is never mutated.
     * Schemas without rich fields return a detached normalized copy unchanged.
     *
     * @param {D} data
     * @param {(html: string, fieldKey: string) => string} transform
     * @returns {D}
     */
    mapRichText(data, transform) {
      if (typeof transform !== 'function') {
        throw new TypeError('Rich-text transform must be a function')
      }
      const owned = normalizeOwned(data)
      if (mapRichText) {
        let transformFailed = false
        let transformError
        synchronousResult(mapRichText(owned, (html, fieldKey) => {
          try {
            const result = synchronousResult(transform(html, fieldKey))
            if (typeof result !== 'string') {
              throw new TypeError('Rich-text transform must return a string')
            }
            return result
          } catch (error) {
            // A mapper can catch a failed callback and still return valid
            // data. Once validation fails, that entire mapping is revoked.
            if (!transformFailed) {
              transformFailed = true
              transformError = error
            }
            throw error
          }
        }))
        if (transformFailed) throw transformError
      }
      return normalizeOwned(owned)
    },

    /**
     * @param {D} data
     * @returns {{ dataVersion: number, data: D }}
     */
    encode(data) {
      return {
        dataVersion: currentVersion,
        data: normalizeOwned(data),
      }
    },
  }

  const owned = Object.freeze(schema)
  ownedSchemas.add(owned)
  return owned
}
