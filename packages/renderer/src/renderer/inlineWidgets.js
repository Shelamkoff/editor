// @ts-check
import { synchronousResult } from '@shelamkoff/rector-model/shared/synchronousResult.js'
import { cloneEditorData } from '@shelamkoff/rector-model/shared/cloneEditorData.js'

const PLACEHOLDER_RE = /\{\{([A-Za-z0-9_-]+)\}\}/g

/**
 * Project canonical inline widget references into read-only widget DOM.
 * The owning block already schema-decoded these records. Unknown widgets
 * remain literal tokens and each occurrence gets its own widget data.
 *
 * @param {DocumentFragment} fragment
 * @param {Record<string, import('@shelamkoff/rector-model/types').EditorInlineWidget> | null | undefined} inline
 * @param {Map<string, import('./runtimeTypes.js').InlineWidgetRenderer>} registry
 * @param {Document} ownerDocument
 * @param {WeakMap<HTMLElement, unknown>} [liveOutputs] Block and document results can be owned while detached.
 * @returns {DocumentFragment}
 */
export function renderInlineWidgets(fragment, inline, registry, ownerDocument, liveOutputs) {
  if (!inline || typeof inline !== 'object' || registry.size === 0) return fragment
  const walker = ownerDocument.createTreeWalker(fragment, 4)
  /** @type {Text[]} */
  const textNodes = []
  for (let node = walker.nextNode(); node; node = walker.nextNode()) textNodes.push(/** @type {Text} */ (node))

  for (const textNode of textNodes) {
    if (textNode.parentElement?.closest('[data-inline-plugin], span[*|class~="oe-inline-literal"]')) continue
    const text = textNode.data
    if (!text.includes('{{')) continue

    const insideLink = textNode.parentElement?.closest('a[href]')
    const replacement = ownerDocument.createDocumentFragment()
    let lastIndex = 0
    let projected = false

    for (const match of text.matchAll(PLACEHOLDER_RE)) {
      const [token, id] = match
      const ref = Object.hasOwn(inline, id) ? inline[id] : undefined
      if (!ref || typeof ref !== 'object' || typeof ref.type !== 'string') continue
      const renderer = registry.get(ref.type)
      if (!renderer) continue

      const context = insideLink ? { ownerDocument, insideLink: /** @type {const} */ (true) } : { ownerDocument }
      const element = synchronousResult(renderer.render(id, cloneEditorData(ref.data), context))
      const HTMLElementCtor = ownerDocument.defaultView?.HTMLElement ?? globalThis.HTMLElement
      if (!HTMLElementCtor || !(element instanceof HTMLElementCtor)) {
        throw new TypeError(`Inline renderer "${ref.type}" render() must return an HTMLElement`)
      }
      if (element.ownerDocument && element.ownerDocument !== ownerDocument) {
        throw new TypeError(`Inline renderer "${ref.type}" must return an HTMLElement in the owning document`)
      }
      // The returned root must not already belong to another UI or a
      // previously projected occurrence, even in a detached fragment.
      if (element.isConnected || element.parentNode || liveOutputs?.has(element)) {
        throw new TypeError(`Inline renderer "${ref.type}" must return a fresh detached HTMLElement`)
      }

      if (match.index > lastIndex) replacement.append(ownerDocument.createTextNode(text.slice(lastIndex, match.index)))
      element.setAttribute('data-inline-plugin', ref.type)
      element.setAttribute('data-id', id)
      element.contentEditable = 'false'
      // Custom-element attribute callbacks can synchronously adopt the node
      // after the initial detached-owner check. Never move an element that a
      // newer host or DOM owner claimed while we decorated its attributes.
      if (element.isConnected || element.parentNode || liveOutputs?.has(element)) {
        throw new TypeError(`Inline renderer "${ref.type}" must return a fresh detached HTMLElement`)
      }
      if (element.ownerDocument && element.ownerDocument !== ownerDocument) {
        throw new TypeError(`Inline renderer "${ref.type}" must return an HTMLElement in the owning document`)
      }
      replacement.append(element)
      lastIndex = match.index + token.length
      projected = true
    }

    if (!projected) continue
    if (lastIndex < text.length) replacement.append(ownerDocument.createTextNode(text.slice(lastIndex)))
    textNode.replaceWith(replacement)
  }

  return fragment
}
