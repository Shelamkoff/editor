// @ts-check

/** Own temporary URLs in the runtime which created them. Committed URLs
 * intentionally survive block disposal for Undo/Redo. Revocation is isolated:
 * a failed or reentrant URL adapter cannot strand the rest of the ledger.
 * @returns {Readonly<{create(owner:typeof URL, file:Blob):string, release(url:string):void, destroy():void}>}
 */
export function createObjectUrlLedger() {
  /** @type {Map<string, typeof URL>} */
  let urls = new Map()
  let closed = false

  const revoke = (/** @type {string} */ url, /** @type {typeof URL} */ owner) => {
    try { owner.revokeObjectURL(url) }
    catch (error) {
      // Cleanup must settle even if host diagnostics themselves fail.
      try { console.warn('[Rector] Object URL release failed', error) } catch {}
    }
  }

  return Object.freeze({
    /** @param {typeof URL} owner @param {Blob} file @returns {string} */
    create(owner, file) {
      if (closed) return ''
      const url = owner.createObjectURL(file)
      if (typeof url !== 'string' || !url.startsWith('blob:')) {
        throw new TypeError('Object URL provider must return a blob URL')
      }
      if (closed) {
        revoke(url, owner)
        return ''
      }
      if (urls.has(url)) throw new Error('Object URL provider returned an already owned URL')
      urls.set(url, owner)
      return url
    },

    /** @param {string} url */
    release(url) {
      const owner = urls.get(url)
      if (!owner) return
      // Retire ownership before invoking browser/host cleanup.
      urls.delete(url)
      revoke(url, owner)
    },

    destroy() {
      if (closed) return
      closed = true
      const retired = urls
      urls = new Map()
      for (const [url, owner] of retired) revoke(url, owner)
      retired.clear()
    },
  })
}
