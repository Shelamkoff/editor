// @ts-check

/** Own provisional URLs locally, transferring accepted ones to the editor
 * when its ownership port is available. Standalone hosts retain their URLs
 * until runtime destruction. Failed cleanup cannot strand the rest of the ledger.
 * @param {import('../../plugin-kit/types').BlockPluginRuntimeContext['adoptObjectURL']} [adopt]
 * @returns {Readonly<{create(owner:typeof URL, file:Blob):string, commit(url:string):void, release(url:string):void, destroy():void}>}
 */
export function createObjectUrlLedger(adopt) {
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

    /** Transfer only after a successful canonical commit.
     * @param {string} url
     */
    commit(url) {
      const owner = urls.get(url)
      if (!owner || !adopt) return
      urls.delete(url)
      try { adopt(url, owner) }
      catch (error) {
        // A conforming ownership port rejects before accepting the lease.
        // Keep it locally if that happens; committed data must remain readable.
        if (closed) revoke(url, owner)
        else urls.set(url, owner)
        try { console.warn('[Rector] Object URL handoff failed', error) } catch {}
      }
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
