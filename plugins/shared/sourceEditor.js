import { createSvgIcon } from '../../shared/editorIcons.js'
import { setTrustedHtml } from '../../shared/sanitize/sanitizeHtml.js'
import { createPluginLayer } from './layer.js'

/**
 * @typedef {Object} SourceEditorSurface
 * @property {HTMLElement} root
 * @property {HTMLButtonElement} backdrop
 * @property {HTMLFormElement} panel
 * @property {HTMLHeadingElement} title
 * @property {HTMLSpanElement} labelText
 * @property {HTMLInputElement | HTMLTextAreaElement} field
 * @property {HTMLDivElement} error
 * @property {HTMLButtonElement} cancel
 * @property {HTMLButtonElement} submit
 * @property {AbortSignal} signal
 * @property {{ open: () => void, close: () => void }} layer
 * @property {() => void} destroy
 */

/** @type {WeakMap<HTMLElement, { close: (restoreFocus?: boolean) => void, surface: SourceEditorSurface }>} */
const activeEditors = new WeakMap()

const cancelIcon = createSvgIcon('<path d="m6 6 12 12M6 18 18 6"/>', 14)
const applyIcon = createSvgIcon('<path d="m5 12 4 4L19 6"/>', 14)

/** @param {HTMLButtonElement} button @param {string} icon @param {string} label */
function setActionLabel(button, icon, label) {
  setTrustedHtml(button, icon)
  button.querySelector('svg')?.setAttribute('aria-hidden', 'true')
  button.append(' ', label)
}

/** @type {WeakMap<HTMLElement, Map<'url' | 'html', SourceEditorSurface>>} */
const surfaces = new WeakMap()

/**
 * @typedef {Object} SourceEditorConfig
 * @property {HTMLElement} wrapper Plugin wrapper that owns the editor.
 * @property {AbortSignal} signal Plugin render lifecycle signal.
 * @property {'url' | 'html'} kind Source value kind.
 * @property {string} title Dialog title.
 * @property {string} label Accessible field label.
 * @property {string} placeholder Field placeholder.
 * @property {string} submitText Submit button label.
 * @property {string} cancelText Cancel button label.
 * @property {string} invalidText Validation error.
 * @property {(value: string) => string} normalize Sanitizes and validates input.
 * @property {(value: string) => void} onSubmit Receives the normalized value.
 */

/**
 * Build URL/HTML forms while the owning plugin view is rendered so their
 * first style and layout pass does not happen in the user's click handler.
 *
 * @param {HTMLElement} wrapper Plugin wrapper that owns the editor.
 * @param {AbortSignal} signal Plugin render lifecycle signal.
 * @param {Array<'url' | 'html'>} kinds Forms used by the current plugin view.
 * @returns {void}
 */
export function preloadSourceEditor(wrapper, signal, kinds) {
  if (signal.aborted) return
  for (const kind of new Set(kinds)) ensureSurface(wrapper, signal, kind)
}

/**
 * Retire a source dialog after its block leaves authoring mode.
 * @param {HTMLElement} wrapper
 * @returns {void}
 */
export function closeSourceEditor(wrapper) {
  activeEditors.get(wrapper)?.close(false)
}

/**
 * Open an editor-owned URL or HTML input surface without relying on native
 * browser prompts.
 *
 * @param {SourceEditorConfig} config Source editor configuration.
 * @returns {{ close: () => void }}
 */
export function openSourceEditor(config) {
  if (config.signal.aborted) return { close() {} }
  activeEditors.get(config.wrapper)?.close()
  // Closing restores focus and can synchronously open a newer editor.
  // Never overwrite that reentrant successor with an older pending open.
  if (config.signal.aborted || activeEditors.has(config.wrapper)) return { close() {} }

  const surface = ensureSurface(config.wrapper, config.signal, config.kind)
  if (!surface) return { close() {} }
  const returnFocus = config.wrapper.ownerDocument.activeElement
  const view = config.wrapper.ownerDocument.defaultView
  const AbortControllerCtor = view?.AbortController ?? AbortController
  const controller = new AbortControllerCtor()
  const { root, backdrop, panel, title, labelText, field, error, cancel, submit } = surface
  backdrop.setAttribute('aria-label', config.cancelText)
  panel.setAttribute('aria-label', config.title)
  title.textContent = config.title
  labelText.textContent = config.label
  field.value = ''
  field.placeholder = config.placeholder
  field.removeAttribute('aria-invalid')
  error.textContent = ''
  error.hidden = true
  setActionLabel(cancel, cancelIcon, config.cancelText)
  setActionLabel(submit, applyIcon, config.submitText)
  setSurfaceVisible(surface, true)
  surface.layer.open()

  let closed = false
  const close = (restoreFocus = true) => {
    if (closed) return
    closed = true
    if (activeEditors.get(config.wrapper)?.close === close) activeEditors.delete(config.wrapper)
    controller.abort()
    // An abort observer can reopen the same cached surface while closing.
    if (activeEditors.get(config.wrapper)?.surface === surface) return
    surface.layer.close()
    const focused = config.wrapper.ownerDocument.activeElement
    if (focused && root.contains(focused)) {
      if (!restoreFocus) {
        if ('blur' in focused && typeof focused.blur === 'function') focused.blur()
      } else if (!config.signal.aborted && config.wrapper.isConnected) {
        const target = returnFocus?.isConnected && config.wrapper.contains(returnFocus)
          && !returnFocus.closest('[hidden],[inert]') && returnFocus.getClientRects().length
          ? returnFocus : config.wrapper
        if ('focus' in target && typeof target.focus === 'function') target.focus({ preventScroll: true })
        else config.wrapper.focus({ preventScroll: true })
      }
    }
    // Restoring focus can also reopen the surface for a new session.
    if (activeEditors.get(config.wrapper)?.surface !== surface) setSurfaceVisible(surface, false)
  }
  activeEditors.set(config.wrapper, { close, surface })

  const dismiss = () => close()
  config.signal.addEventListener('abort', dismiss, { once: true, signal: controller.signal })
  backdrop.addEventListener('click', dismiss, { signal: controller.signal })
  cancel.addEventListener('click', dismiss, { signal: controller.signal })
  root.addEventListener('keydown', (event) => {
    if (event.isComposing || event.keyCode === 229) {
      if (event.key === 'Escape') event.stopPropagation()
      else if (config.kind === 'url' && event.key === 'Enter') event.preventDefault()
      return
    }
    if (event.key === 'Escape') {
      event.preventDefault()
      event.stopPropagation()
      close()
    }
  }, { signal: controller.signal })
  panel.addEventListener('submit', (event) => {
    event.preventDefault()
    let value = ''
    try {
      value = config.normalize(field.value)
    } catch {
      value = ''
    }
    // normalize() is consumer supplied and can reenter the editor: it may
    // dispose this owner or open a successor while this submit is in flight.
    // Neither success nor validation feedback may outlive this form session.
    if (closed || config.signal.aborted) return
    if (!value) {
      error.textContent = config.invalidText
      error.hidden = false
      field.setAttribute('aria-invalid', 'true')
      field.focus()
      return
    }
    close()
    if (config.signal.aborted) return
    config.onSubmit(value)
  }, { signal: controller.signal })
  field.addEventListener('input', () => {
    error.hidden = true
    field.removeAttribute('aria-invalid')
  }, { signal: controller.signal })

  queueMicrotask(() => {
    if (!closed) field.focus({ preventScroll: true })
  })

  return { close }
}

/**
 * @param {HTMLElement} wrapper
 * @param {AbortSignal} signal
 * @param {'url' | 'html'} kind
 * @returns {SourceEditorSurface | null}
 */
function ensureSurface(wrapper, signal, kind) {
  if (signal.aborted) return null

  let owned = surfaces.get(wrapper)
  if (!owned) {
    owned = new Map()
    surfaces.set(wrapper, owned)
  }

  const cached = owned.get(kind)
  if (cached?.signal === signal && cached.root.parentNode === wrapper) return cached
  cached?.destroy()
  // Retiring the last old surface removes the wrapper's cache entry. Keep
  // the replacement reachable even when it reuses the same per-kind map.
  surfaces.set(wrapper, owned)

  const ownerDocument = wrapper.ownerDocument
  const root = ownerDocument.createElement('div')
  root.className = 'oe-source-editor oe-source-editor--preloaded'
  root.dataset.oeSourceEditor = kind
  root.setAttribute('aria-hidden', 'true')
  root.inert = true

  const backdrop = ownerDocument.createElement('button')
  backdrop.type = 'button'
  backdrop.className = 'oe-source-editor__backdrop'
  backdrop.setAttribute('aria-label', 'Cancel')
  backdrop.tabIndex = -1

  const panel = ownerDocument.createElement('form')
  panel.className = 'oe-source-editor__panel'
  panel.noValidate = true
  panel.setAttribute('role', 'dialog')
  panel.setAttribute('aria-modal', 'true')
  panel.setAttribute('aria-label', 'Source')

  const title = ownerDocument.createElement('h3')
  title.className = 'oe-source-editor__title'
  title.textContent = 'Source'

  const label = ownerDocument.createElement('label')
  label.className = 'oe-source-editor__label'
  const labelText = ownerDocument.createElement('span')
  labelText.textContent = 'Source'

  /** @type {HTMLInputElement | HTMLTextAreaElement} */
  let field
  if (kind === 'html') {
    const textarea = ownerDocument.createElement('textarea')
    textarea.rows = 6
    textarea.spellcheck = false
    field = textarea
  } else {
    const input = ownerDocument.createElement('input')
    input.type = 'url'
    input.inputMode = 'url'
    input.setAttribute('autocomplete', 'url')
    field = input
  }
  field.className = 'oe-source-editor__field'
  field.required = true
  label.append(labelText, field)

  const error = ownerDocument.createElement('div')
  error.className = 'oe-source-editor__error'
  error.setAttribute('role', 'alert')
  error.hidden = true

  const actions = ownerDocument.createElement('div')
  actions.className = 'oe-source-editor__actions'

  const cancel = ownerDocument.createElement('button')
  cancel.type = 'button'
  cancel.className = 'oe-source-editor__button oe-plugin-action oe-source-editor__button--secondary'
  cancel.textContent = 'Cancel'

  const submit = ownerDocument.createElement('button')
  submit.type = 'submit'
  submit.className = 'oe-source-editor__button oe-plugin-action oe-source-editor__button--primary'
  submit.textContent = 'Insert'

  actions.append(cancel, submit)
  panel.append(title, label, error, actions)
  root.append(backdrop, panel)
  wrapper.appendChild(root)

  // A surface can be replaced many times within one block lifetime. Its
  // listeners must end with that surface, not only when the block is removed.
  const AbortControllerCtor = ownerDocument.defaultView?.AbortController ?? AbortController
  const controller = new AbortControllerCtor()
  const layer = createPluginLayer(wrapper, controller.signal)
  /** @type {SourceEditorSurface} */
  let surface
  let destroyed = false
  const destroy = () => {
    if (destroyed) return
    destroyed = true
    signal.removeEventListener('abort', destroy)
    const active = activeEditors.get(wrapper)
    if (active?.surface === surface) active.close()
    controller.abort()
    // Only this wrapper owns the preloaded DOM. A different application
    // may have reparented it; revocation must not remove its new owner's node.
    if (root.parentNode === wrapper) root.remove()
    if (owned?.get(kind) === surface) owned.delete(kind)
    if (owned?.size === 0) surfaces.delete(wrapper)
  }
  surface = {
    root,
    backdrop,
    panel,
    title,
    labelText,
    field,
    error,
    cancel,
    submit,
    signal,
    layer,
    destroy,
  }
  owned.set(kind, surface)
  signal.addEventListener('abort', destroy, { once: true })
  return surface
}

/**
 * @param {SourceEditorSurface} surface
 * @param {boolean} visible
 * @returns {void}
 */
function setSurfaceVisible(surface, visible) {
  surface.root.classList.toggle('oe-source-editor--preloaded', !visible)
  surface.root.setAttribute('aria-hidden', String(!visible))
  surface.root.inert = !visible
}
