import { setTrustedHtml } from '../../../shared/sanitize/sanitizeHtml.js'
// @ts-check
import { attachesDataSchema } from '../../../shared/blockSchemas/attaches.js'
import { getFileIcon, getExtension, formatSize, EXT_COLORS } from '../../../shared/fileUtils.js'
import { sanitizeDownloadUrl, setSafeUrlAttribute } from '../../../shared/sanitize/sanitizeUrl.js'
import { loadZipRuntime } from '../../../shared/zipRuntime.js'
import { localePluralText, localeText } from '../locale.js'

let groupSequence = 0
import { registerBundledRendererStyle } from '../../bundledStyles.js'

const styles = registerBundledRendererStyle(new URL('./styles.css', import.meta.url).href)

const ICON_CHEVRON = '<svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M6 9l6 6 6-6"/></svg>'
const ICON_FILE_DEFAULT = '<svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path stroke="none" d="M0 0h24v24H0z" fill="none"/><path d="M14 3v4a1 1 0 0 0 1 1h4"/><path d="M17 21h-10a2 2 0 0 1 -2 -2v-14a2 2 0 0 1 2 -2h7l5 5v11a2 2 0 0 1 -2 2"/></svg>'
const ICON_DL = '<svg xmlns="http://www.w3.org/2000/svg" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M4 17v2a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-2"/><path d="M7 11l5 5l5-5"/><path d="M12 4v12"/></svg>'

/**
 * Hard safety and concurrency limits used by {@link downloadArchive}.
 * Values are expressed as file counts or bytes and are immutable.
 */
export const ARCHIVE_LIMITS = Object.freeze({
  files: 50,
  fileBytes: 25 * 1024 * 1024,
  totalBytes: 100 * 1024 * 1024,
  concurrency: 4,
})

const WINDOWS_RESERVED_NAME_RE = /^(?:con|prn|aux|nul|conin\$|conout\$|(?:com|lpt)[1-9¹²³]) *(?:\.|$)/i
const ARCHIVE_FILENAME_MAX_LENGTH = 128
const ARCHIVE_FILENAME_MAX_BYTES = 255
const archiveFilenameEncoder = new TextEncoder()

/** Fit both the UTF-16 and UTF-8 limits without splitting a Unicode code point.
 * @param {string} value
 * @param {number} maxLength
 * @param {number} maxBytes
 * @returns {string}
 */
function truncateArchiveFilename(value, maxLength, maxBytes) {
  const clipped = value.slice(0, maxLength).replace(/[\uD800-\uDBFF]$/, '')
  const { read } = archiveFilenameEncoder.encodeInto(clipped, new Uint8Array(maxBytes))
  return clipped.slice(0, read)
}

/**
 * Convert an untrusted attachment name into a flat, portable ZIP entry name.
 * @param {unknown} value
 * @param {number} [index]
 * @returns {string}
 */
export function sanitizeArchiveFilename(value, index = 0) {
  const fallback = `file-${index + 1}`
  if (typeof value !== 'string') return fallback
  let name = value
    // In Unicode mode, this range matches only unpaired surrogates.
    .replace(/[\uD800-\uDFFF]/gu, '\uFFFD')
    .replace(/[<>:"/\\|?*\x00-\x1f\x7f]/g, '_')
    .replace(/[. ]+$/g, '')
    .trim()
  // Truncation/trim can expose a new unsafe suffix or a reserved basename.
  name = truncateArchiveFilename(name, ARCHIVE_FILENAME_MAX_LENGTH, ARCHIVE_FILENAME_MAX_BYTES)
    .replace(/[.\s]+$/u, '')
  if (!name || name === '.' || name === '..' || WINDOWS_RESERVED_NAME_RE.test(name)) name = fallback
  return name || fallback
}

/** @param {string} name */
function archiveFilenameKey(name) {
  // Filesystems such as APFS treat canonically equivalent names as one path.
  return name.normalize('NFC').toLocaleLowerCase('en-US')
}

/** @param {string} name @param {Set<string>} used */
function uniqueArchiveFilename(name, used) {
  const key = archiveFilenameKey(name)
  if (!used.has(key)) {
    used.add(key)
    return name
  }
  const dot = name.lastIndexOf('.')
  const stem = dot > 0 ? name.slice(0, dot) : name
  const extension = dot > 0 ? name.slice(dot) : ''
  for (let suffix = 2; ; suffix += 1) {
    const marker = ` (${suffix})`
    const availableLength = ARCHIVE_FILENAME_MAX_LENGTH - marker.length
    const availableBytes = ARCHIVE_FILENAME_MAX_BYTES - marker.length // The marker is ASCII.
    // Leave room for the collision suffix and at least an ASCII fallback stem.
    const safeExtension = truncateArchiveFilename(extension, availableLength - 1, availableBytes - 1)
      .replace(/[.\s]+$/u, '')
    const extensionBytes = archiveFilenameEncoder.encode(safeExtension).byteLength
    const safeStem = truncateArchiveFilename(
      stem, availableLength - safeExtension.length, availableBytes - extensionBytes,
    ) || '_'
    const candidate = `${safeStem}${marker}${safeExtension}`
    const candidateKey = archiveFilenameKey(candidate)
    if (!used.has(candidateKey)) {
      used.add(candidateKey)
      return candidate
    }
  }
}

/** @param {Response} response @param {AbortSignal} signal @param {{ value: number }} total */
async function readBoundedResponse(response, signal, total) {
  signal.throwIfAborted()
  const declared = Number(response.headers.get('content-length'))
  signal.throwIfAborted()
  if (Number.isFinite(declared) && declared > ARCHIVE_LIMITS.fileBytes) {
    throw new RangeError('Attachment exceeds the per-file ZIP limit')
  }

  if (!response.body?.getReader) {
    const blob = await response.blob()
    signal.throwIfAborted()
    if (blob.size > ARCHIVE_LIMITS.fileBytes || total.value + blob.size > ARCHIVE_LIMITS.totalBytes) {
      throw new RangeError('Attachment archive exceeds its size limit')
    }
    const bytes = await blob.arrayBuffer()
    signal.throwIfAborted()
    // The response is only admitted after the final asynchronous read.
    // A canceled blob must not update archive totals or enter zip.file().
    if (bytes.byteLength > ARCHIVE_LIMITS.fileBytes
      || total.value + bytes.byteLength > ARCHIVE_LIMITS.totalBytes) {
      throw new RangeError('Attachment archive exceeds its size limit')
    }
    const owned = new Uint8Array(bytes)
    total.value += owned.byteLength
    return owned
  }

  const reader = response.body.getReader()
  /** @type {Uint8Array[]} */
  const chunks = []
  let size = 0
  // In-flight bytes count against the hard total budget, but a failed
  // response must return its reservation so later valid files are not
  // rejected as if the discarded content were present in the archive.
  let reserved = 0
  let cancelled = false
  /** @param {unknown} reason */
  const cancelReader = reason => {
    if (cancelled) return
    cancelled = true
    // Closing an owned reader settles its pending read even when the fetch
    // adapter does not connect the response body to our AbortSignal. Cleanup
    // must not wait for an underlying source's cancellation Promise.
    try { void reader.cancel(reason).catch(() => {}) } catch {}
  }
  const onAbort = () => cancelReader(signal.reason)
  signal.addEventListener('abort', onAbort, { once: true })
  if (signal.aborted) onAbort()
  try {
    while (true) {
      signal.throwIfAborted()
      const { done, value } = await reader.read()
      signal.throwIfAborted()
      if (done) break
      if (!value) continue
      const chunkSize = value.byteLength
      if (size + chunkSize > ARCHIVE_LIMITS.fileBytes
        || total.value + chunkSize > ARCHIVE_LIMITS.totalBytes) {
        throw new RangeError('Attachment archive exceeds its size limit')
      }
      const copy = new Uint8Array(chunkSize)
      copy.set(value)
      chunks.push(copy)
      size += chunkSize
      total.value += chunkSize
      reserved += chunkSize
    }
    signal.throwIfAborted()
    const content = new Uint8Array(size)
    let offset = 0
    for (const chunk of chunks) {
      content.set(chunk, offset)
      offset += chunk.byteLength
    }
    return content
  } catch (error) {
    total.value -= reserved
    cancelReader(error)
    throw error
  } finally {
    signal.removeEventListener('abort', onAbort)
    try { reader.releaseLock?.() } catch {}
  }
}

/**
 * Download attachments and package them into one ZIP archive.
 * @param {Array<{url: string, name: string, size?: number}>} files
 * @param {{ signal: AbortSignal, ownerDocument?: Document }} context
 * @returns {Promise<void>}
 */
export async function downloadArchive(files, { signal, ownerDocument = globalThis.document }) {
  if (files.length > ARCHIVE_LIMITS.files) throw new RangeError('Too many attachments for one ZIP archive')
  signal.throwIfAborted()

  const usedNames = new Set()
  const entries = files.map((file, index) => ({
    url: sanitizeDownloadUrl(file.url),
    name: uniqueArchiveFilename(sanitizeArchiveFilename(file.name, index), usedNames),
    declaredSize: Number(file.size) || 0,
  })).filter(entry => entry.url)
  if (entries.some(entry => entry.declaredSize > ARCHIVE_LIMITS.fileBytes)) {
    throw new RangeError('Attachment exceeds the per-file ZIP limit')
  }

  const AbortControllerCtor = ownerDocument?.defaultView?.AbortController ?? AbortController
  const controller = new AbortControllerCtor()
  const abortOperation = () => controller.abort(signal.reason)
  signal.addEventListener('abort', abortOperation, { once: true })
  // File normalization occurs before the listener can be registered.
  // A caller canceled during a URL/name getter has no event to replay.
  if (signal.aborted) abortOperation()
  const operationSignal = controller.signal

  try {
    operationSignal.throwIfAborted()
    const JSZip = await loadZipRuntime()
    operationSignal.throwIfAborted()
    const zip = new JSZip()
    const view = ownerDocument?.defaultView
    const fetchFn = view?.fetch ? view.fetch.bind(view) : fetch
    const total = { value: 0 }
    let cursor = 0
    let archived = 0
    const workers = Array.from({ length: Math.min(ARCHIVE_LIMITS.concurrency, entries.length) }, async () => {
      while (cursor < entries.length) {
        const entry = entries[cursor++]
        operationSignal.throwIfAborted()
        // Once a read has completed, its reserved bytes belong to the file
        // only if ZIP insertion completes. Failed files release that lease.
        let admittedBytes = 0
        try {
          const response = await fetchFn(entry.url, { signal: operationSignal })
          operationSignal.throwIfAborted()
          if (!response.ok) continue
          const bytes = await readBoundedResponse(response, operationSignal, total)
          admittedBytes = bytes.byteLength
          // An asynchronous source can settle after cancellation even when
          // the underlying fetch/body reader ignores AbortSignal.
          operationSignal.throwIfAborted()
          zip.file(entry.name, bytes)
          operationSignal.throwIfAborted()
          archived += 1
          admittedBytes = 0
        } catch (error) {
          if (admittedBytes) total.value -= admittedBytes
          if (error instanceof RangeError) {
            controller.abort(error)
            throw error
          }
          if (operationSignal.aborted) {
            if (signal.aborted) signal.throwIfAborted()
            throw operationSignal.reason ?? error
          }
          // Keep the previous partial-archive behaviour for individual network failures.
        }
      }
    })
    await Promise.all(workers)
    if (!archived) throw new Error('No attachments could be added to the ZIP archive')
    operationSignal.throwIfAborted()
    const archiveBytes = await zip.generateAsync({ type: 'uint8array' })
    operationSignal.throwIfAborted()
    const BlobCtor = view?.Blob ?? Blob
    const URLCtor = view?.URL ?? URL
    const archiveBuffer = new ArrayBuffer(archiveBytes.byteLength)
    new Uint8Array(archiveBuffer).set(archiveBytes)
    const blob = new BlobCtor([archiveBuffer], { type: 'application/zip' })
    // Constructing a host Blob may synchronously cancel the request.
    operationSignal.throwIfAborted()
    const url = URLCtor.createObjectURL(blob)
    let released = false
    const releaseUrl = () => {
      if (released) return
      released = true
      // A failed URL revocation must not replace a download/publication error
      // or escape later from a scheduled timer callback.
      try { URLCtor.revokeObjectURL(url) } catch {}
    }
    try {
      // The owner URL factory, DOM creation, and attribute setters may
      // synchronously abort an otherwise completed async download. Do not
      // grant a revoked request authority to publish/click a new anchor.
      operationSignal.throwIfAborted()
      const a = ownerDocument.createElement('a')
      operationSignal.throwIfAborted()
      setSafeUrlAttribute(a, 'href', url, 'download')
      operationSignal.throwIfAborted()
      a.download = 'files.zip'
      operationSignal.throwIfAborted()
      a.click()
      operationSignal.throwIfAborted()
      // Delay revocation for a successful click so the browser can acquire
      // the archive. If publishing or scheduling fails, release immediately.
      if (view?.setTimeout) view.setTimeout(releaseUrl, 0)
      else setTimeout(releaseUrl, 0)
    } catch (error) {
      releaseUrl()
      throw error
    }
  } finally {
    signal.removeEventListener('abort', abortOperation)
    controller.abort()
  }
}

/**
 * Create the attachment-list renderer and its archive-download lifecycle.
 * @param {string} classPrefix
 * @param {Record<string, import('../../../shared/localeTypes').LocaleValue>} locale
 * @returns {import('../../runtimeTypes.js').BlockRendererDefinition<import('../../../shared/blockDataTypes.js').AttachesBlock>}
 */
export function createAttachesRenderer(classPrefix, locale) {
  const cls = classPrefix
  /** @type {WeakMap<HTMLElement, AbortController>} */
  const archiveRequests = new WeakMap()
  /** @type {WeakSet<HTMLElement>} */
  const liveElements = new WeakSet()
  /** @type {WeakMap<HTMLElement, () => void>} */
  const groupDisposers = new WeakMap()
  /** @param {string} key @param {string} fallback */
  const t = (key, fallback) => localeText(locale, key, fallback)
  /** @param {string} key @param {number} count @param {string} fallback */
  const p = (key, count, fallback) => localePluralText(locale, key, count, fallback)

  return {
    type: 'attaches',
    schema: attachesDataSchema,
    styles: [styles],

    render(block, _parseInline, context = { ownerDocument: globalThis.document }) {
      const files = block.data.files.filter(file => file.url)
      const variant = block.data.variant

      const ownerDocument = context.ownerDocument
      const wrapper = ownerDocument.createElement('div')
      wrapper.className = `${cls}-attaches`
      liveElements.add(wrapper)
      if (files.length === 0) return wrapper

      switch (variant) {
        case 'b': renderPills(wrapper, files, cls, t); break
        case 'f': renderNotion(wrapper, files, cls, t); break
        case 'g': renderMaterial(wrapper, files, cls, t); break
        default:
          if (files.length === 1) wrapper.appendChild(buildCardA(files[0], cls, t, ownerDocument))
          else {
            const group = buildGroupA(files, cls, t, p, ownerDocument, () => {
              if (!liveElements.has(wrapper)) return
              const retired = archiveRequests.get(wrapper)
              const AbortControllerCtor = ownerDocument.defaultView?.AbortController ?? AbortController
              const controller = new AbortControllerCtor()
              archiveRequests.set(wrapper, controller)
              // Abort observers can destroy this output or request a newer ZIP.
              // Publish this reservation first so either action can revoke it.
              retired?.abort()
              if (!liveElements.has(wrapper) || controller.signal.aborted
                || archiveRequests.get(wrapper) !== controller) return
              downloadArchive(files, { signal: controller.signal, ownerDocument }).catch(error => {
                if (controller.signal.aborted) return
                const CustomEventCtor = ownerDocument.defaultView?.CustomEvent ?? CustomEvent
                wrapper.dispatchEvent(new CustomEventCtor('rector:archive-error', { detail: { error } }))
              }).finally(() => {
                if (archiveRequests.get(wrapper) === controller) archiveRequests.delete(wrapper)
              })
            })
            groupDisposers.set(wrapper, group.dispose)
            try { wrapper.appendChild(group.element) }
            catch (error) {
              liveElements.delete(wrapper)
              groupDisposers.delete(wrapper)
              group.dispose()
              throw error
            }
          }
          break
      }

      return wrapper
    },

    destroy(wrapper) {
      liveElements.delete(wrapper)
      const retired = archiveRequests.get(wrapper)
      archiveRequests.delete(wrapper)
      const dispose = groupDisposers.get(wrapper)
      groupDisposers.delete(wrapper)
      try { dispose?.() } finally { retired?.abort() }
    },
  }
}

// ── Variant A: Minimal ──────────────────────────────────────────────────────

/**
 * @param {{ url: string, name: string, size: number, extension: string }} file
 * @param {string} cls
 * @param {(key: string, fallback: string) => string} t
 * @param {Document} ownerDocument
 */
function buildCardA(file, cls, t, ownerDocument) {
  const card = ownerDocument.createElement('div')
  card.className = `${cls}-attaches__card`
  card.appendChild(buildIconA(file, cls, ownerDocument))

  const info = ownerDocument.createElement('div')
  info.className = `${cls}-attaches__info`
  const name = ownerDocument.createElement('div')
  name.className = `${cls}-attaches__name`
  name.textContent = file.name || t('renderer.attaches.file', 'File')
  info.appendChild(name)
  if (file.size) { const m = ownerDocument.createElement('div'); m.className = `${cls}-attaches__meta`; m.textContent = formatSize(file.size); info.appendChild(m) }
  card.appendChild(info)

  const dl = ownerDocument.createElement('a')
  dl.className = `${cls}-attaches__download`
  setSafeUrlAttribute(dl, 'href', file.url, 'download'); dl.download = file.name || ''; dl.textContent = t('renderer.attaches.download', 'Download')
  card.appendChild(dl)

  return card
}

/** Variant A icon: default file SVG + extension badge */
function buildIconA(/** @type {{ extension: string }} */ file, /** @type {string} */ cls, /** @type {Document} */ ownerDocument) {
  const wrap = ownerDocument.createElement('div')
  wrap.className = `${cls}-attaches__icon`
  setTrustedHtml(wrap, ICON_FILE_DEFAULT)
  const ext = (file.extension || '').toLowerCase()
  if (ext) {
    const badge = ownerDocument.createElement('span')
    badge.className = `${cls}-attaches__ext`
    badge.textContent = ext.toUpperCase()
    const color = EXT_COLORS[ext]
    if (color) badge.style.backgroundColor = color
    wrap.appendChild(badge)
  }
  return wrap
}

/**
 * @param {Array<{url: string, name: string, size: number, extension: string}>} files
 * @param {string} cls
 * @param {(key: string, fallback: string) => string} t
 * @param {(key: string, count: number, fallback: string) => string} p
 * @param {Document} ownerDocument
 * @param {() => void} onDownloadArchive
 */
function buildGroupA(files, cls, t, p, ownerDocument, onDownloadArchive) {
  const group = ownerDocument.createElement('div')
  group.className = `${cls}-attaches__group`

  const header = ownerDocument.createElement('div')
  header.className = `${cls}-attaches__group-header`
  const iconWrap = ownerDocument.createElement('div')
  iconWrap.className = `${cls}-attaches__icon`
  setTrustedHtml(iconWrap, ICON_FILE_DEFAULT)
  const info = ownerDocument.createElement('div')
  info.className = `${cls}-attaches__info`
  const count = ownerDocument.createElement('div')
  count.className = `${cls}-attaches__name`
  count.textContent = `${files.length} ${p('renderer.attaches.files', files.length, 'files')}`
  info.appendChild(count)
  const meta = ownerDocument.createElement('div')
  meta.className = `${cls}-attaches__meta`
  const totalSize = files.reduce((s, f) => s + (f.size || 0), 0)
  if (totalSize) { const sz = ownerDocument.createElement('span'); sz.textContent = formatSize(totalSize); meta.appendChild(sz) }
  const archiveLink = ownerDocument.createElement('a')
  archiveLink.className = `${cls}-attaches__download`
  archiveLink.href = '#'; archiveLink.textContent = t('renderer.attaches.downloadZip', 'Download ZIP')
  meta.appendChild(archiveLink)
  info.appendChild(meta)
  const chevron = ownerDocument.createElement('button')
  chevron.type = 'button'
  chevron.className = `${cls}-attaches__chevron`
  setTrustedHtml(chevron, ICON_CHEVRON)
  chevron.setAttribute('aria-label', t('renderer.attaches.toggle', 'Show or hide files'))
  chevron.setAttribute('aria-expanded', 'false')
  header.append(iconWrap, info, chevron)

  const body = ownerDocument.createElement('div')
  body.className = `${cls}-attaches__group-body`
  body.id = `rector-attaches-group-${++groupSequence}`
  chevron.setAttribute('aria-controls', body.id)
  for (const file of files) {
    const row = ownerDocument.createElement('div')
    row.className = `${cls}-attaches__row`
    const fname = ownerDocument.createElement('a')
    fname.className = `${cls}-attaches__row-name`
    setSafeUrlAttribute(fname, 'href', file.url, 'download'); fname.download = file.name || ''; fname.textContent = file.name || t('renderer.attaches.file', 'File')
    row.appendChild(fname)
    if (file.size) { const sz = ownerDocument.createElement('span'); sz.className = `${cls}-attaches__row-size`; sz.textContent = formatSize(file.size); row.appendChild(sz) }
    const dl = ownerDocument.createElement('a')
    dl.className = `${cls}-attaches__download`
    setSafeUrlAttribute(dl, 'href', file.url, 'download'); dl.download = file.name || ''; dl.textContent = t('renderer.attaches.download', 'Download')
    row.appendChild(dl)
    body.appendChild(row)
  }

  const toggle = () => {
    const open = body.classList.toggle(`${cls}-attaches__group-body--open`)
    chevron.classList.toggle(`${cls}-attaches__chevron--open`, open)
    if (cls !== 'editor' && body.classList.contains('editor-attaches__group-body')) {
      body.classList.toggle('editor-attaches__group-body--open', open)
    }
    if (cls !== 'editor' && chevron.classList.contains('editor-attaches__chevron')) {
      chevron.classList.toggle('editor-attaches__chevron--open', open)
    }
    chevron.setAttribute('aria-expanded', String(open))
  }
  /** @param {MouseEvent} event */
  const onHeader = event => {
    const AnchorCtor = group.ownerDocument.defaultView?.HTMLAnchorElement
    if (AnchorCtor && event.target instanceof AnchorCtor) return
    toggle()
  }
  /** @param {MouseEvent} event */
  const onChevron = event => {
    event.stopPropagation()
    toggle()
  }
  /** @param {MouseEvent} event */
  const onArchive = event => {
    event.preventDefault()
    event.stopPropagation()
    onDownloadArchive()
  }
  const dispose = () => {
    header.removeEventListener('click', onHeader)
    chevron.removeEventListener('click', onChevron)
    archiveLink.removeEventListener('click', onArchive)
    // The retired ZIP action has no destination; leave authored file links alone.
    if (archiveLink.getAttribute('href') === '#') archiveLink.removeAttribute('href')
  }

  group.append(header, body)
  try {
    header.addEventListener('click', onHeader)
    chevron.addEventListener('click', onChevron)
    archiveLink.addEventListener('click', onArchive)
  } catch (error) {
    dispose()
    throw error
  }
  return { element: group, dispose }
}

// ── Variant B: Pill ─────────────────────────────────────────────────────────

/**
 * @param {HTMLElement} wrapper
 * @param {Array<{url: string, name: string, size: number, extension: string}>} files
 * @param {string} cls
 * @param {(key: string, fallback: string) => string} t
 */
function renderPills(wrapper, files, cls, t) {
  const ownerDocument = wrapper.ownerDocument
  const container = ownerDocument.createElement('div')
  container.className = `${cls}-attaches__pills`
  for (const file of files) {
    const pill = ownerDocument.createElement('a')
    pill.className = `${cls}-attaches__pill`
    setSafeUrlAttribute(pill, 'href', file.url, 'download'); pill.download = file.name || ''
    const ic = ownerDocument.createElement('div')
    ic.className = `${cls}-attaches__pill-icon`
    setTrustedHtml(ic, '<svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path stroke="none" d="M0 0h24v24H0z" fill="none"/><path d="M14 3v4a1 1 0 0 0 1 1h4"/><path d="M17 21h-10a2 2 0 0 1 -2 -2v-14a2 2 0 0 1 2 -2h7l5 5v11a2 2 0 0 1 -2 2"/></svg>')
    pill.appendChild(ic)
    const name = ownerDocument.createElement('span')
    name.textContent = file.name || t('renderer.attaches.file', 'File')
    pill.appendChild(name)
    if (file.size) { const sz = ownerDocument.createElement('span'); sz.className = `${cls}-attaches__pill-size`; sz.textContent = formatSize(file.size); pill.appendChild(sz) }
    container.appendChild(pill)
  }
  wrapper.appendChild(container)
}

// ── Variant F: Notion ───────────────────────────────────────────────────────

/**
 * @param {HTMLElement} wrapper
 * @param {Array<{url: string, name: string, size: number, extension: string}>} files
 * @param {string} cls
 * @param {(key: string, fallback: string) => string} t
 */
function renderNotion(wrapper, files, cls, t) {
  const ownerDocument = wrapper.ownerDocument
  const table = ownerDocument.createElement('div')
  table.className = `${cls}-attaches__notion`
  for (const file of files) {
    const row = ownerDocument.createElement('div')
    row.className = `${cls}-attaches__notion-row`
    const name = ownerDocument.createElement('a')
    name.className = `${cls}-attaches__notion-name`
    setSafeUrlAttribute(name, 'href', file.url, 'download'); name.download = file.name || ''; name.textContent = file.name || t('renderer.attaches.file', 'File')
    row.appendChild(name)
    const ext = (file.extension || '').toUpperCase()
    if (ext) {
      const tag = ownerDocument.createElement('span')
      tag.className = `${cls}-attaches__notion-tag`
      tag.textContent = ext
      const color = EXT_COLORS[file.extension?.toLowerCase()]
      if (color) { tag.style.backgroundColor = `${color}20`; tag.style.color = color }
      row.appendChild(tag)
    }
    if (file.size) { const sz = ownerDocument.createElement('span'); sz.className = `${cls}-attaches__notion-size`; sz.textContent = formatSize(file.size); row.appendChild(sz) }
    table.appendChild(row)
  }
  wrapper.appendChild(table)
}

// ── Variant G: Material ─────────────────────────────────────────────────────

/**
 * @param {HTMLElement} wrapper
 * @param {Array<{url: string, name: string, size: number, extension: string}>} files
 * @param {string} cls
 * @param {(key: string, fallback: string) => string} t
 */
function renderMaterial(wrapper, files, cls, t) {
  const ownerDocument = wrapper.ownerDocument
  const stack = ownerDocument.createElement('div')
  stack.className = `${cls}-attaches__material`
  for (const file of files) {
    const card = ownerDocument.createElement('div')
    card.className = `${cls}-attaches__material-card`
    const iconWrap = ownerDocument.createElement('div')
    iconWrap.className = `${cls}-attaches__material-icon`
    setTrustedHtml(iconWrap, getFileIcon(file.extension).svg)
    card.appendChild(iconWrap)
    const info = ownerDocument.createElement('div')
    info.className = `${cls}-attaches__info`
    const name = ownerDocument.createElement('div')
    name.className = `${cls}-attaches__name`
    name.textContent = file.name || t('renderer.attaches.file', 'File')
    info.appendChild(name)
    if (file.size) { const m = ownerDocument.createElement('div'); m.className = `${cls}-attaches__meta`; m.textContent = formatSize(file.size); info.appendChild(m) }
    card.appendChild(info)
    const dl = ownerDocument.createElement('a')
    dl.className = `${cls}-attaches__material-dl`
    setSafeUrlAttribute(dl, 'href', file.url, 'download'); dl.download = file.name || ''; setTrustedHtml(dl, ICON_DL)
    dl.setAttribute('aria-label', `${t('renderer.attaches.download', 'Download')}: ${file.name || t('renderer.attaches.file', 'File')}`)
    card.appendChild(dl)
    stack.appendChild(card)
  }
  wrapper.appendChild(stack)
}
