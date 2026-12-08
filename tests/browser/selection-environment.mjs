// Independent browser API observations, not Rector pass/fail criteria.
// Executed in a disposable Playwright page with no editor or application code.
export async function inspectNativeSelectionEnvironment() {
  const root = document.createElement('section')
  root.tabIndex = -1
  const first = document.createElement('p'), last = document.createElement('p')
  for (const [field, text] of [[first, 'Alpha'], [last, 'Bravo']]) {
    field.contentEditable = 'true'
    field.textContent = text
    root.append(field)
  }
  const button = document.createElement('button')
  button.type = 'button'
  button.textContent = 'Toolbar'
  root.append(button)
  document.body.append(root)
  const native = document.getSelection()
  const label = node => {
    if (!node) return null
    if (node === first) return 'first'
    if (node === last) return 'last'
    if (node === button) return 'button'
    if (node === root) return 'root'
    if (node === document.body) return 'body'
    if (first.contains(node)) return 'first/' + node.nodeName
    if (last.contains(node)) return 'last/' + node.nodeName
    return node.nodeName
  }
  const snapshot = () => ({
    active: label(document.activeElement),
    anchor: label(native.anchorNode), anchorOffset: native.anchorOffset,
    focus: label(native.focusNode), focusOffset: native.focusOffset,
    rangeCount: native.rangeCount, collapsed: native.isCollapsed,
    selectionText: native.toString(),
    rangeText: native.rangeCount ? native.getRangeAt(0).toString() : '',
  })
  const settle = () => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))
  try {
    const report = { capabilities: {
      baseAndExtent: typeof native.setBaseAndExtent,
      collapse: typeof native.collapse, extend: typeof native.extend,
      modify: typeof native.modify,
      caretPositionFromPoint: typeof document.caretPositionFromPoint,
      caretRangeFromPoint: typeof document.caretRangeFromPoint,
      moveBefore: typeof root.moveBefore,
      highlight: typeof globalThis.Highlight,
      highlightRegistry: Boolean(globalThis.CSS?.highlights),
    }, crossHost: [], toolbarHandoff: null }
    for (const method of ['setBaseAndExtent', 'collapseExtend', 'addRange']) {
      for (const backward of method === 'addRange' ? [false] : [false, true]) {
        for (const focusHost of ['anchor', 'root']) {
          const anchor = backward ? last : first, focus = backward ? first : last
          const anchorOffset = backward ? 4 : 1, focusOffset = backward ? 1 : 4
          const range = document.createRange()
          range.setStart(first.firstChild, 1)
          range.setEnd(last.firstChild, 4)
          const entry = { method, backward, focusHost,
            requested: { anchor: label(anchor.firstChild), anchorOffset, focus: label(focus.firstChild), focusOffset },
            independentRange: range.toString(), immediate: null, settled: null, error: null }
          try {
            native.removeAllRanges()
            ;(focusHost === 'anchor' ? anchor : root).focus()
            if (method === 'setBaseAndExtent') native.setBaseAndExtent(anchor.firstChild, anchorOffset, focus.firstChild, focusOffset)
            else if (method === 'collapseExtend') {
              native.collapse(anchor.firstChild, anchorOffset)
              native.extend(focus.firstChild, focusOffset)
            } else native.addRange(range)
            entry.immediate = snapshot()
            await settle()
            entry.settled = snapshot()
          } catch (error) { entry.error = String(error) }
          report.crossHost.push(entry)
        }
      }
    }
    native.removeAllRanges()
    first.focus()
    native.setBaseAndExtent(first.firstChild, 1, first.firstChild, 4)
    await settle()
    const handoff = { before: snapshot(), events: [], immediate: null, settled: null }
    first.addEventListener('focusout', event => handoff.events.push({
      type: event.type, relatedTarget: label(event.relatedTarget), selection: snapshot(),
    }), { once: true })
    button.addEventListener('focusin', event => handoff.events.push({
      type: event.type, relatedTarget: label(event.relatedTarget), selection: snapshot(),
    }), { once: true })
    button.focus()
    handoff.immediate = snapshot()
    await settle()
    handoff.settled = snapshot()
    report.toolbarHandoff = handoff
    return report
  } finally {
    native.removeAllRanges()
    root.remove()
  }
}
