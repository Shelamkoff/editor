import { assert } from './regressions/harness.js'
import { waitForStyles } from './native-input-helpers.js'

// These fixtures contain plain authored text. Use native caret geometry
// instead of the editor's offset mapper, and independently check the full
// visible range before invoking a conversion action.
export function textOffset(field, node, offset) {
  assert(field.contains(node), 'selection endpoint is outside its expected field')
  const prefix = field.ownerDocument.createRange()
  prefix.selectNodeContents(field)
  prefix.setEnd(node, offset)
  return prefix.toString().length
}

export function assertCrossHighlight(start, startOffset, end, endOffset, expectedText) {
  const highlight = start.ownerDocument.defaultView.CSS?.highlights?.get('oe-cross-select-v2')
  assert(highlight?.size === 1, 'complete cross-field selection is not highlighted')
  const [range] = highlight
  assert(textOffset(start, range.startContainer, range.startOffset) === startOffset, 'logical selection start changed')
  assert(textOffset(end, range.endContainer, range.endOffset) === endOffset, 'logical selection end changed')
  assert(range.toString().replace(/\r?\n/g, '') === expectedText, 'logical selection content changed')
}

export async function selectCrossFields(entry, start, startOffset, end, endOffset, backward = false) {
  const doc = start.ownerDocument, view = doc.defaultView
  assert(doc === end.ownerDocument && entry.holder.contains(start) && entry.holder.contains(end) && start !== end,
    'cross-field fixture requires two mounted fields in one editor')
  const before = JSON.stringify(entry.editor.save().blocks)
  const beforeHistory = [entry.editor.canUndo, entry.editor.canRedo]
  const anchor = backward ? end : start, focus = backward ? start : end
  const anchorOffset = backward ? endOffset : startOffset, focusOffset = backward ? startOffset : endOffset
  await waitForStyles(doc)
  anchor.focus()
  await new Promise(resolve => view.requestAnimationFrame(() => view.requestAnimationFrame(resolve)))
  const point = (field, offset) => {
    const node = field.firstChild
    assert(node?.nodeType === 3 && node.data === field.textContent && offset >= 0 && offset <= node.length, 'fixture requires an exact plain-text offset')
    const range = doc.createRange()
    range.setStart(node, offset)
    range.collapse(true)
    const rect = range.getBoundingClientRect()
    assert(rect.height > 0, 'selection endpoint has no caret geometry')
    return { clientX: Math.ceil(rect.left + 0.1), clientY: Math.floor(rect.top + rect.height / 2) }
  }
  const from = point(anchor, anchorOffset), to = point(focus, focusOffset)
  // Exercise the same cross-field gesture handled by the editor rather than
  // assuming Selection.setBaseAndExtent can cross distinct editing hosts.
  anchor.dispatchEvent(new view.MouseEvent('mousedown', { bubbles: true, cancelable: true, button: 0, buttons: 1, ...from }))
  doc.dispatchEvent(new view.MouseEvent('mousemove', { bubbles: true, cancelable: true, button: 0, buttons: 1, ...to }))
  doc.dispatchEvent(new view.MouseEvent('mouseup', { bubbles: true, button: 0, buttons: 0, ...to }))
  await new Promise(resolve => view.requestAnimationFrame(() => view.requestAnimationFrame(resolve)))

  const ids = entry.editor.save().blocks.map(block => block.id)
  const startIndex = ids.indexOf(start.closest('[data-block-id]').dataset.blockId)
  const endIndex = ids.indexOf(end.closest('[data-block-id]').dataset.blockId)
  assert(startIndex >= 0 && (endIndex === startIndex || endIndex === startIndex + 1),
    'selection fixture requires fields within one block or adjacent blocks in document order')
  assert(JSON.stringify(entry.editor.blocks.selectedIds()) === JSON.stringify(ids.slice(startIndex, endIndex + 1)),
    'cross-field gesture did not select the intended owners')
  assertDirectedCrossSelection(start, startOffset, end, endOffset, backward)
  assert(JSON.stringify(entry.editor.save().blocks) === before
    && entry.editor.canUndo === beforeHistory[0] && entry.editor.canRedo === beforeHistory[1],
    'selection alone changed document or history')
}

/** Verify the independent author range and its actual directed DOM presentation.
 * A native single-host clip is acceptable only if it preserves the exact
 * anchor, focus owner and clipped endpoint alongside the full highlight.
 */
export function assertDirectedCrossSelection(start, startOffset, end, endOffset, backward = false) {
  const doc = start.ownerDocument
  const anchor = backward ? end : start, focus = backward ? start : end
  const anchorOffset = backward ? endOffset : startOffset, focusOffset = backward ? startOffset : endOffset
  assertCrossHighlight(start, startOffset, end, endOffset,
    start.textContent.slice(startOffset) + end.textContent.slice(0, endOffset))
  const native = doc.getSelection()
  assert(native.rangeCount === 1 && !native.isCollapsed, 'cross-field gesture did not retain a native selection')
  assert(textOffset(anchor, native.anchorNode, native.anchorOffset) === anchorOffset, 'native anchor or direction changed')
  if (focus.contains(native.focusNode)) {
    assert(textOffset(focus, native.focusNode, native.focusOffset) === focusOffset, 'native focus changed')
  } else {
    assert(doc.activeElement === anchor && textOffset(anchor, native.focusNode, native.focusOffset) === (backward ? 0 : anchor.textContent.length),
      'browser did not retain the exact directed single-host presentation')
  }
}
