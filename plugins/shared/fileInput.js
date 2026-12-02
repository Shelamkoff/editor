/**
 * Shared file input trigger for block plugins (image, gallery, attaches).
 * Eliminates duplicate #triggerFileInput methods.
 */

/** @type {WeakMap<AbortSignal, Set<() => void>>} */
const activePickers = new WeakMap()

/** Retire pending file selections when their block leaves editing mode.
 * @param {AbortSignal} signal Block instance lifetime signal.
 * @returns {void}
 */
export function closeFileInputs(signal) {
  const pending = activePickers.get(signal)
  if (!pending) return
  activePickers.delete(signal)
  for (const close of pending) close()
}

/**
 * @typedef {Object} FileInputConfig
 * @property {string} [accept] - accepted MIME types (e.g. 'image/*')
 * @property {boolean} [multiple] - allow multiple file selection
 * @property {AbortSignal} [signal] - removes the temporary input when the owning view is disposed
 * @property {Document} [ownerDocument] - document that owns the picker surface
 * @property {(files: File[]) => void} onFiles - callback with selected files
 */

/**
 * Programmatically open a file picker dialog and call back with selected files.
 *
 * @param {FileInputConfig} config
 * @returns {void}
 */
export function triggerFileInput(config) {
  const signal = config.signal
  if (signal?.aborted) return
  const pending = signal ? activePickers.get(signal) ?? new Set() : null
  if (signal && pending) activePickers.set(signal, pending)
  const ownerDocument = config.ownerDocument ?? globalThis.document
  const body = ownerDocument?.body
  if (!body) throw new Error('File input requires an owning document with a body')
  const input = ownerDocument.createElement('input')
  input.type = 'file'
  input.style.cssText = 'position:fixed;top:0;left:0;width:1px;height:1px;opacity:0.01;pointer-events:none;z-index:-1'
  if (config.accept) input.accept = config.accept
  if (config.multiple) input.multiple = true
  if (signal && activePickers.get(signal) !== pending) return
  let cleaned = false
  const cleanup = () => {
    if (!cleaned) {
      cleaned = true
      pending?.delete(cleanup)
      signal?.removeEventListener('abort', cleanup)
    } else if (input.parentNode !== body) return
    // Mounting may have attached the input after the abort listener ran.
    input.remove()
  }
  pending?.add(cleanup)
  signal?.addEventListener('abort', cleanup, { once: true })
  input.addEventListener('change', () => {
    if (cleaned) return
    let files = []
    let canceled = false
    // Retire the picker before invoking application code: callbacks may
    // throw, open another picker or synchronously dispatch another change.
    try {
      files = [...(input.files || [])]
      canceled = cleaned || signal?.aborted === true
    } finally {
      cleanup()
    }
    if (!canceled && !signal?.aborted && files.length > 0) config.onFiles(files)
  })
  input.addEventListener('cancel', cleanup, { once: true })
  try {
    // DOM adapters can retire this view during creation or mounting. A
    // retired picker must neither remain mounted nor open a native dialog.
    if (cleaned || signal?.aborted) { cleanup(); return }
    body.appendChild(input)
    if (cleaned || signal?.aborted) { cleanup(); return }
    input.click()
  } catch (error) {
    cleanup()
    throw error
  }
}

/**
 * Return whether a browser `File` is an image accepted by media plugins.
 * MIME is authoritative when present; an extension fallback supports files
 * from drag sources that omit MIME metadata.
 * @param {File} file
 * @returns {boolean}
 */
export function isSupportedImageFile(file) {
  const type = file.type.trim().toLowerCase()
  if (type.startsWith('image/')) return true
  if (type) return false
  return /\.(?:avif|bmp|gif|jpe?g|png|svg|webp)$/i.test(file.name)
}
