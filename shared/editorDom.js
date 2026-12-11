/** CSS class applied to canonical block wrapper elements. */
export const BLOCK_CLASS = 'oe-block'

/** CSS selector for canonical block wrapper elements. */
export const BLOCK_SELECTOR = '.oe-block'

/**
 * Create an element with optional class name and attributes in the supplied realm.
 * @param {string} tag
 * @param {string} [className]
 * @param {Record<string, string>} [attrs]
 * @param {Document} [ownerDocument]
 * @returns {HTMLElement}
 */
export function el(tag, className, attrs, ownerDocument = document) {
  const element = ownerDocument.createElement(tag)
  if (className) element.className = className
  if (attrs) {
    for (const [key, value] of Object.entries(attrs)) element.setAttribute(key, value)
  }
  return element
}

/**
 * Resolve the canonical block shell owning one DOM node.
 * @param {Node} node
 * @returns {HTMLElement | null}
 */
export function closestBlock(node) {
  const element = node.nodeType === 1 ? /** @type {Element} */ (node) : node.parentElement
  return /** @type {HTMLElement | null} */ (element?.closest(BLOCK_SELECTOR) ?? null)
}

/**
 * Position a popup relative to one anchor in the popup's owner document.
 * @param {HTMLElement} popupEl
 * @param {DOMRect} anchorRect
 * @param {DOMRect | null} rootRect
 * @param {{ defaultHeight?: number, gap?: number, buffer?: number, relative?: boolean }} [options]
 */
export function positionPopup(
  popupEl,
  anchorRect,
  rootRect,
  { defaultHeight = 300, gap = 4, buffer = 8, relative = false } = {},
) {
  const height = popupEl.offsetHeight || defaultHeight
  const viewportHeight = popupEl.ownerDocument?.defaultView?.innerHeight ?? Number.POSITIVE_INFINITY
  const spaceBelow = viewportHeight - anchorRect.bottom - buffer
  const spaceAbove = anchorRect.top - buffer
  if (spaceBelow >= height || spaceBelow >= spaceAbove) {
    popupEl.style.bottom = 'auto'
    popupEl.style.top = relative
      ? `calc(100% + ${gap}px)`
      : `${anchorRect.bottom - /** @type {DOMRect} */ (rootRect).top + gap}px`
  } else {
    popupEl.style.top = 'auto'
    popupEl.style.bottom = relative
      ? `calc(100% + ${gap}px)`
      : `${/** @type {DOMRect} */ (rootRect).bottom - anchorRect.top + gap}px`
  }
}

/**
 * Fit an open popup above or below the inline toolbar and within the viewport.
 * @param {HTMLElement} popup
 * @param {HTMLElement} toolbar
 * @param {HTMLElement} [trigger]
 */
export function positionInlineToolbarPopup(popup, toolbar, trigger = toolbar) {
  const { defaultView: view, documentElement } = toolbar.ownerDocument
  if (!view || !documentElement) return

  const margin = 8
  const gap = 4
  const width = Math.min(view.innerWidth, documentElement.clientWidth || view.innerWidth)
  const height = Math.min(view.innerHeight, documentElement.clientHeight || view.innerHeight)
  const bounds = toolbar.getBoundingClientRect()
  popup.style.transform = 'none'
  popup.style.maxHeight = ''
  const preferredHeight = Number.parseFloat(view.getComputedStyle(popup).maxHeight) || Infinity
  const above = Math.max(0, bounds.top - gap - margin)
  const below = Math.max(0, height - bounds.bottom - gap - margin)
  const popupBounds = popup.getBoundingClientRect()
  const opensBelow = popupBounds.height <= below || below >= above
  popup.style.maxHeight = Math.min(preferredHeight, opensBelow ? below : above) + 'px'

  const preferredLeft = trigger === toolbar
    ? bounds.left + (bounds.width - popupBounds.width) / 2
    : trigger.getBoundingClientRect().left
  const left = Math.max(margin, Math.min(preferredLeft, width - margin - popupBounds.width))
  const top = opensBelow ? bounds.height + gap : -popup.getBoundingClientRect().height - gap
  popup.style.left = (left - bounds.left - toolbar.clientLeft) + 'px'
  popup.style.top = (top - toolbar.clientTop) + 'px'
}

/**
 * Preserve the owner’s CSS theme for an element portaled outside its DOM subtree.
 * @param {Element} owner
 * @param {HTMLElement} overlay
 * @param {readonly string[]} names
 */
export function copyThemeProperties(owner, overlay, names) {
  const view = owner.ownerDocument.defaultView
  if (!view) return
  const style = view.getComputedStyle(owner)
  for (const name of names) {
    const value = style.getPropertyValue(name).trim()
    if (value) overlay.style.setProperty(name, value)
  }
}
