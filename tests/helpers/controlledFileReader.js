import { setImmediate } from 'node:timers/promises'

// A manually completed reader: exercise the real uploader's event boundary
// without timers or filesystems. Dispatching a saved callback also models a
// late event queued before cancellation/cleanup.
export function controlledFileReader() {
  const readers = []
  class Reader {
    result = null
    onload = null
    onerror = null
    onabort = null
    constructor() { readers.push(this) }
    readAsDataURL(file) { this.file = file }
    abort() { this.onabort?.() }
    complete(url = 'data:image/png;base64,AA==') {
      this.result = url
      this.onload?.()
    }
  }
  const controller = new AbortController()
  return {
    readers, controller,
    document: { defaultView: { FileReader: Reader, AbortController } },
    file: new File(['pixel'], 'pixel.png', { type: 'image/png' }),
  }
}

export async function observeCompletion(promise, action) {
  let status = 'pending', rejection, eventError
  promise.then(() => { status = 'fulfilled' }, error => { status = 'rejected'; rejection = error })
  try { action() } catch (error) { eventError = error }
  // Cross a real task boundary rather than assuming a specific number of
  // Promise wrappers. A missing settlement remains an explicit observation.
  await setImmediate()
  return { status, rejection, eventError }
}
