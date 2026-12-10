// @ts-check
import { toTrustedHtml } from '../shared/sanitize/trustedHtml.js'

const ATTRIBUTE = 'data-rector-clipboard'
const HTML_NAMESPACE = 'http://www.w3.org/1999/xhtml'

/** Carry the exact, already encoded private fragment through standard HTML.
 * The empty span adds no visible content; base64 preserves Unicode and keeps
 * the payload out of HTML syntax. This is a transport, not a trust boundary.
 * @param {string} encoded
 * @param {string} html
 */
export function writeClipboardHtmlCarrier(encoded, html) {
  const bytes = new TextEncoder().encode(encoded)
  let binary = ''
  for (let offset = 0; offset < bytes.length; offset += 0x8000) {
    binary += String.fromCharCode(...bytes.subarray(offset, offset + 0x8000))
  }
  return `<span ${ATTRIBUTE}="${btoa(binary)}"></span>${html}`
}

/** Read only an actual, unique empty carrier element, not text resembling
 * markup. The template is inert: no clipboard nodes are ever mounted or
 * returned. The caller must pass the result through the existing canonical
 * fragment decoder before authoring any document changes.
 * @param {string} html
 * @param {Document} ownerDocument
 * @returns {string | null}
 */
export function readClipboardHtmlCarrier(html, ownerDocument) {
  if (typeof html !== 'string' || !/data-rector-clipboard/i.test(html)) return null
  const template = ownerDocument.createElement('template')
  template.innerHTML = /** @type {any} */ (toTrustedHtml(html, ownerDocument))
  const carriers = template.content.querySelectorAll(`[${ATTRIBUTE}]`)
  if (!carriers.length) return null
  const carrier = carriers[0]
  const encoded = carrier.getAttribute(ATTRIBUTE)
  if (carriers.length !== 1 || carrier.namespaceURI !== HTML_NAMESPACE
    || carrier.localName !== 'span' || carrier.childNodes.length !== 0 || !encoded) {
    throw new TypeError('Invalid Rector HTML clipboard carrier')
  }
  const binary = atob(encoded)
  const bytes = new Uint8Array(binary.length)
  for (let index = 0; index < binary.length; index++) bytes[index] = binary.charCodeAt(index)
  return new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes)
}
