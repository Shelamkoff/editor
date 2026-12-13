// @ts-check
import { highlightCode, loadHighlightRuntime } from '../shared/highlightRuntime.js'
import { parseInline } from '../shared/sanitize/parseInline.js'
import { setTrustedHtml } from '../shared/sanitize/sanitizeHtml.js'

/**
 * Apply highlighting immediately when available, otherwise enhance the
 * already-safe text node after the shared lazy runtime finishes loading.
 * @param {HTMLElement} element
 * @param {string} text
 * @param {string} language
 * @param {(element:HTMLElement)=>boolean} ownsElement
 */
function highlightElement(element, text, language, ownsElement) {
  const apply = (isCurrent = () => true) => {
    // The lazy highlighter may settle after another render or author action
    // has repurposed this node. Never rewrite newer code with an old snapshot.
    if (!isCurrent() || element.textContent !== text) return false
    const result = highlightCode(text, language)
    if (!result || element.textContent !== text || !isCurrent()) return false
    // highlight.js escapes source text and returns library-owned markup.
    setTrustedHtml(element, result.value)
    return true
  }

  if (apply()) return
  if (element.textContent !== text) return
  element.textContent = text
  // Plain source text is already available. Failed loading must not restore
  // this obsolete snapshot over a newer owner of the same DOM node.
  void loadHighlightRuntime().then(() => apply(() => ownsElement(element))).catch(() => {})
}

/**
 * Upgrade code elements that represent block code (contain newlines)
 * with syntax highlighting. Mutates the fragment in place.
 *
 * Inline code (single line) is left as-is. It was already sanitized by
 * parseInline and keeps its class/lang attributes.
 *
 * @param {DocumentFragment | HTMLElement} root
 * @param {(element:HTMLElement)=>boolean} ownsElement
 */
function upgradeCodeBlocks(root, ownsElement) {
  const codeEls = root.querySelectorAll('code')
  for (const el of codeEls) {
    if (el.closest('[data-inline-plugin]')) continue
    const text = el.textContent || ''
    const lang = el.getAttribute('lang')
    if (!lang || !text.includes('\n')) continue
    if (!el.firstElementChild) {
      highlightElement(el, text, lang, ownsElement)
      continue
    }

    // Paint the plain runs around authored markup and mounted widgets without
    // replacing those elements or losing their event handlers.
    for (const node of [...el.childNodes]) {
      if (node.nodeType !== 3 || !node.textContent?.trim()) continue
      const run = el.ownerDocument.createElement('span')
      node.replaceWith(run)
      run.append(node)
      highlightElement(run, node.textContent, lang,
        element => element.parentNode === el && ownsElement(el))
    }
  }
}

/**
 * Create inline parser function.
 * @param {string} _classPrefix
 * @param {Document} [ownerDocument]
 * @returns {(text:string, ownsElement?:(element:HTMLElement)=>boolean, projectWidgets?:import('./RendererRuntime.js').ProjectWidgets)=>DocumentFragment}
 */
export function createInlineParser(_classPrefix, ownerDocument = globalThis.document) {
  return (/** @type {string} */ text, ownsElement = () => true, projectWidgets) => {
    const fragment = parseInline(text, ownerDocument)
    // Syntax highlighting can split a reference such as {{true}} into several text nodes.
    projectWidgets?.(fragment)
    upgradeCodeBlocks(fragment, ownsElement)
    return fragment
  }
}
