// @ts-check

/**
 * Format the tool's shortcut for the platform of its owning document.
 * @param {string} combo
 * @param {Pick<Navigator, 'userAgent' | 'platform'>} navigator
 * @returns {string}
 */
export function formatShortcut(combo, navigator) {
  if (!combo) return ''
  const isMac = /Mac|iPhone|iPad/.test(navigator?.userAgent || navigator?.platform || '')
  const names = { Mod: isMac ? '⌘' : 'Ctrl', Shift: isMac ? '⇧' : 'Shift', Alt: isMac ? '⌥' : 'Alt' }
  return combo.split('+').map(part => names[part] ?? part).join(isMac ? '' : '+')
}

let nextTooltipId = 0

/** Editor-owned presentation; never reads or changes the document selection. */
export class Tooltip {
  #root
  #element
  #window
  #listeners
  #timer = null
  #timerEpoch = 0
  #anchor = null
  #pendingAnchor = null
  #destroyed = false

  /** @param {HTMLElement} root */
  constructor(root) {
    this.#root = root
    this.#window = root.ownerDocument.defaultView
    this.#listeners = new this.#window.AbortController()
    this.#element = root.ownerDocument.createElement('div')
    this.#element.className = 'oe-tooltip'
    this.#element.id = 'oe-tooltip-' + ++nextTooltipId
    this.#element.setAttribute('role', 'tooltip')
    this.#element.style.display = 'none'
    root.append(this.#element)
    const signal = this.#listeners.signal
    root.addEventListener('mousedown', () => this.hide(), { capture: true, signal })
    root.ownerDocument.addEventListener('scroll', () => this.hide(), { capture: true, signal })
    this.#window.addEventListener('resize', () => this.hide(), { signal })
  }

  /** @param {HTMLElement} anchor @param {() => string} label @param {string} [shortcut] */
  bind(anchor, label, shortcut = '') {
    const signal = this.#listeners.signal
    const show = () => {
      // A label getter may synchronously open another tooltip or destroy this
      // presenter. The older event must never claim the resulting successor.
      if (this.#destroyed) return
      const priorEpoch = this.#timerEpoch
      let presenting = false
      try {
        const title = label()
        if (this.#destroyed || priorEpoch !== this.#timerEpoch) return
        presenting = true
        this.show(anchor, title, shortcut)
      }
      catch (error) {
        // A failing label may have installed a newer presentation before
        // throwing. Its obsolete error path cannot dismiss that owner.
        if (!this.#destroyed && (presenting || priorEpoch === this.#timerEpoch)) this.hide()
        try { console.warn('[Tooltip] Failed to present tooltip:', error) } catch {}
      }
    }
    const hide = () => {
      // A late mouseleave/blur from an old anchor cannot retire a new owner's
      // pending or visible tooltip.
      if (this.#anchor === anchor || this.#pendingAnchor === anchor) this.hide()
    }
    anchor.addEventListener('mouseenter', show, { signal })
    anchor.addEventListener('mouseleave', hide, { signal })
    anchor.addEventListener('focus', show, { signal })
    anchor.addEventListener('blur', hide, { signal })
  }

  /** @param {HTMLElement} anchor @param {string} label @param {string} [shortcut] */
  show(anchor, label, shortcut = '') {
    const priorEpoch = this.#timerEpoch
    this.hide()
    // clearTimeout and ARIA cleanup are host callbacks and can synchronously
    // install a successor tooltip. Do not schedule an older caller over it.
    if (this.#destroyed || this.#timerEpoch !== priorEpoch + 1) return
    const epoch = ++this.#timerEpoch
    this.#pendingAnchor = anchor
    let fired = false
    const timer = this.#window.setTimeout(() => {
      fired = true
      // A queued callback may still arrive after cancellation or teardown.
      // It cannot clear its successor's timer or restore stale ARIA state.
      if (this.#destroyed || epoch !== this.#timerEpoch) return
      this.#timer = null
      this.#pendingAnchor = null
      const rect = anchor.getBoundingClientRect()
      // A host measurement may reenter show()/hide()/destroy(). Never render
      // a retired callback after a newer tooltip acquired presentation state.
      if (this.#destroyed || epoch !== this.#timerEpoch) return
      if (!this.#root.isConnected || !this.#root.contains(anchor) || !rect.width || !rect.height) return
      const doc = this.#root.ownerDocument
      const text = doc.createElement('span')
      text.className = 'oe-tooltip__label'
      text.textContent = label
      this.#element.replaceChildren(text)
      // Replacing tooltip descendants can invoke custom-element lifecycle
      // callbacks that install a successor while this old timer is running.
      if (this.#destroyed || epoch !== this.#timerEpoch) return
      if (shortcut) {
        const badge = doc.createElement('span')
        badge.className = 'oe-tooltip__shortcut'
        badge.textContent = formatShortcut(shortcut, this.#window.navigator)
        this.#element.append(badge)
        if (this.#destroyed || epoch !== this.#timerEpoch) return
      }
      this.#element.style.display = 'flex'
      const bounds = this.#element.getBoundingClientRect()
      if (this.#destroyed || epoch !== this.#timerEpoch) return
      const margin = 6
      const center = Math.max(margin + bounds.width / 2,
        Math.min(rect.left + rect.width / 2, this.#window.innerWidth - margin - bounds.width / 2))
      const below = rect.bottom + margin
      const top = below + bounds.height <= this.#window.innerHeight
        ? below : Math.max(margin, rect.top - margin - bounds.height)
      this.#element.style.left = center + 'px'
      this.#element.style.top = top + 'px'
      this.#anchor = anchor
      const existingDescription = anchor.getAttribute('aria-describedby')
      // ARIA getters can be implemented by a caller-owned host. If one opens
      // a newer tooltip, this callback must not reapply its retired ID.
      if (this.#destroyed || epoch !== this.#timerEpoch) return
      const ids = new Set((existingDescription ?? '').split(/\s+/).filter(Boolean))
      ids.add(this.#element.id)
      anchor.setAttribute('aria-describedby', [...ids].join(' '))
    }, 500)
    // A timer host can synchronously reenter show() or destroy() before
    // returning the handle. Never replace the newer presentation's lease.
    if (this.#destroyed || epoch !== this.#timerEpoch) {
      try { this.#window.clearTimeout(timer) } catch {}
      return
    }
    // Custom timer hosts can fire while registering; a completed callback is
    // not a pending timer and must not be resurrected by its outer caller.
    if (!fired) this.#timer = timer
  }

  hide() {
    this.#timerEpoch++
    const timer = this.#timer
    this.#timer = null
    const anchor = this.#anchor
    this.#anchor = null
    this.#pendingAnchor = null
    if (timer !== null) this.#window.clearTimeout(timer)
    this.#element.style.display = 'none'
    if (anchor) {
      const ids = (anchor.getAttribute('aria-describedby') ?? '').split(/\s+/)
        .filter(id => id && id !== this.#element.id)
      if (ids.length) anchor.setAttribute('aria-describedby', ids.join(' '))
      else anchor.removeAttribute('aria-describedby')
    }
  }

  destroy() {
    if (this.#destroyed) return
    this.#destroyed = true
    this.hide()
    this.#listeners.abort()
    this.#element.remove()
  }
}
