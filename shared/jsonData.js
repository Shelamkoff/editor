// @ts-check

const objectConstructorSource = Function.prototype.toString.call(Object)

// A block must fit not only its own JSON snapshot, but also surrounding
// document, clipboard, transaction and history envelopes.
export const MAX_BLOCK_JSON_DEPTH = 256
const MAX_JSON_DEPTH = 512
// Bound only graph amplification, not the size of an ordinary JSON tree.
const MAX_DUPLICATE_VALUES = 65_536
const MAX_DUPLICATE_TEXT = 16 * 1024 * 1024

/** Snapshot a genuine array length before reading any indexed property.
 * A Proxy can report an arbitrary value even for an Array target. Do not
 * coerce it, silently truncate the snapshot, or iterate to an infinite bound.
 * @param {readonly unknown[]} array
 * @param {string} label
 */
export function snapshotArrayLength(array, label) {
  const length = array.length
  if (!Number.isInteger(length) || length < 0 || length > 0xffffffff) {
    throw new TypeError(`${label} must have a valid array length`)
  }
  return length
}

/** Accept the intrinsic Object prototype from any realm, not arbitrary classes.
 * Inspect descriptors instead of invoking caller-owned constructor getters.
 * @param {object | null} prototype
 */
export function isPlainObjectPrototype(prototype) {
  if (prototype === null || prototype === Object.prototype) return true
  if (Object.getPrototypeOf(prototype) !== null) return false
  const constructor = Object.getOwnPropertyDescriptor(prototype, 'constructor')?.value
  return typeof constructor === 'function'
    && Object.getOwnPropertyDescriptor(constructor, 'prototype')?.value === prototype
    && Function.prototype.toString.call(constructor) === objectConstructorSource
}

/** Compare already-owned JSON values without treating object key insertion
 * order as a document edit. Array order, types and actual key presence matter.
 * Inputs at these call sites were captured at the JSON validation boundary.
 * @param {unknown} left
 * @param {unknown} right
 * @returns {boolean}
 */
export function equalJsonValue(left, right) {
  if (left === right) return true
  if (left === null || right === null
    || typeof left !== 'object' || typeof right !== 'object') return false
  if (Array.isArray(left)) {
    if (!Array.isArray(right) || left.length !== right.length) return false
    for (let index = 0; index < left.length; index++) {
      if (Object.hasOwn(left, index) !== Object.hasOwn(right, index)
        || !equalJsonValue(left[index], right[index])) return false
    }
    return true
  }
  if (Array.isArray(right)) return false
  const leftRecord = /** @type {Record<string, unknown>} */ (left)
  const rightRecord = /** @type {Record<string, unknown>} */ (right)
  const keys = Object.keys(leftRecord)
  if (keys.length !== Object.keys(rightRecord).length) return false
  for (const key of keys) {
    if (!Object.hasOwn(rightRecord, key)
      || !equalJsonValue(leftRecord[key], rightRecord[key])) return false
  }
  return true
}

/**
 * Clone a value while asserting that it can cross the persisted Rector
 * document boundary without changing meaning during JSON serialization.
 *
 * Shared references are duplicated (as JSON does), circular references and
 * non-JSON objects are rejected. Properties are observed exactly once while
 * the owned snapshot is built, so accessor-backed input cannot validate one
 * value and then clone a different one.
 *
 * @template T
 * @param {T} value
 * @param {string} [path]
 * @param {number} [maxDepth] Maximum number of nested containers including the root.
 * @returns {T}
 */
export function cloneJsonValue(value, path = '$', maxDepth = MAX_JSON_DEPTH) {
  // One identity ledger tracks both active ancestors and previously visited
  // objects. Weak keys do not retain temporary objects returned by accessors.
  /** @type {WeakMap<object, boolean>} */
  const visited = new WeakMap()
  let depth = 0
  let duplicateValues = 0
  let duplicateText = 0

  /** @param {number} values @param {number} text */
  const chargeExpansion = (values, text) => {
    duplicateValues += values
    duplicateText += text
    if (duplicateValues > MAX_DUPLICATE_VALUES || duplicateText > MAX_DUPLICATE_TEXT) {
      throw new RangeError(`${path} exceeds maximum JSON shared-reference expansion budget`)
    }
  }

  /** @param {unknown} current @param {string} currentPath @param {boolean} [duplicating] @returns {unknown} */
  const visit = (current, currentPath, duplicating = false) => {
    if (duplicating) chargeExpansion(1, typeof current === 'string' ? current.length : 0)
    if (current === null || typeof current === 'string' || typeof current === 'boolean') return current
    if (typeof current === 'number') {
      if (!Number.isFinite(current)) throw new TypeError(`${currentPath} must contain a finite JSON number`)
      return current
    }
    if (typeof current !== 'object') {
      throw new TypeError(`${currentPath} contains a non-JSON ${typeof current} value`)
    }
    const previous = visited.get(current)
    if (previous === true) throw new TypeError(`${currentPath} contains a circular reference`)

    if (depth >= maxDepth) throw new RangeError(`${currentPath} exceeds maximum JSON nesting depth ${maxDepth}`)

    if (!duplicating && previous === false) {
      duplicating = true
      chargeExpansion(1, 0)
    }
    const prototype = Object.getPrototypeOf(current)
    if (!Array.isArray(current) && !isPlainObjectPrototype(prototype)) {
      const constructor = Object.getOwnPropertyDescriptor(prototype, 'constructor')?.value
      const name = typeof constructor === 'function' && constructor.name ? constructor.name : 'object'
      throw new TypeError(`${currentPath} contains non-JSON object ${name}`)
    }

    visited.set(current, true)
    depth++
    try {
      if (Array.isArray(current)) {
        const result = []
        // Capture the initial shape before an entry getter can grow/shrink it.
        // Array proxies must not execute their length accessor on every step.
        const length = snapshotArrayLength(current, currentPath)
        for (let index = 0; index < length; index++) {
          if (!Object.hasOwn(current, index)) throw new TypeError(`${currentPath}[${index}] is an array hole`)
          result.push(visit(current[index], `${currentPath}[${index}]`, duplicating))
        }
        return result
      }

      // The persisted JSON boundary forbids enumerable symbol keys on
      // records. Reject their *names* before reading any ordinary payload
      // accessor; a rejected shape must not execute author-owned data code.
      const keys = Reflect.ownKeys(current)
      for (const key of keys) {
        if (typeof key === 'symbol' && Object.prototype.propertyIsEnumerable.call(current, key)) {
          throw new TypeError(`${currentPath} contains an enumerable symbol key`)
        }
      }

      // Snapshot all enumerable string keys before reading payload getters,
      // without asking an object proxy for a second, possibly different shape.
      /** @type {string[]} */
      const stringKeys = []
      for (const key of keys) {
        if (typeof key === 'string' && Object.prototype.propertyIsEnumerable.call(current, key)) stringKeys.push(key)
      }

      /** @type {[string, unknown][]} */
      const entries = []
      const record = /** @type {Record<string, unknown>} */ (current)
      for (const key of stringKeys) {
        if (duplicating) chargeExpansion(0, key.length)
        entries.push([key, visit(record[key], `${currentPath}.${key}`, duplicating)])
      }
      // fromEntries creates ordinary own data properties, including
      // "__proto__", without consulting inherited setters. Build the record
      // in one native operation rather than defining each property in JS.
      return Object.fromEntries(entries)
    } finally {
      depth--
      visited.set(current, false)
    }
  }

  return /** @type {T} */ (visit(value, path))
}

/**
 * Assert that a value can cross the persisted Rector document boundary
 * without changing meaning during JSON serialization.
 *
 * Shared references are allowed (JSON duplicates them), circular references
 * and non-JSON objects are not.
 *
 * @param {unknown} value
 * @param {string} [path]
 */
export function assertJsonValue(value, path = '$') {
  cloneJsonValue(value, path)
}
