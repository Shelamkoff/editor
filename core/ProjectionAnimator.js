// @ts-check

function duration(value, fallback, name) {
  const resolved = value ?? fallback
  if (!Number.isFinite(resolved) || resolved < 0) {
    throw new RangeError(`${name} must be a finite number greater than or equal to 0`)
  }
  return resolved
}

export class ProjectionAnimator {
  #insertMs
  #moveMs
  #removeMs
  #enabled = false
  // Track the original insertion parent. A host may reparent a spacer while
  // its animation is pending; cleanup must never erase that new owner's DOM.
  #spacers = new Map()

  constructor(options = {}) {
    this.#insertMs = duration(options.insertMs, 350, 'insertMs')
    this.#moveMs = duration(options.moveMs, 200, 'moveMs')
    this.#removeMs = duration(options.removeMs, 350, 'removeMs')
  }

  enable() { this.#enabled = true }

  capture(entries) {
    const result = new Map()
    if (!this.#enabled) return result
    this.#clearSpacers()
    if (this.#moveMs === 0) return result
    for (const [id, entry] of entries) {
      const element = entry?.element
      if (!this.#canAnimate(element)) continue
      try { result.set(id, { element, top: element.getBoundingClientRect().top }) } catch {}
    }
    return result
  }

  captureRemoval(element, index) {
    if (!this.#enabled || this.#removeMs === 0 || !this.#canAnimate(element)) return null
    try {
      const rect = element.getBoundingClientRect()
      const height = Number(rect.height || element.offsetHeight || 0)
      if (!(height > 0)) return null
      const marginBottom = parseFloat(
        element.ownerDocument?.defaultView?.getComputedStyle?.(element)?.marginBottom ?? '0',
      ) || 0
      return { index, height, marginBottom, ownerDocument: element.ownerDocument }
    } catch {
      return null
    }
  }

  animateInsert(element) {
    if (!this.#enabled || this.#insertMs === 0 || !this.#canAnimate(element)) return
    try {
      element.animate([
        { opacity: 0, transform: 'scale(.95) translateY(-6px)' },
        { opacity: 1, transform: 'scale(1) translateY(0)' },
      ], { duration: this.#insertMs, easing: 'cubic-bezier(.16,1,.3,1)' })
    } catch {}
  }

  animateMoves(entries, firstRects) {
    if (!this.#enabled || this.#moveMs === 0) return
    for (const [id, first] of firstRects) {
      const element = entries.get(id)?.element
      if (element !== first.element || !this.#canAnimate(element)) continue
      try {
        const dy = first.top - element.getBoundingClientRect().top
        if (Math.abs(dy) < 1) continue
        element.animate([
          { transform: `translateY(${dy}px)` },
          { transform: 'translateY(0)' },
        ], { duration: this.#moveMs, easing: 'cubic-bezier(.22,1,.36,1)' })
      } catch {}
    }
  }

  animateRemovals(container, snapshots) {
    if (!this.#enabled || this.#removeMs === 0) return
    // Original indices include the earlier removal slots.
    const ordered = [...snapshots].sort((left, right) => left.index - right.index)
    for (const snapshot of ordered) {
      // Animation is post-commit presentation. A broken DOM adapter for one
      // spacer must not stop later animations or document/owner cleanup.
      let spacer
      try {
        spacer = snapshot.ownerDocument.createElement('div')
        spacer.className = 'oe-block-removal-spacer'
        spacer.setAttribute('aria-hidden', 'true')
        spacer.inert = true
        Object.assign(spacer.style, {
          height: `${snapshot.height}px`,
          maxHeight: `${snapshot.height}px`,
          marginBottom: `${snapshot.marginBottom}px`,
          overflow: 'hidden',
          pointerEvents: 'none',
        })
        const anchor = container.children?.[snapshot.index] ?? null
        try { container.insertBefore(spacer, anchor) }
        catch {
          // DOM adapters can throw after inserting a node. Recover only our
          // newly-created spacer; leave the original container content intact.
          if (spacer.parentNode === container) spacer.remove()
          continue
        }
        if (spacer.parentNode !== container) continue
        if (!this.#enabled) {
          spacer.remove()
          continue
        }
        this.#spacers.set(spacer, container)
        if (!this.#canAnimate(spacer)) {
          this.#removeSpacer(spacer)
          continue
        }
        try {
          const animation = spacer.animate([
            { opacity: 1, height: spacer.style.height, maxHeight: spacer.style.maxHeight, marginBottom: spacer.style.marginBottom },
            { opacity: 0, height: '0px', maxHeight: '0px', marginBottom: '0px' },
          ], { duration: this.#removeMs, easing: 'cubic-bezier(.22,1,.36,1)' })
          const cleanup = () => this.#removeSpacer(spacer)
          animation.onfinish = cleanup
          animation.oncancel = cleanup
        } catch {
          this.#removeSpacer(spacer)
        }
      } catch {
        // Attribute/DOM callbacks can fail after allocating or inserting the
        // provisional spacer. Retire our lease, but never remove a node that
        // another application has since adopted.
        if (spacer) {
          this.#spacers.delete(spacer)
          if (spacer.parentNode === container) {
            try { spacer.remove?.() } catch {}
          }
        }
      }
    }
  }

  destroy() {
    this.#enabled = false
    this.#clearSpacers()
  }

  #clearSpacers() {
    // Retire the entire ledger before entering fallible DOM remove callbacks.
    // One broken/disconnected spacer cannot strand its independent siblings.
    const owned = [...this.#spacers]
    this.#spacers.clear()
    for (const [spacer, originalParent] of owned) {
      if (spacer.parentNode !== originalParent) continue
      try { spacer.remove?.() } catch {}
    }
  }

  #removeSpacer(spacer) {
    const originalParent = this.#spacers.get(spacer)
    this.#spacers.delete(spacer)
    if (originalParent && spacer.parentNode === originalParent) {
      try { spacer.remove?.() } catch {}
    }
  }

  #canAnimate(element) {
    if (!element || typeof element.animate !== 'function') return false
    try {
      return element.ownerDocument?.defaultView?.matchMedia?.('(prefers-reduced-motion: reduce)')?.matches !== true
    } catch {
      return true
    }
  }
}
