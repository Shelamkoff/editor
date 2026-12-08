// @ts-check

/** Collect literal blob URL references from an already-owned JSON graph.
 * Store only blob-bearing strings, not whole records or duplicate payloads.
 * A string can also embed a URL in HTML or another textual representation.
 * @param {unknown} value
 * @returns {Set<string>}
 */
export function collectObjectUrlReferences(value) {
  /** @type {Set<string>} */
  const references = new Set()
  const visitString = (/** @type {string} */ text) => {
    if (text.includes('blob:')) references.add(text)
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
  #reliable = true

  /** @param {Iterable<string>} references */
  add(references) {
    for (const reference of references) {
      this.#counts.set(reference, (this.#counts.get(reference) ?? 0) + 1)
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
      } else if (count === 1) this.#counts.delete(reference)
      else this.#counts.set(reference, count - 1)
    }
  }

  /** @param {string} url */
  has(url) {
    if (!this.#reliable || this.#counts.has(url)) return true
    for (const reference of this.#counts.keys()) {
      if (reference.includes(url)) return true
    }
    return false
  }

  invalidate() { this.#reliable = false }

  clear() {
    this.#counts.clear()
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
