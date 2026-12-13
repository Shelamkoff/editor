// @ts-check
import { setTrustedHtml } from '../../shared/sanitize/sanitizeHtml.js'
import { createSvgIcon } from '../../shared/editorIcons.js'
import { createPluginLayer } from './layer.js'

const closeIcon = createSvgIcon('<path d="M18 6l-12 12M6 6l12 12"/>', 18)
const tabStops = 'button:not(:disabled), input:not(:disabled), select:not(:disabled), textarea:not(:disabled), summary, a[href], iframe, [tabindex]:not([tabindex="-1"])'

/**
 * Create a settings drawer owned by the mounted plugin view.
 * @param {{ wrapper:HTMLElement, trigger:HTMLButtonElement, signal:AbortSignal, title:string, closeLabel:string, onClose:()=>void }} options
 * @returns {{ element:HTMLDivElement, dialog:HTMLDivElement, content:HTMLDivElement, signal:AbortSignal, open:()=>void, close:(restoreFocus?:boolean)=>void }}
 */
export function createSettingsDrawer({ wrapper, trigger, signal, title, closeLabel, onClose }) {
  const document = wrapper.ownerDocument
  const Controller = document.defaultView?.AbortController ?? AbortController
  const lifetime = new Controller()
  const element = document.createElement('div')
  element.className = 'oe-settings-drawer locus-dialog locus-dialog--drawer'
  element.dataset.side = 'right'
  const canPopover = typeof element.showPopover === 'function'
  if (canPopover) element.setAttribute('popover', 'manual')
  const backdrop = document.createElement('div')
  backdrop.className = 'oe-settings-drawer__backdrop'
  backdrop.setAttribute('aria-hidden', 'true')
  const dialog = document.createElement('div')
  dialog.className = 'oe-settings-drawer__dialog locus-dialog__panel'
  dialog.tabIndex = -1
  dialog.setAttribute('role', 'dialog')
  dialog.setAttribute('aria-modal', 'true')
  dialog.setAttribute('aria-label', title)

  const header = document.createElement('header')
  header.className = 'oe-settings-drawer__header locus-dialog__header'
  const heading = document.createElement('h2')
  heading.className = 'locus-dialog__title'
  heading.textContent = title
  const closeButton = document.createElement('button')
  closeButton.type = 'button'
  closeButton.className = 'oe-settings-drawer__close locus-dialog__close oe-plugin-action oe-action-btn--icon'
  closeButton.setAttribute('aria-label', closeLabel)
  setTrustedHtml(closeButton, closeIcon)
  closeButton.querySelector('svg')?.setAttribute('aria-hidden', 'true')
  const content = document.createElement('div')
  content.className = 'oe-settings-drawer__content locus-dialog__body'
  header.append(heading, closeButton)
  dialog.append(header, content)
  element.append(backdrop, dialog)

  const listeners = { signal: lifetime.signal }
  const close = (restoreFocus = true) => {
    if (lifetime.signal.aborted) return
    const hadFocus = dialog.contains(document.activeElement)
    trigger.setAttribute('aria-expanded', 'false')
    lifetime.abort()
    if (element.parentNode === wrapper) element.remove()
    onClose()
    if (restoreFocus && hadFocus && !signal.aborted && trigger.isConnected
        && document.activeElement === document.body && trigger.getAttribute('aria-expanded') === 'false') {
      trigger.focus({ preventScroll: true })
    }
  }
  signal.addEventListener('abort', () => close(false), { ...listeners, once: true })
  closeButton.addEventListener('click', () => close(), listeners)
  backdrop.addEventListener('mousedown', event => event.preventDefault(), listeners)
  backdrop.addEventListener('click', () => close(), listeners)
  dialog.addEventListener('keydown', event => {
    if (event.isComposing || event.keyCode === 229) return
    if (event.key === 'Escape') {
      event.preventDefault()
      event.stopPropagation()
      close()
    } else if (event.key === 'Tab') {
      const controls = [...dialog.querySelectorAll(tabStops)].filter(control =>
        control.getClientRects().length && !control.closest('[hidden],[inert]'))
      const first = controls[0], last = controls.at(-1)
      const focused = document.activeElement
      if (event.shiftKey ? focused === first || focused === dialog : focused === last) {
        event.preventDefault()
        const next = /** @type {HTMLElement} */ (event.shiftKey ? last : first)
        next?.focus()
      }
    }
  }, listeners)

  const open = () => {
    if (signal.aborted || lifetime.signal.aborted || element.parentNode) return
    wrapper.appendChild(element)
    trigger.setAttribute('aria-expanded', 'true')
    if (canPopover) {
      element.showPopover()
      if (!element.matches(':popover-open')) {
        close(false)
        return
      }
    } else {
      createPluginLayer(wrapper, lifetime.signal).open()
    }
    if (lifetime.signal.aborted) return
    document.addEventListener('focusin', event => {
      if (!event.composedPath().includes(element)) close(false)
    }, { ...listeners, capture: true })
    closeButton.focus({ preventScroll: true })
  }
  return { element, dialog, content, signal: lifetime.signal, open, close }
}
