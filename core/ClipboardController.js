// @ts-check
import {
  CLIPBOARD_FRAGMENT_MIME,
  createClipboardFragment,
  decodeClipboardFragment,
  encodeClipboardFragment,
  transferBlockFromRecord,
} from './ClipboardFragment.js'
import { readClipboardHtmlCarrier, writeClipboardHtmlCarrier } from './ClipboardHtmlCarrier.js'
import { escapeHtml } from '../shared/sanitize/escapeHtml.js'
import { toTrustedHtml } from '../shared/sanitize/trustedHtml.js'
import { sanitizeSubtree } from '../shared/sanitize/walker.js'
import { findNodeAtOffset, getTextLength } from '../shared/textOffset.js'
import { editingHostForEvent } from '../shared/editableFields.js'
import { synchronousResult } from '../shared/synchronousResult.js'
import { captureSelectionCheck } from './LogicalSelection.js'

function stripClipboardProjection(root) {
  for (const element of root.querySelectorAll('button,input,select,textarea,.oe-source-editor,.oe-settings-menu,.oe-toolbar,.oe-toolbox,[data-oe-caret-padding]')) {
    element.remove()
  }
  for (const element of [root, ...root.querySelectorAll('*')]) {
    for (const attribute of [...element.attributes]) {
      if (
        attribute.name === 'class'
        || attribute.name === 'contenteditable'
        || attribute.name === 'tabindex'
        || attribute.name === 'role'
        || attribute.name.startsWith('data-')
        || attribute.name.startsWith('aria-')
      ) element.removeAttribute(attribute.name)
    }
  }
  return root
}

/** Read explicit author line breaks from a detached clipboard projection.
 * textContent omits BRs; innerText depends on rendering and cannot be used on
 * an inert template. Keep the HTML projection intact for the other MIME.
 * @param {HTMLElement | DocumentFragment} root
 */
function clipboardPlainText(root) {
  // NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT, including inert documents
  // whose defaultView is null and foreign-document clipboard projections.
  const walker = root.ownerDocument.createTreeWalker(root, 1 | 4)
  const parts = []
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    if (node.nodeType === 3) parts.push(node.nodeValue ?? '')
    else if (node.nodeName === 'BR') parts.push('\n')
  }
  return parts.join('')
}

/** Read styles from the live presentation: a detached clone cannot resolve
 * class rules or inherited visibility. Only the clipboard clone is changed.
 * @param {Element} source
 * @param {Element} clone
 */
function stripHiddenWidgetText(source, clone) {
  const style = source.ownerDocument.defaultView?.getComputedStyle(source)
  if (style?.display === 'none') {
    clone.remove()
    return
  }
  const visible = style?.visibility !== 'hidden' && style?.visibility !== 'collapse'
  if (!visible && source.tagName === 'BR') {
    clone.remove()
    return
  }
  // Classes are removed from standard HTML. Keep the computed override so a
  // visible child of a hidden ancestor stays visible in the exported markup.
  const cloneStyle = /** @type {HTMLElement} */ (clone).style
  if (style && cloneStyle) cloneStyle.visibility = style.visibility
  const sourceChildren = [...source.childNodes]
  const cloneChildren = [...clone.childNodes]
  if (sourceChildren.length !== cloneChildren.length) {
    throw new Error('Clipboard widget presentation changed while cloning')
  }
  for (const [index, child] of cloneChildren.entries()) {
    if (child.nodeType === 3) {
      if (!visible) child.remove()
    } else if (child.nodeType === 1 && sourceChildren[index].nodeType === 1) {
      // Visibility is inherited, but a descendant can explicitly restore it.
      stripHiddenWidgetText(/** @type {Element} */ (sourceChildren[index]), /** @type {Element} */ (child))
    }
  }
}

/** Pair exact live/clone nodes before any clipboard cleanup can change order.
 * @param {Element[]} sourceWidgets
 * @param {ParentNode} container
 */
function stripHiddenClipboardWidgets(sourceWidgets, container) {
  const clonedWidgets = [...container.querySelectorAll('[data-inline-plugin]')]
  if (sourceWidgets.length !== clonedWidgets.length || clonedWidgets.some((widget, index) =>
    widget.getAttribute('data-id') !== sourceWidgets[index].getAttribute('data-id')
    || widget.getAttribute('data-inline-plugin') !== sourceWidgets[index].getAttribute('data-inline-plugin')
  )) throw new Error('Clipboard widget presentation changed while cloning')
  // An authored wrapper can suppress the whole widget without changing its
  // computed display. Cache shared ancestors for this clipboard projection.
  const hiddenAncestors = new WeakMap()
  /** @param {Element} source */
  const hiddenByAncestor = source => {
    const view = source.ownerDocument.defaultView
    if (!view) return false
    const inspected = []
    let hidden = false
    for (let ancestor = source.parentElement; ancestor; ancestor = ancestor.parentElement) {
      const cached = hiddenAncestors.get(ancestor)
      if (cached !== undefined) {
        hidden = cached
        break
      }
      inspected.push(ancestor)
      if (view.getComputedStyle(ancestor).display === 'none') {
        hidden = true
        break
      }
    }
    for (const ancestor of inspected) hiddenAncestors.set(ancestor, hidden)
    return hidden
  }
  clonedWidgets.forEach((widget, index) => {
    // An outer widget walk already handles every descendant before removals
    // can change the correspondence between its source and clone children.
    if (!widget.parentElement?.closest('[data-inline-plugin]')) {
      const source = sourceWidgets[index]
      if (hiddenByAncestor(source)) widget.remove()
      else stripHiddenWidgetText(source, widget)
    }
  })
}

/** Standard MIME exports the selected presentation; private MIME retains
 * canonical placeholders and widget data independently.
 * @param {HTMLElement} field
 * @param {{start: number, end: number}} offsets
 * @returns {{html: string, text: string}}
 */
function clipboardFromRichTextSelection(field, offsets) {
  const ownerDocument = field.ownerDocument
  const start = findNodeAtOffset(field, offsets.start, 'start')
  const end = findNodeAtOffset(field, offsets.end, 'end')
  const range = ownerDocument.createRange()
  range.setStart(start.node, start.offset)
  range.setEnd(end.node, end.offset)
  // Logical offsets never enter atomic widgets. All intersecting widget roots
  // are cloned whole and in document order, including those later discarded as
  // service DOM. Pair before pruning; duplicate IDs cannot redirect the lookup.
  const sourceWidgets = [...field.querySelectorAll('[data-inline-plugin]')]
    .filter(widget => range.intersectsNode(widget))
  const container = ownerDocument.createElement('div')
  let contents = /** @type {Node} */ (range.cloneContents())
  // cloneContents omits the common ancestor and its parents. Retain their
  // formatting/link shells when the selection begins inside those wrappers.
  let ancestor = range.commonAncestorContainer.nodeType === 1
    ? range.commonAncestorContainer : range.commonAncestorContainer.parentNode
  while (ancestor && ancestor !== field && field.contains(ancestor)) {
    const shell = ancestor.cloneNode(false)
    shell.appendChild(contents)
    contents = shell
    ancestor = ancestor.parentNode
  }
  container.appendChild(contents)
  stripHiddenClipboardWidgets(sourceWidgets, container)

  // Controls, service DOM and independent editing hosts can lie between
  // authored endpoints without owning any of their logical text offsets.
  for (const element of container.querySelectorAll('[hidden],button,input,select,textarea,option,[role="button"],script,style,.oe-source-editor,.oe-settings-menu,.oe-toolbar,.oe-toolbox,[data-oe-caret-padding]')) {
    if (element.hasAttribute('hidden') || !element.hasAttribute('data-inline-plugin')) element.remove()
  }
  for (const element of container.querySelectorAll('[contenteditable]')) {
    if (!element.closest('[data-inline-plugin]')) element.remove()
  }
  for (const widget of container.querySelectorAll('[data-inline-plugin]')) {
    // Use text nodes, never parse widget labels as HTML. Preserve explicit
    // label line breaks while discarding the live widget's UI and attributes.
    for (const br of widget.querySelectorAll('br')) br.replaceWith(ownerDocument.createTextNode('\n'))
    const label = ownerDocument.createDocumentFragment()
    const lines = (widget.textContent ?? '').replace(/\r\n?/g, '\n').split('\n')
    lines.forEach((line, index) => {
      if (index) label.appendChild(ownerDocument.createElement('br'))
      label.appendChild(ownerDocument.createTextNode(line))
    })
    widget.replaceWith(label)
  }
  stripClipboardProjection(container)
  sanitizeSubtree(container)
  const html = container.innerHTML
  return { html, text: clipboardPlainText(container) }
}

function clipboardHtmlFromShell(shell, ownerDocument) {
  const source = shell?.firstElementChild ?? shell
  if (!source) return ''
  const sourceWidgets = [...source.querySelectorAll('[data-inline-plugin]')]
  const clone = /** @type {HTMLElement} */ (source.cloneNode(true))
  stripHiddenClipboardWidgets(sourceWidgets, clone)
  stripClipboardProjection(clone)
  if (
    clone.tagName === 'DIV'
    && clone.childElementCount === 1
    && ![...clone.childNodes].some(node => node.nodeType === 3 && node.textContent?.trim())
  ) return clone.firstElementChild?.outerHTML ?? ''
  return clone.outerHTML
}

function selectionRange(bookmark, owner) {
  const anchor = bookmark?.anchor
  const focus = bookmark?.focus
  if (!anchor || !focus) return null
  if (
    anchor.blockId !== owner.blockId
    || focus.blockId !== owner.blockId
    || anchor.fieldKey !== owner.fieldKey
    || focus.fieldKey !== owner.fieldKey
  ) return null
  return {
    start: Math.min(anchor.offset, focus.offset),
    end: Math.max(anchor.offset, focus.offset),
  }
}function sameBookmark(left,right){
  const samePoint=(a,b)=>(
    a?.blockId===b?.blockId
    &&a?.fieldKey===b?.fieldKey
    &&Number(a?.offset)===Number(b?.offset)
  )
  return !!left&&!!right&&samePoint(left.anchor,right.anchor)&&samePoint(left.focus,right.focus)
}

function sameIds(left,right){
  return Array.isArray(left)&&Array.isArray(right)
    &&left.length===right.length
    &&left.every((id,index)=>id===right[index])
}


export class ClipboardController {
  #root
  #runtime
  #registry
  #reconciler
  #selection
  #view
  #crossSelection
  #inlineCommands
  #isComposing
  #controller
  #readNativeFocusVersion
  #task = null
  /** @type {{task: AbortController, release: () => void} | null} */
  #pendingTaskCleanup = null
  #pasteTurn = null
  #destroyed = false
  #applyingPasteTask = null
  // Standalone controller hosts may omit the editor-wide ownership port.
  // In that case retain accepted URLs locally until controller disposal.
  #ownedObjectUrls = new Map()
  #adoptObjectURL
  #diagnostics

  constructor({ root, runtime, registry, reconciler, selection, view, crossSelection = null, inlineCommands = null, diagnostics = null, isComposing = () => false, readNativeFocusVersion = () => 0, adoptObjectURL = null }) {
    this.#root = root
    this.#readNativeFocusVersion = readNativeFocusVersion
    this.#runtime = runtime
    this.#registry = registry
    this.#reconciler = reconciler
    this.#selection = selection
    this.#view = view
    this.#crossSelection = crossSelection
    this.#inlineCommands = inlineCommands
    this.#diagnostics = diagnostics
    this.#adoptObjectURL = adoptObjectURL
    this.#isComposing = typeof isComposing === 'function' ? isComposing : () => false
    const AbortControllerCtor = root.ownerDocument?.defaultView?.AbortController ?? AbortController
    this.#controller = new AbortControllerCtor()
    root.addEventListener('copy', event => this.#onCopy(event), { capture: true, signal: this.#controller.signal })
    root.addEventListener('cut', event => this.#onCut(event), { capture: true, signal: this.#controller.signal })
    root.addEventListener('paste', event => this.#onPaste(event), {
      capture: true,
      signal: this.#controller.signal,
    })
  }

  cancelPendingTask() {
    const previous = this.#task
    const pending = this.#pendingTaskCleanup
    // Revoke our lease and detach its resource cleanup before invoking
    // abort hooks: they can synchronously begin a successor Paste.
    this.#task = null
    if (pending?.task === previous) this.#pendingTaskCleanup = null
    let abortFailed = false
    let abortError
    try { previous?.abort() }
    catch (error) {
      abortFailed = true
      abortError = error
    }
    // An owner AbortController can throw before dispatching its signal.
    // Explicitly revoke provisional URL leases even if it never notifies
    // their listener, without touching a newer task's resources.
    if (pending?.task === previous) pending.release()
    if (abortFailed) this.#reportResourceReleaseError(abortError)
  }

  /** The diagnostics sink is an observer, never an authoring or lifecycle controller.
   * @template T
   * @param {(sink: import('./types').DiagnosticsSink) => T} operation
   * @returns {T | undefined}
   */
  #observeDiagnostics(operation) {
    if (!this.#diagnostics) return undefined
    try {
      const observe = this.#runtime?.observeExtension
      return typeof observe === 'function'
        ? this.#runtime.observeExtension(() => operation(this.#diagnostics))
        : operation(this.#diagnostics)
    } catch { return undefined }
  }

  /** @param {'paste.failed' | 'cut.failed'} code
   * @param {string} operation
   * @param {unknown} error
   */
  #reportDiagnosticError(code, operation, error) {
    this.#observeDiagnostics(sink => sink.emit(code, {
      operation, errorName: sink.errorName(error),
    }))
  }

  /** @param {number | undefined} startedAt */
  #emitSlowDiagnostic(startedAt) {
    if (typeof startedAt !== 'number' || !Number.isFinite(startedAt)) return
    this.#observeDiagnostics(sink => {
      const durationMs = sink.now() - startedAt
      if (Number.isFinite(durationMs) && durationMs >= sink.threshold('pasteMs')) {
        sink.emit('paste.slow', { operation: 'clipboard.paste', durationMs })
      }
    })
  }

  // Cleanup must be independent of host diagnostics; reporting an error
  // while revoking one URL cannot leave later media leases unreleased.
  #reportResourceReleaseError(error) {
    try {
      this.#reportDiagnosticError('paste.failed', 'clipboard.object-url-release', error)
    } catch {}
  }

  destroy() {
    if (this.#destroyed) return
    // Revoke authority and detach the resource ledger before invoking
    // reentrant abort hooks or external URL providers.
    this.#destroyed = true
    const owned = this.#ownedObjectUrls
    this.#ownedObjectUrls = new Map()
    try { this.cancelPendingTask() }
    catch (error) { this.#reportResourceReleaseError(error) }
    try { this.#controller.abort() }
    catch (error) { this.#reportResourceReleaseError(error) }
    for (const [url, owner] of owned) {
      try { owner.revokeObjectURL(url) }
      catch (error) { this.#reportResourceReleaseError(error) }
    }
    owned.clear()
  }

  handleTransaction(event) {
    if (!this.#task || this.#applyingPasteTask === this.#task) return
    const name = event?.name
    // The async Paste captured one document revision. Any other committed
    // change makes that lease stale, even when another block was edited.
    // Abort immediately so a resolver that ignores cancellation cannot keep
    // uncommitted local video URLs alive until it eventually completes.
    if (event?.origin === 'history'
      || name === 'document.render'
      || name === 'document.clear'
      || (Array.isArray(event?.changes) && event.changes.length > 0)) {
      this.cancelPendingTask()
    }
  }

  #writeCanonicalClipboard(data,fragment,{html='',text=''}={}){
    const encoded=encodeClipboardFragment(fragment)
    try{
      data.setData('text/plain',String(text??''))
      data.setData('text/html',writeClipboardHtmlCarrier(encoded,String(html)))
      data.setData(CLIPBOARD_FRAGMENT_MIME,encoded)
      return data.getData(CLIPBOARD_FRAGMENT_MIME)===encoded
    }catch{
      return false
    }
  }

  #onCopy(event) {
    if (this.#destroyed || this.#controller.signal.aborted || event.defaultPrevented || !event.clipboardData || !this.#ownsEvent(event)) return
    // Copy is available in read-only mode, but the old event is never owned
    // after an application's target/ownership callback destroyed this editor.
    if(!this.#isAlive())return
    // Registered plain-text controls own their native Copy as well as Cut and
    // Paste. A stale cross-block selection must not export document fragments.
    const inputOwner=this.#reconciler.resolveEditableTarget(event.target)
    if(!this.#isAlive()||inputOwner?.mode==='plain-text')return
    const ownerDocument = this.#root.ownerDocument

    if (this.#crossSelection?.active) {
      const whole = this.#crossSelection.wholeBlockIds
      if (whole.length) {
        const plan=this.#runtime.prepareLogicalClipboardSlice(this.#crossSelection.bookmark,whole)
        if(!plan)return
        const records=plan.parts.map(part=>part.block)
        const html = []
        const plain = []
        for (const id of whole) {
          const projection = clipboardHtmlFromShell(this.#reconciler.getElement(id), ownerDocument)
          if (!projection) continue
          html.push(projection)
          const template = ownerDocument.createElement('template')
          template.innerHTML = /** @type {any} */ (toTrustedHtml(projection, ownerDocument))
          plain.push(clipboardPlainText(template.content))
        }
        const fragment = createClipboardFragment(records.map(record => ({
          kind: 'block',
          block: transferBlockFromRecord(record),
        })))
        if(!this.#writeCanonicalClipboard(event.clipboardData,fragment,{
          html:html.join(''),
          text:plain.join('\n'),
        }))return
        event.preventDefault()
        return
      }

      const plan=this.#runtime.prepareLogicalClipboardSlice(this.#crossSelection.bookmark)
      if(!plan)return
      const fragment=createClipboardFragment(plan.parts.map(part=>part.kind==='block'
        ?{kind:'block',block:transferBlockFromRecord(part.block)}
        :{kind:'rich-text',html:part.html,inline:part.inline}))
      const range=this.#crossSelection.range
      let html=''
      let text=''
      if(range){
        const sourceWidgets=[...this.#root.querySelectorAll('[data-inline-plugin]')]
          .filter(widget=>range.intersectsNode(widget))
        const container=ownerDocument.createElement('div')
        container.appendChild(range.cloneContents())
        stripHiddenClipboardWidgets(sourceWidgets,container)
        stripClipboardProjection(container)
        html=container.innerHTML
        text=clipboardPlainText(container)
      }
      if(!this.#writeCanonicalClipboard(event.clipboardData,fragment,{
        html,
        text,
      }))return
      event.preventDefault()
      return
    }

    const owner = this.#reconciler.resolveEditableTarget(event.target)
    if (!owner || owner.mode !== 'rich-text') return
    const bookmark=this.#selection.capture()
    const range = selectionRange(bookmark, owner)
    if (!range || range.start === range.end) return
    const plan=this.#runtime.prepareLogicalClipboardSlice(bookmark)
    if(!plan)return
    const fragment=createClipboardFragment(plan.parts.map(part=>part.kind==='block'
      ?{kind:'block',block:transferBlockFromRecord(part.block)}
      :{kind:'rich-text',html:part.html,inline:part.inline}))
    const presentation=clipboardFromRichTextSelection(owner.element,range)
    if(!this.#writeCanonicalClipboard(event.clipboardData,fragment,presentation))return
    event.preventDefault()
  }

  #onCut(event) {
    if (this.#destroyed || this.#controller.signal.aborted || this.#runtime.readOnly || event.defaultPrevented || !event.clipboardData || !this.#ownsEvent(event)) return
    if(!this.#canPresent())return
    // An auxiliary text field owns its own clipboard even when a stale
    // cross-block selection still exists elsewhere in the editor.
    const inputOwner = this.#reconciler.resolveEditableTarget(event.target)
    if(!this.#canPresent()||inputOwner?.mode === 'plain-text')return
    if (event.isComposing || this.#isComposing()) {
      // Native IME preedit is not a committed canonical selection. Never
      // export it as a structural Cut or let the browser delete model-owned
      // rich text. Native plain-text inputs still own their Cut event.
      const owner = this.#reconciler.resolveEditableTarget(event.target)
      if (owner?.mode !== 'plain-text' && (this.#crossSelection?.active || owner?.mode === 'rich-text')) {
        event.preventDefault()
      }
      return
    }
    try {
    const ownerDocument=this.#root.ownerDocument
    const focusVersion=this.#readNativeFocusVersion()

    if (this.#crossSelection?.active) {
      // Once core owns a cross-block selection, never delegate a failed Cut
      // to the browser: native deletion bypasses canonical transactions.
      event.preventDefault()
      const whole = this.#crossSelection.wholeBlockIds
      if (whole.length) {
        const plan=this.#runtime.prepareLogicalClipboardSlice(this.#crossSelection.bookmark,whole)
        if(!plan)return
        const records=plan.parts.map(part=>part.block)
        const html=[]
        const plain=[]
        for(const id of whole){
          const projection=clipboardHtmlFromShell(this.#reconciler.getElement(id),ownerDocument)
          if(!projection)continue
          html.push(projection)
          const template=ownerDocument.createElement('template')
          template.innerHTML=/** @type {any} */(toTrustedHtml(projection,ownerDocument))
          plain.push(clipboardPlainText(template.content))
        }
        const fragment=createClipboardFragment(records.map(record=>({
          kind:'block',
          block:transferBlockFromRecord(record),
        })))
        const generation=this.#runtime.generation
        const revision=this.#runtime.revision
        const selected=[...whole]
        if(!this.#writeCanonicalClipboard(event.clipboardData,fragment,{
          html:html.join(''),
          text:plain.join('\n'),
        }))return
        if(
          generation!==this.#runtime.generation
          ||revision!==this.#runtime.revision
          ||!sameIds(selected,this.#crossSelection?.wholeBlockIds)
        )return
        if(!this.#canPresent())return
        const { result, canPresent }=this.#mutateCut(()=>this.#runtime.applyPreparedClipboardCut(plan))
        if(!result||!canPresent()||!this.#canPresent(focusVersion))return
        this.#crossSelection.clear()
        if(canPresent()&&this.#canPresent(focusVersion))this.#view.reconcileInteraction()
        if(canPresent()&&this.#canPresent(focusVersion))this.#view.setCurrent(result.blockId)
        return
      }

      const plan=this.#runtime.prepareLogicalClipboardSlice(this.#crossSelection.bookmark)
      if(!plan)return
      const fragment=createClipboardFragment(plan.parts.map(part=>part.kind==='block'
        ?{kind:'block',block:transferBlockFromRecord(part.block)}
        :{kind:'rich-text',html:part.html,inline:part.inline}))
      const range=this.#crossSelection.range
      let html=''
      let text=''
      if(range){
        const sourceWidgets=[...this.#root.querySelectorAll('[data-inline-plugin]')]
          .filter(widget=>range.intersectsNode(widget))
        const container=ownerDocument.createElement('div')
        container.appendChild(range.cloneContents())
        stripHiddenClipboardWidgets(sourceWidgets,container)
        stripClipboardProjection(container)
        html=container.innerHTML
        text=clipboardPlainText(container)
      }
      if(!this.#writeCanonicalClipboard(event.clipboardData,fragment,{
        html,
        text,
      }))return
      if(!sameBookmark(plan.bookmark,this.#crossSelection?.bookmark))return
      if(!this.#canPresent())return
      const { result, canPresent }=this.#mutateCut(() => this.#runtime.applyPreparedClipboardCut(plan))
      if(!result||!canPresent()||!this.#canPresent(focusVersion))return
      this.#crossSelection.clear()
      if(canPresent()&&this.#canPresent(focusVersion))this.#view.reconcileInteraction()
      if(result?.blockId&&canPresent()&&this.#canPresent(focusVersion))this.#view.setCurrent(result.blockId)
      return
    }

    const owner = this.#reconciler.resolveEditableTarget(event.target)
    if (!owner || owner.mode !== 'rich-text') return
    // Guard native deletion before any fallible selection or slice preparation.
    event.preventDefault()
    const bookmark=this.#selection.capture()
    const range = selectionRange(bookmark, owner)
    if (!range || range.start === range.end) return
    const plan=this.#runtime.prepareLogicalClipboardSlice(bookmark)
    if(!plan)return
    const fragment=createClipboardFragment(plan.parts.map(part=>part.kind==='block'
      ?{kind:'block',block:transferBlockFromRecord(part.block)}
      :{kind:'rich-text',html:part.html,inline:part.inline}))
    const presentation=clipboardFromRichTextSelection(owner.element,range)
    if(!this.#writeCanonicalClipboard(event.clipboardData,fragment,presentation))return
    if(!sameBookmark(plan.bookmark,this.#selection.capture())||!this.#canPresent())return
    const { result, canPresent }=this.#mutateCut(() => this.#runtime.applyPreparedClipboardCut(plan))
    if(!result||!canPresent()||!this.#canPresent(focusVersion))return
    this.#view.reconcileInteraction()
    if(result?.blockId&&canPresent()&&this.#canPresent(focusVersion))this.#view.setCurrent(result.blockId)
    } catch (error) {
      this.#reportDiagnosticError('cut.failed', 'clipboard.cut', error)
    }

  }

  #onPaste(event) {
    // The ingress lease belongs to exactly one synchronous Paste. A nested
    // owned Paste may take precedence during a clipboard/provider callback.
    const modeEpoch=this.#runtime.modeEpoch
    if (this.#destroyed || this.#controller.signal.aborted || this.#runtime.readOnly || event.defaultPrevented) return
    const previousTurn=this.#pasteTurn
    const turn={}
    this.#pasteTurn=turn
    let owned
    try{owned=this.#ownsEvent(event)}
    catch(error){
      if(this.#pasteTurn===turn)this.#pasteTurn=previousTurn
      throw error
    }
    if(!owned){
      if(this.#pasteTurn===turn)this.#pasteTurn=previousTurn
      return
    }
    // Event ownership lookup, field resolution and abort listeners can invoke
    // host callbacks that synchronously destroy this editor. Each boundary
    // must revoke the old Paste before inspecting clipboard data.
    if (!this.#canPaste(modeEpoch,turn,event)) return
    const owner = this.#reconciler.resolveEditableTarget(event.target)
    if (owner?.mode === 'plain-text') {
      if(this.#pasteTurn===turn)this.#pasteTurn=previousTurn
      return
    }
    if (!this.#canPaste(modeEpoch,turn,event)) return
    this.cancelPendingTask()
    if (!this.#canPaste(modeEpoch,turn,event)) return
    const startedAt = this.#observeDiagnostics(sink => sink.now())
    if (!this.#canPaste(modeEpoch,turn,event)) return
    try {
      return this.#applyPaste(event,modeEpoch,turn)
    } catch (error) {
      // A failed owned Paste stays consumed while this owner is live, but a
      // callback that destroyed the editor cannot claim detached DOM events.
      if (this.#canPaste(modeEpoch,turn,event)) event.preventDefault()
      this.#reportDiagnosticError('paste.failed', 'clipboard.paste', error)
      return
    } finally {
      if (!this.#task) this.#emitSlowDiagnostic(startedAt)
    }
  }

  #applyPaste(event,modeEpoch,turn) {
    if (!this.#canPaste(modeEpoch,turn,event)) return
    const focusVersion=this.#readNativeFocusVersion()
    const data = event.clipboardData
    if (!data || !this.#canPaste(modeEpoch,turn,event)) return

    // Reading a ClipboardData implementation's formats may run host code.
    // A retired owner cannot claim that event, even if its MIME remains valid.
    const formats = Array.from(data.types ?? [])
    const privateFormatPresent = formats.includes(CLIPBOARD_FRAGMENT_MIME)
    if (!this.#canPaste(modeEpoch,turn,event)) return
    // The operating system or browser may retain standard HTML while stripping
    // custom MIME. Read the advertised HTML only once and use its explicit
    // canonical carrier through the same validated, atomic fragment path.
    let htmlForPaste
    let htmlCarrier = null
    if (!privateFormatPresent && formats.includes('text/html')) {
      htmlForPaste = data.getData('text/html')
      if (!this.#canPaste(modeEpoch,turn,event)) return
      htmlCarrier = readClipboardHtmlCarrier(htmlForPaste, this.#root.ownerDocument)
      if (!this.#canPaste(modeEpoch,turn,event)) return
    }
    if (privateFormatPresent || htmlCarrier !== null) {
      event.preventDefault()
      let fragment
      try {
        const privatePayload = privateFormatPresent ? data.getData(CLIPBOARD_FRAGMENT_MIME) : htmlCarrier
        if (!this.#canPaste(modeEpoch,turn,event)) return
        fragment = decodeClipboardFragment(privatePayload)
        if (!this.#canPaste(modeEpoch,turn,event)) return
      } catch (error) {
        this.#reportDiagnosticError('paste.failed', 'clipboard.private-fragment', error)
        return
      }

      if (this.#crossSelection?.active) {
        const plan=this.#runtime.prepareLogicalClipboardSlice(this.#crossSelection.bookmark, this.#crossSelection.wholeBlockIds)
        if(!plan||!this.#canPaste(modeEpoch,turn,event))return
        try {
          const { result, canPresent }=this.#mutatePaste(() => this.#runtime.replacePreparedClipboardSlice(plan,fragment.parts))
          if(result&&canPresent()&&this.#canPaste(modeEpoch,turn,event,focusVersion)){
            this.#crossSelection.clear()
            if(canPresent()&&this.#canPaste(modeEpoch,turn,event,focusVersion))this.#view.reconcileInteraction()
            if(canPresent()&&this.#canPaste(modeEpoch,turn,event,focusVersion))this.#view.setCurrent(result.blockId)
          }
        } catch (error) {
          this.#reportDiagnosticError('paste.failed', 'clipboard.private-composite', error)
        }
        return
      }

      const owner = this.#reconciler.resolveEditableTarget(event.target)
      if (!owner||!this.#canPaste(modeEpoch,turn,event)) return
      const range = selectionRange(this.#selection.capture(), owner)
      if (!range||!this.#canPaste(modeEpoch,turn,event)) return

      try {
        const { result, canPresent } = this.#mutatePaste(() => this.#runtime.insertClipboardParts(
          owner.blockId,
          owner.fieldKey,
          range,
          fragment.parts,
        ))
        if(canPresent()&&this.#canPaste(modeEpoch,turn,event,focusVersion))this.#view.reconcileInteraction()
        if(canPresent()&&this.#canPaste(modeEpoch,turn,event,focusVersion))this.#view.setCurrent(result.blockId)
      } catch (error) {
        this.#reportDiagnosticError('paste.failed', 'clipboard.private-fragment', error)
      }
      return
    }

    if (this.#crossSelection?.active) {
      const files=[...(data.files??[])]
      if(!this.#canPaste(modeEpoch,turn,event))return
      let preparedTarget=null
      if(files.length){
        const capture=()=>({
          bookmark:this.#crossSelection.bookmark,
          wholeBlockIds:this.#crossSelection.wholeBlockIds,
          native:this.#selection.capture(),
        })
        const selection=capture()
        const key=JSON.stringify(selection)
        const stillSelected=()=>JSON.stringify(capture())===key
        preparedTarget=this.#runtime.prepareLogicalClipboardSlice(selection.bookmark,selection.wholeBlockIds)
        if(!preparedTarget||!this.#canPaste(modeEpoch,turn,event))return
        const routed=this.#fileRoutes(files,preparedTarget.focus.blockId,modeEpoch,turn,event)
        if(!stillSelected()||!this.#canPaste(modeEpoch,turn,event))return
        if(routed?.length){
          event.preventDefault()
          const {focus}=preparedTarget
          const range={start:focus.offset,end:focus.offset}
          this.#beginAsync(focus,range,routed,{plan:preparedTarget,stillSelected})
          return
        }
      }
      const html=htmlForPaste ?? data.getData('text/html')
      if(!this.#canPaste(modeEpoch,turn,event))return
      const text=data.getData('text/plain')
      if(!this.#canPaste(modeEpoch,turn,event))return
      const plan=preparedTarget??this.#runtime.prepareLogicalClipboardSlice(this.#crossSelection.bookmark, this.#crossSelection.wholeBlockIds)
      if(!plan||!this.#canPaste(modeEpoch,turn,event))return

      let parts=null
      if(html){
        try{
          const imported=this.#runtime.prepareHtmlImport(html,plan.focus.blockId)
          if(!this.#canPaste(modeEpoch,turn,event))return
          if(imported?.kind==='inline'){
            parts=[{kind:'rich-text',html:imported.html}]
          }else if(imported?.kind==='blocks'){
            parts=imported.blocks.map(block=>({
              kind:'local-block',
              type:block.type,
              data:block.data,
            }))
          }
        }catch(error){
          if(this.#canPaste(modeEpoch,turn,event))event.preventDefault()
          this.#reportDiagnosticError('paste.failed', 'clipboard.html-selection', error)
          return
        }
      }
      if(!parts&&text){
        parts=[{
          kind:'rich-text',
          html:escapeHtml(text).replace(/\r\n?|\n/g,'<br>'),
        }]
      }
      if(!this.#canPaste(modeEpoch,turn,event))return
      if(!parts?.length){
        // A file-only Paste with no registered resolver cannot be applied
        // natively to just one field of a Rector-owned composite selection.
        if(files.length)event.preventDefault()
        return
      }

      event.preventDefault()
      try{
        const { result, canPresent }=this.#mutatePaste(() => this.#runtime.replacePreparedClipboardSlice(plan,parts))
        if(result&&canPresent()&&this.#canPaste(modeEpoch,turn,event,focusVersion)){
          this.#crossSelection.clear()
          if(canPresent()&&this.#canPaste(modeEpoch,turn,event,focusVersion))this.#view.reconcileInteraction()
          if(canPresent()&&this.#canPaste(modeEpoch,turn,event,focusVersion))this.#view.setCurrent(result.blockId)
        }
      }catch(error){
        this.#reportDiagnosticError('paste.failed', 'clipboard.selection-paste', error)
      }
      return
    }

    const owner = this.#reconciler.resolveEditableTarget(event.target)
    if (!owner||!this.#canPaste(modeEpoch,turn,event)) return
    const range = selectionRange(this.#selection.capture(), owner)
    if (!range||!this.#canPaste(modeEpoch,turn,event)) return

    const files = [...(data.files ?? [])]
    if (!this.#canPaste(modeEpoch,turn,event)) return
    if (files.length) {
      const routed = this.#fileRoutes(files,owner.blockId,modeEpoch,turn,event)
      if (!routed?.length || !this.#canPaste(modeEpoch,turn,event)) return
      event.preventDefault()
      this.#beginAsync(owner, range, routed)
      return
    }

    const html = htmlForPaste ?? data.getData('text/html')
    if (!this.#canPaste(modeEpoch,turn,event)) return
    const text = data.getData('text/plain')
    if (!this.#canPaste(modeEpoch,turn,event)) return
    // An owned Paste with no author content is a no-op. In particular it
    // must not turn a selected rich-text range into an empty replacement.
    if (!html && !text) {
      event.preventDefault()
      return
    }
    if (!html && text && this.#inlineCommands?.pasteText?.(text, {
      blockId: owner.blockId,
      fieldKey: owner.fieldKey,
      range,
    })) {
      if (this.#canPaste(modeEpoch,turn,event)) event.preventDefault()
      return
    }
    if (!this.#canPaste(modeEpoch,turn,event)) return

    if (html) {
      let plan
      try {
        plan = this.#runtime.prepareHtmlImport(html, owner.blockId)
        if (!this.#canPaste(modeEpoch,turn,event)) return
      } catch (error) {
        event.preventDefault()
        this.#reportDiagnosticError('paste.failed', 'clipboard.html-import', error)
        return
      }

      if (plan) {
        event.preventDefault()
        if (plan.kind === 'inline') {
          this.#replaceLocal(owner, range, { kind: 'html', html: plan.html })
          return
        }

        if(typeof plan.leadingInlineHtml==='string'){
          // A leading text-like root belongs at the native caret. Replace
          // selected author text and insert later block roots atomically.
          const parts=plan.blocks.map((block,index)=>index===0
            ?{kind:'rich-text',html:plan.leadingInlineHtml}
            :{kind:'local-block',type:block.type,data:block.data})
          const { result, canPresent }=this.#mutatePaste(() => this.#runtime.insertClipboardParts(
            owner.blockId,owner.fieldKey,range,parts,
          ))
          if(canPresent()&&this.#canPaste(modeEpoch,turn,event,focusVersion))this.#view.reconcileInteraction()
          if(result?.blockId&&canPresent()&&this.#canPaste(modeEpoch,turn,event,focusVersion))this.#view.setCurrent(result.blockId)
          return
        }
        // A structural first root (table, image, etc.) is inserted after
        // the current block in v1. Its presence does not delete selected
        // inline text in the existing block.
        const { result: inserted, canPresent }=this.#mutatePaste(() => this.#runtime.insertLocalBlocks(
          owner.blockId,plan.blocks,{replaceEmpty:range.start===range.end,name:'clipboard.html-import'},
        ))
        if(canPresent()&&this.#canPaste(modeEpoch,turn,event,focusVersion))this.#view.reconcileInteraction()
        const last=inserted.at(-1)
        if(last&&canPresent()&&this.#canPaste(modeEpoch,turn,event,focusVersion))this.#view.setCurrent(last)
        return
      }
    }

    const input = { kind: /** @type {'text'} */ ('text'), text }
    const route = this.#route(input, owner.blockId, modeEpoch, turn, event)
    if (!this.#canPaste(modeEpoch,turn,event)) return
    event.preventDefault()
    if (route) {
      this.#beginAsync(owner, range, [{ input, route }])
      return
    }

    const lines = text.split(/\r\n?|\n/).filter(line => line.length > 0)
    // v1 Paste ignores newline-only input; do not delete the selected range
    // when no non-empty segment is available after routing/pattern handling.
    if (!lines.length) return
    if (lines.length > 1) {
      const { result, canPresent } = this.#mutatePaste(() => this.#runtime.insertClipboardParts(
        owner.blockId, owner.fieldKey, range,
        lines.map(line => ({ kind: 'rich-text', html: escapeHtml(line) })),
      ))
      if(canPresent()&&this.#canPaste(modeEpoch,turn,event,focusVersion))this.#view.reconcileInteraction()
      if(canPresent()&&this.#canPaste(modeEpoch,turn,event,focusVersion))this.#view.setCurrent(result.blockId)
      return
    }
    // v1 pastes one meaningful line without leading/trailing empty lines.
    // Keep the earlier pattern/plug-in routing on the full clipboard text,
    // but use the normalized lone segment for ordinary local rich-text Paste.
    this.#replaceLocal(owner, range, { kind: 'text', text: lines[0] })
  }

  #ownsEvent(event) {
    const path = typeof event.composedPath === 'function' ? event.composedPath() : []
    const target = path.find(node => node && typeof node.closest === 'function') ?? event.target
    if (!target || !this.#root.contains(target)) return false
    const owner = this.#reconciler.resolveEditableTarget(target)
    if (owner?.mode === 'plain-text' && (target === owner.element || owner.element.contains(target))) return true
    if (owner?.mode === 'rich-text' && editingHostForEvent(this.#root, target) === owner.element) return true
    // Button/chrome and locked widget controls retain native clipboard
    // ownership. A stale model selection cannot authorize their gestures.
    return !target.closest?.('input, textarea, select, button, [contenteditable="true"], [contenteditable="false"], [data-inline-plugin]')
  }

  #mutateCut(operation) {
    try {
      const command=this.#mutateWithSelection('clipboard.cut', operation, result => {
        if (!result?.blockId) return null
        const fields = this.#reconciler.getEditableFields(result.blockId)
        const field = fields.find(field => field.key === result.focus?.fieldKey) ?? fields[0]
        const point = { blockId: result.blockId, fieldKey: field?.key ?? '', offset: result.focus?.offset ?? 0 }
        return { anchor: point, focus: { ...point } }
      })
      const { result, canPresent, focusVersion } = command
      if(result?.blockId&&canPresent())this.#scheduleFocus(result.blockId,result.focus??{offset:'start'},focusVersion)
      return command
    } catch(error) {
      this.#reportDiagnosticError('cut.failed', 'clipboard.cut', error)
      return { result: null, canPresent: () => false }
    }
  }

  /** @param {string} blockId @param {any} focus @param {number} focusVersion @param {AbortSignal|null} [taskSignal] */
  #scheduleFocus(blockId,focus,focusVersion,taskSignal=null) {
    if(!this.#canPresent()||taskSignal?.aborted||focusVersion!==this.#readNativeFocusVersion())return
    const generation=this.#runtime.generation,revision=this.#runtime.revision
    const modeEpoch=this.#runtime.modeEpoch
    const mounted=this.#view.element?.(blockId)
    // Native focus changes are not author revisions. The logical caret is
    // separately owned by the user and must not be overwritten by a queued
    // clipboard operation after the user moves it within the same field.
    // The pre-commit focus version also protects host controls when a commit
    // observer has already moved native focus outside the logical selection.
    // Projection blur without a new focus owner can still receive the caret.
    // Composite cross-block selections are deactivated after this scheduler
    // runs; their focus version and canonical owner remain authoritative.
    const selected=this.#crossSelection?.active ? null : this.#selection.capture()
    queueMicrotask(()=>{
      if(!this.#canPresent()||taskSignal?.aborted
        ||generation!==this.#runtime.generation||revision!==this.#runtime.revision
        ||modeEpoch!==this.#runtime.modeEpoch||!this.#runtime.has(blockId)
        ||(mounted&&this.#view.element?.(blockId)!==mounted)
        ||(this.#view.currentId&&this.#view.currentId!==blockId)
        ||(selected&&!sameBookmark(selected,this.#selection.capture()))
        ||focusVersion!==this.#readNativeFocusVersion())return
      this.#view.focus(blockId,focus)
    })
  }

  #mutatePaste(operation) {
    const command=this.#mutateWithSelection('clipboard.paste', operation, result => {
      const blockId = Array.isArray(result) ? result.at(-1) : result?.blockId
      if (!blockId) return null
      const fields = this.#reconciler.getEditableFields(blockId)
      const field = result?.focus ? fields.find(field => field.key === result.focus.fieldKey) : fields[0]
      const offset = result?.focus?.offset ?? (field?.mode === 'plain-text' ? field.element.value.length
        : field ? getTextLength(field.element) : 0)
      const point = { blockId, fieldKey: result?.focus?.fieldKey ?? field?.key ?? '', offset }
      return { anchor: point, focus: { ...point } }
    })
    const { result, canPresent, focusVersion } = command
    const blockId=Array.isArray(result)?result.at(-1):result?.blockId
    if(blockId&&canPresent())this.#scheduleFocus(blockId,result?.focus??{offset:'end'},focusVersion,this.#task?.signal)
    return command
  }

  #replaceLocal(owner, range, replacement) {
    const point = offset => ({ blockId: owner.blockId, fieldKey: owner.fieldKey, offset })
    const { result, canPresent, focusVersion } = this.#mutateWithSelection('clipboard.paste', () => this.#runtime.replaceLogicalRange(
      { anchor: point(range.start), focus: point(range.end) }, replacement,
    ), caret => caret ? { anchor: caret, focus: { ...caret } } : null)
    if (!result) return false
    if (!canPresent()) return true
    this.#scheduleFocus(result.blockId,{fieldKey:result.fieldKey,offset:result.offset},focusVersion)
    if (!canPresent()) return true
    this.#view.reconcileInteraction()
    if (canPresent()) this.#view.setCurrent(result.blockId)
    return true
  }

  #mutateWithSelection(name, operation, bookmarkFor) {
    const focusVersion = this.#readNativeFocusVersion()
    const generation = this.#runtime.generation, modeEpoch = this.#runtime.modeEpoch
    const ownsFocus = () => this.#canPresent(focusVersion)
      && this.#runtime.generation === generation && this.#runtime.modeEpoch === modeEpoch
    let selectionCurrent
    const result = this.#runtime.interact(name, operation, outcome => {
      const bookmark = bookmarkFor(outcome)
      selectionCurrent = captureSelectionCheck(this.#selection)
      return bookmark
    })
    const canPresent = () => ownsFocus() && (!selectionCurrent || (selectionCurrent() && ownsFocus()))
    return { result, canPresent, focusVersion }
  }


  #isAlive() {
    return !this.#destroyed && !this.#controller.signal.aborted
      && this.#runtime.health !== 'destroyed'
      && this.#runtime.health !== 'failed'
  }

  /** @param {number|null} [focusVersion] */
  #canPresent(focusVersion=null) {
    // A committed Cut/Paste may synchronously notify a host that destroys its
    // editor. Preserve the canonical result while retiring old view, selection
    // and deferred focus work before it can touch detached fields.
    return this.#isAlive() && !this.#runtime.readOnly
      && (focusVersion===null || focusVersion===this.#readNativeFocusVersion())
  }

  /** @param {number|null} [focusVersion] */
  #canPaste(modeEpoch,turn,event,focusVersion=null) {
    // Read-only round trips revoke old event authority even when the editor
    // is writable again. A later owned Paste also revokes the previous turn:
    // consume that now-stale DOM event without a second canonical mutation.
    if (!this.#canPresent(focusVersion) || this.#runtime.modeEpoch !== modeEpoch) return false
    if (this.#pasteTurn !== turn) {
      event?.preventDefault()
      return false
    }
    return true
  }

  #route(input, blockId, modeEpoch, turn, event) {
    return this.#runtime.prepareExtensionValue(() => {
      if (!this.#canPaste(modeEpoch, turn, event)) return null
      // Matchers are independently evaluated against the same event-owned
      // envelope. A rejected plugin may mutate its argument, but must not
      // influence later candidates or the winning resolver's input.
      const original = input.kind === 'file'
        ? { kind: 'file', file: input.file }
        : { kind: 'text', text: input.text }
      const current = this.#runtime.peek(blockId)
      if (!this.#canPaste(modeEpoch, turn, event)) return null
      const ordered = current
        ? [current.type, ...this.#registry.blockTypes.filter(type => type !== current.type)]
        : this.#registry.blockTypes

      for (const type of ordered) {
        if (!this.#canPaste(modeEpoch, turn, event)) return null
        const definition = this.#registry.getBlockDefinition(type)
        if (!this.#canPaste(modeEpoch, turn, event)) return null
        const paste = definition?.capabilities?.paste
        if (!paste) continue
        const accepts = paste.accepts
        if (typeof accepts !== 'function') {
          throw new TypeError(`Paste accepts() for "${type}" must be a function`)
        }
        const accepted = synchronousResult(Reflect.apply(accepts, paste, [{ ...original }]))
        // A plugin may synchronously change mode, destroy its owner or start
        // a newer Paste while matching. Do not visit the next candidate.
        if (!this.#canPaste(modeEpoch, turn, event)) return null
        if (typeof accepted !== 'boolean') {
          throw new TypeError(`Paste accepts() for "${type}" must return a boolean`)
        }
        if (accepted) {
          const resolve = paste.resolve
          if (typeof resolve !== 'function') {
            throw new TypeError(`Paste resolve() for "${type}" must be a function`)
          }
          // Own the selected hook with its original receiver before resolution awaits.
          return Object.freeze({
            type,
            resolve: context => Reflect.apply(resolve, paste, [{ ...original }, context]),
          })
        }
      }
      return null
    })
  }

  #fileRoutes(files,blockId,modeEpoch,turn,event) {
    const routed=[]
    for (const file of files) {
      // A file matcher can retire the event before the next file is read.
      if(!this.#canPaste(modeEpoch,turn,event))return null
      const input={kind: /** @type {'file'} */ ('file'),file}
      const route=this.#route(input,blockId,modeEpoch,turn,event)
      if(!this.#canPaste(modeEpoch,turn,event))return null
      if(route)routed.push({input,route})
    }
    return routed
  }

  #beginAsync(owner, range, items, composite = null) {
    if (this.#destroyed || this.#controller.signal.aborted) return
    this.cancelPendingTask()
    const startedAt = this.#observeDiagnostics(sink => sink.now())
    if (this.#destroyed || this.#controller.signal.aborted) return
    const AbortControllerCtor = this.#root.ownerDocument.defaultView?.AbortController ?? AbortController
    const task = new AbortControllerCtor()
    this.#task = task
    let generation, revision, modeEpoch, selectionKey
    let targetCurrent=true
    try {
      generation=this.#runtime.generation
      revision=this.#runtime.revision
      modeEpoch=this.#runtime.modeEpoch
      if(composite)targetCurrent=composite.stillSelected()
      else selectionKey=JSON.stringify(this.#selection.capture())
    } catch (error) {
      // Failed staging must not leave a half-open task behind. A reentrant
      // newer Paste may already own #task; never cancel its lease.
      if (this.#task === task) this.cancelPendingTask()
      throw error
    }
    // The async resolver owns both its task token and the control epoch. A
    // read-only round trip revokes this lease even if a caller missed the
    // synchronous task-cancellation notification.
    const stillOwned=()=>!this.#destroyed
      &&!this.#controller.signal.aborted
      &&!task.signal.aborted
      &&this.#task===task
      &&!this.#runtime.readOnly
      &&this.#runtime.health!=='destroyed'
      &&this.#runtime.health!=='failed'
      &&this.#runtime.modeEpoch===modeEpoch
    if(!targetCurrent||!stillOwned()){
      if(this.#task===task)this.cancelPendingTask()
      return
    }
    const abort = () => task.abort(this.#controller.signal.reason)
    this.#controller.signal.addEventListener('abort', abort, { once: true, signal: task.signal })
    const pendingObjectUrls = []
    let applying = false
    const releasePending = () => {
      // Abort may be dispatched reentrantly by onCommit or a new Paste during
      // the current synchronous transaction. Until that transaction settles,
      // the blob may already be canonical and needed for Undo/Redo.
      if (applying) return
      for (const { url, owner } of pendingObjectUrls.splice(0)) {
        try { owner.revokeObjectURL(url) }
        catch (error) { this.#reportResourceReleaseError(error) }
      }
    }
    task.signal.addEventListener('abort', releasePending, { once: true })
    if (this.#task === task) this.#pendingTaskCleanup = { task, release: releasePending }
    const retainPersisted = () => {
      if (this.#controller.signal.aborted) {
        releasePending()
        return
      }
      for (const { url, owner } of pendingObjectUrls.splice(0)) {
        if (this.#controller.signal.aborted || this.#destroyed) {
          try { owner.revokeObjectURL(url) } catch (error) { this.#reportResourceReleaseError(error) }
        } else if (this.#adoptObjectURL) {
          try { this.#adoptObjectURL(url, owner) }
          catch (error) {
            // Rejection occurs before ownership transfer. Keep the accepted
            // URL readable even when an independent host rejects the handoff.
            if (this.#destroyed || this.#controller.signal.aborted) {
              try { owner.revokeObjectURL(url) } catch (failure) { this.#reportResourceReleaseError(failure) }
            } else this.#ownedObjectUrls.set(url, owner)
            this.#reportResourceReleaseError(error)
          }
        } else this.#ownedObjectUrls.set(url, owner)
      }
    }

    void (async () => {
      const resolved=[]
      for (const { input, route } of items) {
        if (!stillOwned() || !this.#runtime.has(owner.blockId) || !stillOwned()) return
        let result
        try {
          result = await route.resolve({
            signal: task.signal,
            ownerDocument: this.#root.ownerDocument,
            createObjectURL: file => {
              if (!stillOwned()) throw new Error('Clipboard Paste resource owner is retired')
              const owner = this.#root.ownerDocument.defaultView?.URL ?? URL
              if (typeof owner?.createObjectURL !== 'function'
                || typeof owner?.revokeObjectURL !== 'function') {
                throw new TypeError('Clipboard Paste needs an owning-document blob URL API')
              }
              const url = owner.createObjectURL(file)
              // URL creation can synchronously invoke app code that removes
              // the editor. A lease acquired after destruction must be
              // revoked immediately, not retained by the retired controller.
              if (!stillOwned()) {
                try { owner.revokeObjectURL(url) } catch {}
                throw new Error('Clipboard Paste resource owner was revoked during acquisition')
              }
              if (typeof url !== 'string' || !url) {
                try { owner.revokeObjectURL(url) } catch {}
                throw new TypeError('Clipboard Paste object URL must be a non-empty string')
              }
              pendingObjectUrls.push({ url, owner })
              return url
            },
            createId: prefix => {
              if (!stillOwned()) throw new Error('Clipboard paste task is no longer active')
              const id=this.#runtime.createDataId(prefix)
              // A host-supplied ID allocator is a synchronous extension
              // callback and can revoke this resolver while it runs.
              if (!stillOwned()) throw new Error('Clipboard paste task is no longer active')
              return id
            },
          })
        } catch (error) {
          if (stillOwned()) {
            if (this.#diagnostics) {
              this.#reportDiagnosticError('paste.failed', 'clipboard.paste', error)
            } else {
              console.warn('[Clipboard] paste resolver failed', error)
            }
          }
          return
        }
        if (!stillOwned() || !result) return
        resolved.push({type:route.type,result})
      }

      if(
        !stillOwned()
        ||this.#runtime.generation!==generation
        ||this.#runtime.revision!==revision
        ||(composite ? !composite.stillSelected() : JSON.stringify(this.#selection.capture())!==selectionKey)
        ||!stillOwned()
        ||!this.#runtime.has(owner.blockId)
        ||!stillOwned()
      )return

      let persisted = false
      this.#applyingPasteTask = task
      applying = true
      try{
        const focusVersion=this.#readNativeFocusVersion()
        const { result: applied, canPresent }=this.#mutatePaste(() => this.#runtime.applyPasteResults(
          owner.blockId,owner.fieldKey,range,resolved,composite?.plan,
        ))
        persisted = this.#runtime.revision !== revision
        if (composite && canPresent() && this.#canPresent(focusVersion)) this.#crossSelection.clear()
        if(canPresent()&&this.#canPresent(focusVersion))this.#view.reconcileInteraction()
        if(applied?.blockId&&canPresent()&&this.#canPresent(focusVersion))this.#view.setCurrent(applied.blockId)
      }catch(error){
        // A committed transaction can still encounter a presentation error.
        // If canonical revision advanced, the document already owns the blob.
        persisted ||= this.#runtime.revision !== revision

        if(!task.signal.aborted){
          this.#reportDiagnosticError('paste.failed', 'clipboard.paste-commit', error)
        }
      }finally {
        applying = false
        this.#applyingPasteTask = null
        if (persisted) retainPersisted()
        else releasePending()
      }
    })().catch(error => {
      // Host/DOM selection and runtime getters after await are fallible,
      // independently of the resolver and canonical commit try/catch blocks.
      // Contain these failures so the finalizer can release provisional URLs
      // and retire this task without surfacing an unhandled rejection.
      let owned = false
      try { owned = stillOwned() } catch {}
      if (!owned) return
      if (this.#diagnostics) {
        this.#reportDiagnosticError('paste.failed', 'clipboard.paste-task', error)
      } else {
        try { console.warn('[Clipboard] paste task failed', error) } catch {}
      }
    }).finally(() => {
      task.signal.removeEventListener('abort', releasePending)
      this.#controller.signal.removeEventListener('abort', abort)
      releasePending()
      this.#emitSlowDiagnostic(startedAt)
      if (this.#task === task) this.#task = null
      if (this.#pendingTaskCleanup?.task === task) this.#pendingTaskCleanup = null
    })
  }
}
