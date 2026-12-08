// @ts-check

// Native blob URLs are short; cap retained prefixes for unusual opaque origins
// or very large surrounding HTML. Longer queries use the same prefix and may
// conservatively retain a resource, never release a matching one early.
const MAX_REFERENCE_PREFIX = 2048

// Blob URLs created by the platform have an ASCII serialized origin and ID.
// Decode ASCII HTML character references without a DOM realm or changing
// stored document text.
const asciiHtmlEntities = new Map([
  ['Tab', '\t'], ['NewLine', '\n'], ['excl', '!'], ['QUOT', '"'], ['quot', '"'],
  ['num', '#'], ['dollar', '$'], ['percnt', '%'], ['AMP', '&'], ['amp', '&'],
  ['apos', "'"], ['lpar', '('], ['rpar', ')'], ['ast', '*'], ['midast', '*'],
  ['plus', '+'], ['comma', ','], ['period', '.'], ['sol', '/'], ['colon', ':'],
  ['semi', ';'], ['LT', '<'], ['lt', '<'], ['equals', '='], ['GT', '>'], ['gt', '>'],
  ['quest', '?'], ['commat', '@'], ['lbrack', '['], ['lsqb', '['], ['bsol', '\\'],
  ['rbrack', ']'], ['rsqb', ']'], ['Hat', '^'], ['lowbar', '_'], ['UnderBar', '_'],
  ['DiacriticalGrave', '\x60'], ['grave', '\x60'], ['fjlig', 'fj'], ['lbrace', '{'],
  ['lcub', '{'], ['verbar', '|'], ['vert', '|'], ['VerticalLine', '|'],
  ['rbrace', '}'], ['rcub', '}'],
])

/** @param {string} text */
function decodeAsciiHtmlReferences(text) {
  // HTML numeric references may omit the semicolon. Consume all digits before
  // deciding whether to decode, so e.g. &#x3ab; is not mistaken for a colon.
  return text.replace(/&(?:#(?:[xX]([0-9a-fA-F]+)|([0-9]+));?|([A-Za-z][A-Za-z0-9]*);)/g,
    (reference, hex, decimal, name) => {
      if (name !== undefined) return asciiHtmlEntities.get(name) ?? reference
      const code = hex !== undefined ? Number.parseInt(hex, 16) : Number.parseInt(decimal, 10)
      return code > 0 && code <= 0x7f ? String.fromCharCode(code) : reference
    })
}

/** @param {string} text */
function withoutUrlWhitespace(text) {
  // WHATWG URL parsing removes these characters even within the scheme/path.
  return /[\t\r\n]/.test(text) ? text.replace(/[\t\r\n]/g, '') : text
}

/** @param {string} text */
function referenceKey(text) {
  // Only the scheme is case-insensitive; blob paths/IDs are opaque.
  return 'blob:' + text.slice(5, MAX_REFERENCE_PREFIX)
}

/** Collect bounded, scheme-normalized prefixes at every literal or HTML-encoded blob URL
 * occurrence in an already-owned JSON graph. Embedded references may include
 * trailing HTML, fragments or punctuation; prefix matching is conservative.
 * @param {unknown} value
 * @returns {Set<string>}
 */
export function collectObjectUrlReferences(value) {
  /** @type {Set<string>} */
  const references = new Set()
  const scanString = (/** @type {string} */ text) => {
    const normalized = withoutUrlWhitespace(text)
    // Search every occurrence, even within another candidate (e.g. adjacent
    // URLs, or an origin whose hostname is itself "blob" with a port).
    for (const match of normalized.matchAll(/blob:/gi)) {
      references.add(referenceKey(normalized.slice(match.index, match.index + MAX_REFERENCE_PREFIX)))
    }
  }
  const visitString = (/** @type {string} */ text) => {
    scanString(text)
    // Opaque JSON strings may later be interpreted as HTML. Keep the literal
    // references too: their actual interpretation belongs to the consumer.
    if (text.includes('&')) {
      const decoded = decodeAsciiHtmlReferences(text)
      if (decoded !== text) scanString(decoded)
    }
  }
  const visit = (/** @type {unknown} */ node) => {
    if (typeof node === 'string') { visitString(node); return }
    if (!node || typeof node !== 'object') return
    if (Array.isArray(node)) {
      for (const item of node) visit(item)
      return
    }
    for (const key of Object.keys(node)) {
      visitString(key)
      visit(node[key])
    }
  }
  visit(value)
  return references
}

/** Derived reference counts; no authority over the document or history.
 * One count per distinct string in each retained record, not per occurrence.
 */
export class ObjectUrlReferences {
  /** @type {Map<string, number>} */
  #counts = new Map()
  /** @type {string[] | null} */
  #orderedKeys = null
  #reliable = true

  /** @param {Iterable<string>} references */
  add(references) {
    for (const reference of references) {
      const count = this.#counts.get(reference)
      if (count === undefined) this.#orderedKeys = null
      this.#counts.set(reference, (count ?? 0) + 1)
    }
  }

  /** @param {Iterable<string>} references */
  remove(references) {
    for (const reference of references) {
      const count = this.#counts.get(reference)
      if (count === undefined) {
        // A missing reference indicates inconsistent bookkeeping. Retain
        // resources conservatively until the owner is destroyed.
        this.#reliable = false
      } else if (count === 1) {
        this.#counts.delete(reference)
        this.#orderedKeys = null
      }
      else this.#counts.set(reference, count - 1)
    }
  }

  /** @param {string} url */
  has(url) {
    if (!this.#reliable) return true
    const normalized = withoutUrlWhitespace(url).replace(/^[\u0000-\u0020]+|[\u0000-\u0020]+$/g, '')
    if (!/^blob:/i.test(normalized)) return false
    const key = referenceKey(normalized)
    if (this.#counts.has(key)) return true
    // Rebuild once after key membership changes. All subsequent misses in
    // the same sweep are O(log N); the first key >= the prefix is sufficient.
    const ordered = this.#orderedKeys ??= [...this.#counts.keys()].sort()
    let low = 0, high = ordered.length
    while (low < high) {
      const middle = low + Math.floor((high - low) / 2)
      if (ordered[middle] < key) low = middle + 1
      else high = middle
    }
    return ordered[low]?.startsWith(key) ?? false
  }

  invalidate() { this.#reliable = false }

  clear() {
    this.#counts.clear()
    this.#orderedKeys = null
    this.#reliable = true
  }

  /** Apply only the accepted journal. Moves never traverse payloads.
   * Replacement visits each old/new block once, as required by its effect.
   * @param {readonly any[]} changes
   */
  applyDocumentChanges(changes) {
    for (const change of changes) {
      switch (change.kind) {
        case 'block.insert':
          this.add(collectObjectUrlReferences(change.block))
          break
        case 'block.remove':
          this.remove(collectObjectUrlReferences(change.block))
          break
        case 'block.update':
          this.remove(collectObjectUrlReferences(change.before))
          this.add(collectObjectUrlReferences(change.after))
          break
        case 'document.replace':
          for (const block of change.before.blocks) this.remove(collectObjectUrlReferences(block))
          for (const block of change.after.blocks) this.add(collectObjectUrlReferences(block))
          break
        case 'block.move':
          break
        default:
          this.invalidate()
      }
    }
  }
}
