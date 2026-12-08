// @ts-check

/** Reconcile the accepted order without detaching the retained focused host
 * on browsers that lack the state-preserving DOM move operation. A prefix is
 * placed before the anchor, then the remaining siblings are moved after it.
 * Do not refocus after a move: native focus may now belong to another owner.
 * @param {HTMLElement} parent
 * @param {readonly HTMLElement[]} ordered
 * @param {(element: HTMLElement) => void} [validate]
 */
export function reconcileMountedChildren(parent, ordered, validate = () => {}) {
  const movable = /** @type {HTMLElement & { moveBefore?: (node: Node, child: Node | null) => void }} */ (parent)
  const root = /** @type {Document | ShadowRoot | undefined} */ (parent.getRootNode?.())
  const active = root?.activeElement ?? parent.ownerDocument?.activeElement
  const anchor = typeof movable.moveBefore !== 'function' && active && parent.contains?.(active)
    ? ordered.find(element => element.parentNode === parent && (element === active || element.contains(active)))
    : undefined
  let cursor = parent.firstChild
  for (const element of ordered) {
    validate(element)
    if (element === cursor || (element === anchor && element.parentNode === parent)) {
      cursor = element.nextSibling
      continue
    }
    if (typeof movable.moveBefore === 'function' && element.isConnected && parent.isConnected) {
      movable.moveBefore(element, cursor)
    } else {
      parent.insertBefore(element, cursor)
    }
  }
}
