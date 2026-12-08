// @ts-check

/** @typedef {{ revokeObjectURL(url: string): void }} ObjectUrlOwner */

/** Own accepted, editor-local temporary URLs independently of mounted DOM.
 * Revocation is deferred until the canonical transaction and the media
 * operation have both settled. Only the read-only reference query may
 * decide whether a committed URL can be released.
 */
export class TemporaryObjectUrls {
  /** @type {Map<string, ObjectUrlOwner>} */
  #owned = new Map()
  #closed = false
  #scheduled = false
  #retains
  #onError

  /** @param {{ retains:(url:string)=>boolean, onError?:(error:unknown)=>void }} options */
  constructor({ retains, onError }) {
    this.#retains = retains
    this.#onError = onError
  }

  /** Accept ownership from a completed media operation.
   * @param {string} url
   * @param {ObjectUrlOwner} owner
   */
  adopt(url, owner) {
    if (this.#closed) {
      this.#revoke(url, owner)
      return
    }
    // A native object URL is unique. Repeated handoff must not cause
    // double revocation or substitute the original revocation realm.
    if (!this.#owned.has(url)) this.#owned.set(url, owner)
    this.scheduleSweep()
  }

  scheduleSweep() {
    if (this.#closed || this.#scheduled || this.#owned.size === 0) return
    this.#scheduled = true
    queueMicrotask(() => {
      this.#scheduled = false
      if (this.#closed) return
      // A host revocation adapter may synchronously adopt another URL.
      // Its scheduled successor sweep owns that new lease.
      for (const [url, owner] of [...this.#owned]) {
        let retained
        try { retained = this.#retains(url) }
        catch (error) { this.#report(error); continue }
        // A callback may destroy the owner. Never release a detached lease
        // a second time, or mutate the iterator of a successor owner.
        if (this.#closed) break
        if (retained !== false || this.#owned.get(url) !== owner) continue
        this.#owned.delete(url)
        this.#revoke(url, owner)
      }
    })
  }

  /** @param {unknown} error */
  #report(error) {
    try { this.#onError?.(error) } catch {}
  }

  /** @param {string} url
   * @param {ObjectUrlOwner} owner
   */
  #revoke(url, owner) {
    try { owner.revokeObjectURL(url) }
    catch (error) { this.#report(error) }
  }

  destroy() {
    if (this.#closed) return
    this.#closed = true
    const retired = this.#owned
    this.#owned = new Map()
    for (const [url, owner] of retired) this.#revoke(url, owner)
    retired.clear()
    this.#retains = () => true
  }
}
