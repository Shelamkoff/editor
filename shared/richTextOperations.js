// @ts-check
import { findNodeAtOffset, getTextLength, getTextOffset } from './textOffset.js'
import { normalizeRichText, canonicalizeRichTextSubtree } from './richTextCodec.js'
import { toTrustedHtml } from './sanitize/trustedHtml.js'

const PLACEHOLDER_RE=/\{\{([A-Za-z0-9_-]+)\}\}/g
const MARKER_ATTR='data-oe-inline-reference'

/** Sanitizer-preserved author text boundary for a placeholder-shaped literal
 * that happens to share an ID with a real inline widget. */
export const INLINE_LITERAL_CLASS = 'oe-inline-literal'

/** @param {Node} node */
function isLiteralInlineText(node) {
  return Boolean(node.parentElement?.closest?.('span[*|class~="' + INLINE_LITERAL_CLASS + '"]'))
}

/** Preserve literal "{{id}}" characters separately from actual inline
 * references, without a new document envelope or visible formatting.
 * @param {Node} root
 * @param {Iterable<string>} ids
 * @param {Document} ownerDocument
 */
export function protectInlineLiteralTokens(root, ids, ownerDocument) {
  const reserved=new Set(ids)
  if(!reserved.size)return
  const walker=ownerDocument.createTreeWalker(root,4)
  /** @type {Text[]} */
  const nodes=[]
  for(let node=walker.nextNode();node;node=walker.nextNode()) {
    if(!isLiteralInlineText(node))nodes.push(/** @type {Text} */ (node))
  }
  for(const text of nodes){
    if(!text.data.includes('{{'))continue
    let cursor=0,changed=false
    const fragment=ownerDocument.createDocumentFragment()
    for(const match of richTextPlaceholderMatches(text.data)){
      if(!reserved.has(match[1]))continue
      if(match.index>cursor)fragment.appendChild(
        ownerDocument.createTextNode(text.data.slice(cursor,match.index)),
      )
      const literal=ownerDocument.createElement('span')
      literal.className=INLINE_LITERAL_CLASS
      literal.textContent=match[0]
      fragment.appendChild(literal)
      cursor=match.index+match[0].length
      changed=true
    }
    if(!changed)continue
    if(cursor<text.data.length)fragment.appendChild(ownerDocument.createTextNode(text.data.slice(cursor)))
    text.replaceWith(fragment)
  }
}

/** Iterate the canonical placeholder grammar in a text node, never raw HTML.
 * @param {string} text
 */
export function richTextPlaceholderMatches(text){
  return String(text??'').matchAll(PLACEHOLDER_RE)
}

/** @param {Record<string, unknown> | undefined} inline @returns {Record<string, unknown>} */
function ownInline(inline){
  return inline&&typeof inline==='object'&&!Array.isArray(inline)?inline:{}
}

/** @param {DocumentFragment} root @param {Record<string, unknown>} inline @param {Document} ownerDocument */
function expandReferences(root,inline,ownerDocument){
  const textNodes=[]
  const walker=ownerDocument.createTreeWalker(root,4)
  let node=walker.nextNode()
  while(node){textNodes.push(/** @type {Text} */(node));node=walker.nextNode()}
  for(const text of textNodes){
    if(isLiteralInlineText(text)||!text.data.includes('{{'))continue
    const fragment=ownerDocument.createDocumentFragment()
    let cursor=0
    let changed=false
    for(const match of richTextPlaceholderMatches(text.data)){
      const id=match[1]
      if(!Object.hasOwn(inline,id))continue
      if(match.index>cursor)fragment.appendChild(ownerDocument.createTextNode(text.data.slice(cursor,match.index)))
      const marker=ownerDocument.createElement('span')
      marker.setAttribute('data-inline-plugin','__reference__')
      marker.setAttribute(MARKER_ATTR,id)
      marker.contentEditable='false'
      fragment.appendChild(marker)
      cursor=match.index+match[0].length
      changed=true
    }
    if(!changed)continue
    if(cursor<text.data.length)fragment.appendChild(ownerDocument.createTextNode(text.data.slice(cursor)))
    text.replaceWith(fragment)
  }
}

/** @param {DocumentFragment} root @param {Document} ownerDocument */
function collapseReferences(root,ownerDocument){
  for(const marker of root.querySelectorAll('['+MARKER_ATTR+']')){
    const id=marker.getAttribute(MARKER_ATTR)
    marker.replaceWith(ownerDocument.createTextNode(id?'{{'+id+'}}':''))
  }
}

/** Derive plain canonical text with the same reference/literal grammar used
 * by logical rich-text operations. Widget text is inserted only once, as text.
 * @param {string} html
 * @param {Record<string, unknown> | undefined} inline
 * @param {Document} ownerDocument
 * @param {(id:string)=>string} referenceText
 * @returns {string}
 */
export function getRichTextPlainText(html,inline,ownerDocument,referenceText){
  const template=ownerDocument.createElement('template')
  template.innerHTML=/** @type {any} */(toTrustedHtml(normalizeRichText(html,ownerDocument),ownerDocument))
  expandReferences(template.content,ownInline(inline),ownerDocument)
  for(const marker of template.content.querySelectorAll('['+MARKER_ATTR+']')){
    const text=referenceText(marker.getAttribute(MARKER_ATTR) ?? '')
    if(typeof text!=='string')throw new TypeError('Inline canonical text must be a string')
    marker.replaceWith(ownerDocument.createTextNode(text))
  }
  // A line break in a hidden rich field still separates words in its plain label.
  for(const br of template.content.querySelectorAll('br'))br.replaceWith(' ')
  return template.content.textContent??''
}

/** Finish one logical DOM edit before exposing canonical HTML.
 * A new text insertion can complete a "{{id}}" literal against pre-existing
 * author text, including across formatting wrappers that canonicalization
 * merges. Actual widget references are still marked with private DOM attrs
 * here, so the collision scan must run before those markers become {{id}}.
 *
 * @param {DocumentFragment} root
 * @param {Record<string, unknown>} inline
 * @param {Document} ownerDocument
 */
function finalizeEditedReferences(root,inline,ownerDocument) {
  // A range can start inside a protected literal. Release just the wrappers
  // containing a new widget so the scan below can protect the remaining text
  // before the widget marker is serialized as a canonical reference.
  for (const literal of root.querySelectorAll('span.' + INLINE_LITERAL_CLASS)) {
    if (!literal.querySelector('[' + MARKER_ATTR + ']')) continue
    literal.classList.remove(INLINE_LITERAL_CLASS)
    if (!literal.classList.length) literal.removeAttribute('class')
    if (!literal.hasAttributes()) {
      while (literal.firstChild) literal.before(literal.firstChild)
      literal.remove()
    }
  }
  canonicalizeRichTextSubtree(root,ownerDocument)
  root.normalize()
  protectInlineLiteralTokens(root,Object.keys(inline),ownerDocument)
  collapseReferences(root,ownerDocument)
}

/** @typedef {{kind:'text',text:string}|{kind:'inline-reference',id:string}} RichTextSegment */
/** @typedef {RichTextSegment|{kind:'html',html:string}|{kind:'segments',segments:RichTextSegment[]}} RichTextReplacement */

/**
 * @param {RichTextReplacement} replacement
 * @param {Record<string, unknown>} inline
 * @param {Document} ownerDocument
 * @returns {DocumentFragment | HTMLSpanElement}
 */
function replacementNode(replacement,inline,ownerDocument){
  if(replacement.kind==='segments'){
    // Prepared inline references remain distinct from authored text until
    // the existing canonical finalizer collapses their private DOM markers.
    // Never concatenate both kinds into placeholder-shaped ordinary text.
    if(!Array.isArray(replacement.segments))throw new TypeError('Rich-text segments must be an array')
    const fragment=ownerDocument.createDocumentFragment()
    for(let index=0;index<replacement.segments.length;index++){
      if(!Object.hasOwn(replacement.segments,index))throw new TypeError('Rich-text segments must be dense')
      const segment=replacement.segments[index]
      if(!segment||(segment.kind!=='text'&&segment.kind!=='inline-reference')){
        throw new TypeError('Rich-text segment must be text or inline-reference')
      }
      fragment.appendChild(replacementNode(segment,inline,ownerDocument))
    }
    return fragment
  }
  if(replacement.kind==='text'){
    const fragment=ownerDocument.createDocumentFragment()
    fragment.appendChild(ownerDocument.createTextNode(replacement.text))
    protectInlineLiteralTokens(fragment,Object.keys(inline),ownerDocument)
    return fragment
  }
  if(replacement.kind==='inline-reference'){
    if(!Object.hasOwn(inline,replacement.id))throw new Error('Unknown inline reference: '+replacement.id)
    const marker=ownerDocument.createElement('span')
    marker.setAttribute('data-inline-plugin','__reference__')
    marker.setAttribute(MARKER_ATTR,replacement.id)
    marker.contentEditable='false'
    return marker
  }
  if(replacement.kind==='html'){
    const template=ownerDocument.createElement('template')
    template.innerHTML=/** @type {any} */(toTrustedHtml(normalizeRichText(replacement.html,ownerDocument),ownerDocument))
    protectInlineLiteralTokens(template.content,Object.keys(inline),ownerDocument)
    return template.content
  }
  throw new TypeError('Unknown rich-text replacement kind')
}

/**
 * Count logical UTF-16 positions in canonical rich text. Inline references are
 * atomic and count as one position, matching selection/history offsets.
 *
 * @param {string} html
 * @param {Record<string, unknown> | undefined} inline
 * @param {Document} ownerDocument
 */
export function getRichTextLogicalLength(html,inline,ownerDocument){
  const ownedInline=ownInline(inline)
  const template=ownerDocument.createElement('template')
  template.innerHTML=/** @type {any} */(toTrustedHtml(normalizeRichText(String(html??''),ownerDocument),ownerDocument))
  expandReferences(template.content,ownedInline,ownerDocument)
  return getTextLength(template.content)
}

/** Ensure text after one inline occurrence and return its logical caret.
 * @param {string} html
 * @param {Record<string, unknown>} inline
 * @param {string} id
 * @param {string} suffix
 * @param {Document} ownerDocument
 * @returns {{html:string,offset:number}|null}
 */
export function ensureRichTextReferenceSuffix(html,inline,id,suffix,ownerDocument){
  const template=ownerDocument.createElement('template')
  template.innerHTML=/** @type {any} */(toTrustedHtml(normalizeRichText(html,ownerDocument),ownerDocument))
  expandReferences(template.content,inline,ownerDocument)
  const marker=Array.from(template.content.querySelectorAll('['+MARKER_ATTR+']')).find(node=>node.getAttribute(MARKER_ATTR)===id)
  if(!marker)return null
  const offset=getTextOffset(template.content,marker,1)
  const next=findNodeAtOffset(template.content,offset,'start')
  const text=next.node.nodeType===3?(next.node.textContent??'').slice(next.offset):''
  if(!text.startsWith(suffix)&&!(suffix==='\u00a0'&&/^\s/.test(text))){
    marker.after(ownerDocument.createTextNode(suffix))
  }
  finalizeEditedReferences(template.content,inline,ownerDocument)
  return {html:normalizeRichText(template.innerHTML,ownerDocument),offset:offset+suffix.length}
}

/**
 * Replace a logical range in canonical rich text.
 * Matching inline placeholders count as one logical unit; unmatched placeholder-
 * shaped author text remains ordinary text.
 *
 * @param {string} html
 * @param {Record<string, unknown> | undefined} inline
 * @param {{start:number,end:number}} range
 * @param {RichTextReplacement} replacement
 * @param {Document} ownerDocument
 */
export function replaceRichTextRange(html,inline,range,replacement,ownerDocument){
  if(!ownerDocument?.createElement)throw new TypeError('RichTextOperations requires an ownerDocument')
  const start=Math.max(0,Math.trunc(range?.start)||0)
  const end=Math.max(start,Math.trunc(range?.end)||0)
  const ownedInline=ownInline(inline)
  const template=ownerDocument.createElement('template')
  template.innerHTML=/** @type {any} */(toTrustedHtml(normalizeRichText(String(html??''),ownerDocument),ownerDocument))
  expandReferences(template.content,ownedInline,ownerDocument)

  const from=findNodeAtOffset(template.content,start,'start')
  const to=findNodeAtOffset(template.content,end,'end')
  const selection=ownerDocument.createRange()
  selection.setStart(from.node,from.offset)
  selection.setEnd(to.node,to.offset)
  selection.deleteContents()
  selection.insertNode(replacementNode(replacement,ownedInline,ownerDocument))

  finalizeEditedReferences(template.content,ownedInline,ownerDocument)
  return normalizeRichText(template.innerHTML,ownerDocument)
}

/**
 * Slice one canonical rich-text field into before/selected/after fragments.
 * Inline references stay atomic and author-authored placeholder literals remain text.
 *
 * @param {string} html
 * @param {Record<string, unknown> | undefined} inline
 * @param {{start:number,end:number}} range
 * @param {Document} ownerDocument
 * @returns {{before:string,selected:string,after:string}}
 */
export function sliceRichTextRange(html, inline, range, ownerDocument) {
  const start=Math.max(0,Math.trunc(range?.start)||0)
  const end=Math.max(start,Math.trunc(range?.end)||0)
  const before=replaceRichTextRange(
    html,inline,{start,end:Number.MAX_SAFE_INTEGER},{kind:'text',text:''},ownerDocument,
  )
  const after=replaceRichTextRange(
    html,inline,{start:0,end},{kind:'text',text:''},ownerDocument,
  )
  let selected=replaceRichTextRange(
    html,inline,{start:end,end:Number.MAX_SAFE_INTEGER},{kind:'text',text:''},ownerDocument,
  )
  selected=replaceRichTextRange(
    selected,inline,{start:0,end:start},{kind:'text',text:''},ownerDocument,
  )
  return {before,selected,after}
}

/**
 * Split one canonical rich-text field at a logical selection. Matching inline
 * references remain atomic. A non-collapsed range is removed before the split,
 * matching native Enter behavior after replacing the current selection.
 *
 * @param {string} html
 * @param {Record<string, unknown> | undefined} inline
 * @param {{start:number,end?:number}} range
 * @param {Document} ownerDocument
 * @returns {{ before: string, after: string }}
 */
export function splitRichTextRange(html, inline, range, ownerDocument) {
  const start = Math.max(0, Math.trunc(range?.start)||0)
  const end = Math.max(start, Math.trunc(range?.end ?? start)||0)
  const collapsed = replaceRichTextRange(
    html,
    inline,
    { start, end },
    { kind: 'text', text: '' },
    ownerDocument,
  )
  return {
    before: replaceRichTextRange(
      collapsed,
      inline,
      { start, end: Number.MAX_SAFE_INTEGER },
      { kind: 'text', text: '' },
      ownerDocument,
    ),
    after: replaceRichTextRange(
      collapsed,
      inline,
      { start: 0, end: start },
      { kind: 'text', text: '' },
      ownerDocument,
    ),
  }
}

/**
 * Scan placeholder-shaped tokens in canonical rich text without trusting raw
 * HTML attributes. References are tokens with an own matching inline entry;
 * all other tokens remain literal author text.
 *
 * @param {string} html
 * @param {Record<string, unknown> | undefined} inline
 * @param {Document} ownerDocument
 * @returns {{ references: Set<string>, literals: Set<string>, occurrences: Map<string, number> }}
 */
export function scanRichTextPlaceholders(html, inline, ownerDocument) {
  if (!ownerDocument?.createElement) throw new TypeError('RichTextOperations requires an ownerDocument')
  const ownedInline = ownInline(inline)
  const template = ownerDocument.createElement('template')
  template.innerHTML = /** @type {any} */ (toTrustedHtml(
    normalizeRichText(String(html ?? ''), ownerDocument),
    ownerDocument,
  ))
  const references = new Set()
  const literals = new Set()
  const occurrences = new Map()
  const walker = ownerDocument.createTreeWalker(template.content, 4)
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    const text = /** @type {Text} */ (node)
    for (const match of richTextPlaceholderMatches(text.data)) {
      const id = match[1]
      if (isLiteralInlineText(text)) {
        literals.add(id)
        continue
      }
      if (Object.hasOwn(ownedInline, id)) {
        references.add(id)
        occurrences.set(id, (occurrences.get(id) ?? 0) + 1)
      }
      else literals.add(id)
    }
  }
  return { references, literals, occurrences }
}

/**
 * Replace one owned inline reference token in text nodes only.
 * Raw HTML attributes and unmatched author-authored placeholder literals are untouched.
 *
 * @param {string} html
 * @param {Record<string, unknown> | undefined} inline
 * @param {string} id
 * @param {string} replacement
 * @param {Document} ownerDocument
 */
export function replaceRichTextReference(html,inline,id,replacement,ownerDocument){
  const ownedInline=ownInline(inline)
  if(!Object.hasOwn(ownedInline,id))return normalizeRichText(String(html??''),ownerDocument)
  const template=ownerDocument.createElement('template')
  template.innerHTML=/** @type {any} */(toTrustedHtml(
    normalizeRichText(String(html??''),ownerDocument),
    ownerDocument,
  ))
  // Keep the other widgets distinct from inserted text, including a literal
  // placeholder formed when removing this widget joins two text fragments.
  expandReferences(template.content,ownedInline,ownerDocument)
  for(const marker of template.content.querySelectorAll('['+MARKER_ATTR+']')){
    if(marker.getAttribute(MARKER_ATTR)===id)marker.replaceWith(ownerDocument.createTextNode(replacement))
  }
  finalizeEditedReferences(template.content,ownedInline,ownerDocument)
  return normalizeRichText(template.innerHTML,ownerDocument)
}

/**
 * Remap canonical inline references in text nodes only. Placeholder-shaped
 * author text and HTML attributes are never rewritten.
 *
 * @param {string} html
 * @param {Record<string, unknown> | undefined} inline
 * @param {Map<string, string>} remap
 * @param {Document} ownerDocument
 * @returns {string}
 */
export function remapRichTextReferences(html, inline, remap, ownerDocument) {
  if (!remap?.size) return normalizeRichText(String(html ?? ''), ownerDocument)
  const ownedInline = ownInline(inline)
  const template = ownerDocument.createElement('template')
  template.innerHTML = /** @type {any} */ (toTrustedHtml(
    normalizeRichText(String(html ?? ''), ownerDocument),
    ownerDocument,
  ))
  const walker = ownerDocument.createTreeWalker(template.content, 4)
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    const text = /** @type {Text} */ (node)
    if (isLiteralInlineText(text)||!text.data.includes('{{')) continue
    text.data = text.data.replace(PLACEHOLDER_RE, (token, id) => {
      if (!Object.hasOwn(ownedInline, id)) return token
      const next = remap.get(id)
      return next ? `{{${next}}}` : token
    })
  }
  return normalizeRichText(template.innerHTML, ownerDocument)
}
