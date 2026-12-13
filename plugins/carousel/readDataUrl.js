// @ts-check

/** Read a selected file in its document's realm and settle once on cancellation.
 * @param {Blob} file
 * @param {AbortSignal} signal
 * @param {Document} ownerDocument
 * @returns {Promise<string>}
 */
export function readDataUrl(file, signal, ownerDocument) {
  if (signal.aborted) return Promise.reject(signal.reason ?? new Error('Aborted'))
  return new Promise((resolve, reject) => {
    const Reader = ownerDocument.defaultView?.FileReader ?? FileReader
    const reader = new Reader()
    let settled = false
    /** @param {unknown} error */
    const finish = (error, value = '') => {
      if (settled) return
      settled = true
      signal.removeEventListener('abort', abort)
      reader.onload = reader.onerror = reader.onabort = null
      if (error === null) resolve(value)
      else reject(error)
    }
    const rejectedAbort = () => finish(signal.reason ?? new Error('Aborted'))
    const abort = () => {
      // Some FileReader adapters do not deliver an abort event.
      try {
        if (reader.readyState === undefined || Reader.LOADING === undefined
          || reader.readyState === Reader.LOADING) reader.abort()
      } catch {
        // The task's cancellation reason owns the rejection.
      } finally {
        rejectedAbort()
      }
    }
    signal.addEventListener('abort', abort, { once: true })
    reader.onload = () => finish(null, typeof reader.result === 'string' ? reader.result : '')
    reader.onerror = () => finish(reader.error ?? new Error('Failed to read file'))
    reader.onabort = rejectedAbort
    try {
      if (signal.aborted) abort()
      else reader.readAsDataURL(file)
    } catch (error) {
      finish(error)
    }
  })
}
