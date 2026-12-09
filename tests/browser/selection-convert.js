import { describeBrowserError } from './describe-error.mjs'
import { createEditor } from '../../core/index.js'
import {
  createCodePlugin,
  createHeadingPlugin,
  createListPlugin,
  createParagraphPlugin,
} from '../../plugins/index.js'
import { createColorSwatchPlugin, createColorSwatchRenderer } from '../../inline-plugins/color.js'
import { EditorRenderer } from '../../renderer/index.js'
import { waitForStyles } from './native-input-helpers.js'

const sandbox = document.querySelector('#sandbox')
const delay = (ms = 0) => new Promise(resolve => setTimeout(resolve, ms))
const assert = (condition, message) => { if (!condition) throw new Error(message) }

function mount(blocks) {
  const holder = document.createElement('section')
  sandbox.appendChild(holder)
  const editor = createEditor({
    holder,
    plugins: [
      createParagraphPlugin({ injectStyles: false }),
      createHeadingPlugin(),
      createListPlugin(),
      createCodePlugin(),
    ],
    inlinePlugins: [createColorSwatchPlugin()],
    defaultBlock: 'paragraph',
    injectStyles: true,
    changeDebounceMs: 0,
    data: { version: '2.0.0', blocks },
  })
  return { holder, editor }
}

function editable(entry, id, selector = '[contenteditable="true"]') {
  const element = entry.holder.querySelector(`.oe-block[data-block-id="${id}"] ${selector}`)
  assert(element instanceof HTMLElement, `missing editable ${id} ${selector}`)
  return element
}

function firstText(element) {
  const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT)
  const node = walker.nextNode()
  assert(node instanceof Text, 'selection fixture needs text node')
  return node
}

function selectRange(startElement, startOffset, endElement = startElement, endOffset = startOffset) {
  const start = firstText(startElement)
  const end = firstText(endElement)
  const range = document.createRange()
  range.setStart(start, Math.min(startOffset, start.data.length))
  range.setEnd(end, Math.min(endOffset, end.data.length))
  const selection = window.getSelection()
  startElement.focus()
  selection.removeAllRanges()
  selection.addRange(range)
  document.dispatchEvent(new Event('selectionchange'))
  return range
}

function selectBackward(anchorElement, anchorOffset, focusElement, focusOffset) {
  const anchor = firstText(anchorElement)
  const focus = firstText(focusElement)
  const selection = window.getSelection()
  assert(typeof selection.setBaseAndExtent === 'function', 'directional Selection API is unavailable')
  anchorElement.focus()
  selection.removeAllRanges()
  selection.setBaseAndExtent(
    anchor,
    Math.min(anchorOffset, anchor.data.length),
    focus,
    Math.min(focusOffset, focus.data.length),
  )
  document.dispatchEvent(new Event('selectionchange'))
}

function assertCollapsedFocus(entry, blockId, message) {
  const block = entry.holder.querySelector(`.oe-block[data-block-id="${blockId}"]`)
  assert(block instanceof HTMLElement, `${message}: target block is missing`)
  assert(block.contains(document.activeElement), `${message}: focus escaped target block`)
  assert(window.getSelection()?.isCollapsed === true, `${message}: caret is not collapsed`)
}

// These fixtures contain plain authored text. Use native caret geometry
// instead of the editor's offset mapper, and independently check the full
// visible range before invoking a conversion action.
function textOffset(field, node, offset) {
  assert(field.contains(node), 'selection endpoint is outside its expected field')
  const prefix = field.ownerDocument.createRange()
  prefix.selectNodeContents(field)
  prefix.setEnd(node, offset)
  return prefix.toString().length
}

function assertCrossHighlight(start, startOffset, end, endOffset, expectedText) {
  const highlight = start.ownerDocument.defaultView.CSS?.highlights?.get('oe-cross-select-v2')
  assert(highlight?.size === 1, 'complete cross-field selection is not highlighted')
  const [range] = highlight
  assert(textOffset(start, range.startContainer, range.startOffset) === startOffset, 'logical selection start changed')
  assert(textOffset(end, range.endContainer, range.endOffset) === endOffset, 'logical selection end changed')
  assert(range.toString().replace(/\r?\n/g, '') === expectedText, 'logical selection content changed')
}

async function selectCrossFields(entry, start, startOffset, end, endOffset, backward = false) {
  const doc = start.ownerDocument, view = doc.defaultView
  assert(doc === end.ownerDocument && entry.holder.contains(start) && entry.holder.contains(end) && start !== end,
    'cross-field fixture requires two mounted fields in one editor')
  const before = JSON.stringify(entry.editor.save().blocks)
  const anchor = backward ? end : start, focus = backward ? start : end
  const anchorOffset = backward ? endOffset : startOffset, focusOffset = backward ? startOffset : endOffset
  await waitForStyles(doc)
  anchor.focus()
  await new Promise(resolve => view.requestAnimationFrame(() => view.requestAnimationFrame(resolve)))
  const point = (field, offset) => {
    const node = firstText(field)
    assert(node.data === field.textContent && offset >= 0 && offset <= node.length, 'fixture requires an exact plain-text offset')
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
  assert(startIndex >= 0 && endIndex === startIndex + 1, 'selection fixture requires adjacent blocks in document order')
  assert(JSON.stringify(entry.editor.blocks.selectedIds()) === JSON.stringify(ids.slice(startIndex, endIndex + 1)),
    'cross-field gesture did not select the intended owners')
  assertCrossHighlight(start, startOffset, end, endOffset, start.textContent.slice(startOffset) + end.textContent.slice(0, endOffset))
  const native = doc.getSelection()
  assert(native.rangeCount === 1 && !native.isCollapsed, 'cross-field gesture did not retain a native selection')
  assert(textOffset(anchor, native.anchorNode, native.anchorOffset) === anchorOffset, 'native anchor or direction changed')
  if (focus.contains(native.focusNode)) {
    assert(textOffset(focus, native.focusNode, native.focusOffset) === focusOffset, 'native focus changed')
  } else {
    assert(doc.activeElement === anchor && textOffset(anchor, native.focusNode, native.focusOffset) === (backward ? 0 : anchor.textContent.length),
      'browser did not retain the exact directed single-host presentation')
  }
  assert(JSON.stringify(entry.editor.save().blocks) === before && !entry.editor.canUndo && !entry.editor.canRedo,
    'selection alone changed document or history')
}

function assertConvertedRange(entry, blocks) {
  const first = editable(entry, blocks[1].id), last = editable(entry, blocks[2].id)
  const native = first.ownerDocument.getSelection()
  assertCollapsedFocus(entry, blocks[2].id, 'cross-block conversion')
  assert(entry.editor.blocks.currentId === blocks[2].id, 'conversion did not retain the final current block')
  assert(textOffset(last, native.anchorNode, native.anchorOffset) === 3
    && textOffset(last, native.focusNode, native.focusOffset) === 3, 'conversion did not leave its caret at the end of the last converted fragment')
  assert(JSON.stringify(entry.editor.blocks.selectedIds()) === JSON.stringify([blocks[1].id, blocks[2].id]),
    'converted range lost its logical owners')
  assertCrossHighlight(first, 0, last, 3, 'RSTSEC')
}

async function openType(entry) {
  await delay()
  const button = entry.holder.querySelector('.oe-inline-toolbar__type-select')
  assert(button instanceof HTMLButtonElement && !button.hidden, 'v2 type selector is missing')
  button.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true }))
  button.click()
  await delay()
  const dropdown = entry.holder.querySelector('.oe-inline-toolbar__type-dropdown')
  assert(dropdown instanceof HTMLElement && dropdown.style.display !== 'none', 'v2 type dropdown did not open')
  return dropdown
}

function chooseType(dropdown, type) {
  const item = dropdown.querySelector(`.oe-inline-toolbar__type-item[data-plugin-type="${type}"]`)
  assert(item instanceof HTMLElement, `type selector lost ${type}`)
  item.click()
  return item
}

async function run() {
  const wholeInline = mount([
    {
      id: 'whole-inline',
      type: 'paragraph',
      dataVersion: 2,
      data: { text: 'Before {{color-1}} literal {{literal-token}} after' },
      inline: {
        'color-1': {
          type: 'color',
          dataVersion: 1,
          data: { value: '#123456' },
        },
      },
    },
  ])
  const wholeBefore = JSON.stringify(wholeInline.editor.save().blocks)
  const convertedWhole = wholeInline.editor.blocks.convert('whole-inline', { type: 'heading' })
  assert(convertedWhole?.type === 'heading', 'whole conversion did not produce Heading')
  let wholeSaved = wholeInline.editor.save()
  assert(wholeSaved.blocks[0].data.text === 'Before {{color-1}} literal {{literal-token}} after', 'whole conversion changed inline/literal token text')
  assert(wholeSaved.blocks[0].inline?.['color-1']?.type === 'color', 'whole conversion lost inline sidecar')
  assert(wholeSaved.blocks[0].inline?.['color-1']?.data.value === '#123456', 'whole conversion changed inline payload')
  wholeInline.editor.undo()
  await delay()
  assert(JSON.stringify(wholeInline.editor.save().blocks) === wholeBefore, 'whole inline conversion undo did not restore graph')
  wholeInline.editor.redo()
  await delay()
  wholeSaved = wholeInline.editor.save()
  assert(wholeSaved.blocks[0].inline?.['color-1']?.data.value === '#123456', 'whole inline conversion redo lost payload')
  assert(wholeSaved.blocks[0].data.text.includes('{{literal-token}}'), 'whole inline conversion rewrote literal token')

  const reloadedWhole = mount(wholeSaved.blocks)
  const reloadedWholeSaved = reloadedWhole.editor.save().blocks[0]
  assert(reloadedWholeSaved.type === 'heading', 'converted document reload changed block type')
  assert(reloadedWholeSaved.inline?.['color-1']?.data.value === '#123456', 'converted document reload lost inline payload')
  assert(reloadedWholeSaved.data.text.includes('{{literal-token}}'), 'converted document reload changed literal token')
  reloadedWhole.editor.destroy()
  reloadedWhole.holder.remove()

  const renderer = new EditorRenderer({
    blockTypes: ['heading'],
    inlineRenderers: [createColorSwatchRenderer()],
    injectStyles: false,
  })
  const renderedWhole = renderer.render(wholeSaved)
  const renderedColor = renderedWhole.querySelector('.oe-ip--color')
  assert(renderedColor instanceof HTMLElement, 'renderer did not hydrate converted inline widget')
  assert(renderedColor.dataset.value === '#123456', 'renderer changed converted inline widget payload')
  assert(renderedColor.contentEditable === 'false', 'renderer did not retain atomic widget semantics')
  assert(renderedColor.textContent.includes('#123456'), 'renderer changed converted inline widget color label')
  assert(renderedColor.querySelector('.oe-ip__dot')?.style.backgroundColor === 'rgb(18, 52, 86)', 'renderer changed converted inline widget swatch')
  assert(renderedWhole.textContent.includes('{{literal-token}}'), 'renderer consumed literal placeholder-shaped text')
  renderer.destroy(renderedWhole)
  renderer.destroy()

  wholeInline.editor.destroy()
  wholeInline.holder.remove()

  const opaqueInline = mount([
    {
      id: 'whole-opaque-inline',
      type: 'paragraph',
      dataVersion: 2,
      data: { text: 'Opaque {{future-1}} payload' },
      inline: {
        'future-1': {
          type: 'future-inline',
          dataVersion: 7,
          data: { nested: { value: 42 }, label: 'opaque' },
        },
      },
    },
  ])
  const opaqueBefore = structuredClone(opaqueInline.editor.save().blocks[0].inline['future-1'])
  const opaqueConverted = opaqueInline.editor.blocks.convert('whole-opaque-inline', { type: 'heading' })
  assert(opaqueConverted?.type === 'heading', 'opaque inline whole conversion did not produce Heading')
  const opaqueSaved = opaqueInline.editor.save().blocks[0]
  assert(opaqueSaved.data.text === 'Opaque {{future-1}} payload', 'opaque inline conversion changed token text')
  assert(JSON.stringify(opaqueSaved.inline?.['future-1']) === JSON.stringify(opaqueBefore), 'opaque inline payload was not preserved')
  opaqueInline.editor.undo()
  await delay()
  assert(JSON.stringify(opaqueInline.editor.save().blocks[0].inline?.['future-1']) === JSON.stringify(opaqueBefore), 'opaque inline undo lost payload')
  opaqueInline.editor.redo()
  await delay()
  assert(JSON.stringify(opaqueInline.editor.save().blocks[0].inline?.['future-1']) === JSON.stringify(opaqueBefore), 'opaque inline redo lost payload')
  const opaqueRoundTrip = opaqueInline.editor.save()
  const opaqueReload = mount(opaqueRoundTrip.blocks)
  assert(
    JSON.stringify(opaqueReload.editor.save().blocks[0].inline?.['future-1']) === JSON.stringify(opaqueBefore),
    'opaque inline reload lost payload',
  )
  opaqueReload.editor.destroy()
  opaqueReload.holder.remove()
  opaqueInline.editor.destroy()
  opaqueInline.holder.remove()

  const lossyInline = mount([
    {
      id: 'lossy-inline',
      type: 'paragraph',
      dataVersion: 2,
      data: { text: 'Keep {{color-lossy}} intact' },
      inline: {
        'color-lossy': {
          type: 'color',
          dataVersion: 1,
          data: { value: '#654321' },
        },
      },
    },
  ])
  const lossyBefore = JSON.stringify(lossyInline.editor.save().blocks)
  let lossyRejected = false
  try {
    lossyInline.editor.blocks.convert('lossy-inline', { type: 'code' })
  } catch (error) {
    lossyRejected = /cannot preserve inline reference/.test(String(error))
  }
  assert(lossyRejected, 'conversion to a non-rich target accepted lossy inline data')
  assert(JSON.stringify(lossyInline.editor.save().blocks) === lossyBefore, 'lossy conversion changed the document')
  assert(lossyInline.editor.canUndo === false, 'rejected lossy conversion created history')
  lossyInline.editor.destroy()
  lossyInline.holder.remove()

  const richCode = mount([
    { id: 'rich-code', type: 'paragraph', dataVersion: 2, data: { text: 'First <b>bold</b><br>last' } },
  ])
  const richCodeBefore = JSON.stringify(richCode.editor.save().blocks)
  const richConverted = richCode.editor.blocks.convert('rich-code', { type: 'code' })
  assert(richConverted?.type === 'code', 'whole rich-text conversion to Code failed')
  const richCodeAfter = richCode.editor.save().blocks
  assert(richCodeAfter[0]?.data.code === 'First bold\nlast',
    'whole conversion persisted raw HTML tags or lost text line breaks')
  richCode.editor.undo()
  await delay()
  assert(JSON.stringify(richCode.editor.save().blocks) === richCodeBefore,
    'rich-text Code conversion undo did not restore the original author HTML')
  richCode.editor.redo()
  await delay()
  assert(JSON.stringify(richCode.editor.save().blocks) === JSON.stringify(richCodeAfter),
    'rich-text Code conversion redo did not preserve literal converted text')
  richCode.editor.destroy()
  richCode.holder.remove()

  const paragraph = mount([
    { id: 'p', type: 'paragraph', dataVersion: 2, data: { text: 'Alpha Beta Gamma' } },
  ])
  const p = editable(paragraph, 'p')
  selectRange(p, 6, p, 10)
  let dropdown = await openType(paragraph)
  chooseType(dropdown, 'heading')
  await delay()
  let saved = paragraph.editor.save()
  assert(saved.blocks.length === 3, 'partial paragraph conversion did not split into three blocks')
  assert(saved.blocks[0].type === 'paragraph' && saved.blocks[0].data.text === 'Alpha ', 'paragraph prefix was not preserved')
  assert(saved.blocks[1].type === 'heading' && saved.blocks[1].data.text === 'Beta', 'selected paragraph fragment was not converted')
  assert(saved.blocks[2].type === 'paragraph' && saved.blocks[2].data.text === ' Gamma', 'paragraph suffix was not preserved')
  paragraph.editor.undo()
  await delay()
  saved = paragraph.editor.save()
  assert(saved.blocks.length === 1 && saved.blocks[0].data.text === 'Alpha Beta Gamma', 'partial paragraph undo was not atomic')
  paragraph.editor.redo()
  await delay()
  assert(paragraph.editor.save().blocks[1].data.text === 'Beta', 'partial paragraph redo failed')
  paragraph.editor.destroy()
  paragraph.holder.remove()

  const paragraphBackward = mount([
    { id: 'pb', type: 'paragraph', dataVersion: 2, data: { text: 'Alpha Beta Gamma' } },
  ])
  const pb = editable(paragraphBackward, 'pb')
  selectBackward(pb, 10, pb, 6)
  dropdown = await openType(paragraphBackward)
  chooseType(dropdown, 'heading')
  await delay()
  saved = paragraphBackward.editor.save()
  assert(saved.blocks.length === 3, 'backward partial paragraph conversion did not split into three blocks')
  assert(saved.blocks[0].data.text === 'Alpha ', 'backward paragraph conversion lost prefix')
  assert(saved.blocks[1].type === 'heading' && saved.blocks[1].data.text === 'Beta', 'backward paragraph selection converted wrong text')
  assert(saved.blocks[2].data.text === ' Gamma', 'backward paragraph conversion lost suffix')
  assertCollapsedFocus(paragraphBackward, saved.blocks[1].id, 'backward partial conversion')
  paragraphBackward.editor.undo()
  await delay()
  saved = paragraphBackward.editor.save()
  assert(saved.blocks.length === 1 && saved.blocks[0].data.text === 'Alpha Beta Gamma', 'backward partial conversion undo was not atomic')
  paragraphBackward.editor.destroy()
  paragraphBackward.holder.remove()

  const list = mount([
    {
      id: 'list',
      type: 'list',
      dataVersion: 2,
      data: {
        style: 'ordered',
        items: [
          { id: 'one', text: 'One' },
          { id: 'two', text: 'Two' },
        ],
      },
    },
  ])
  const firstItem = editable(list, 'list', '[data-item-id="one"]')
  selectRange(firstItem, 0, firstItem, 3)
  dropdown = await openType(list)
  chooseType(dropdown, 'paragraph')
  await delay()
  saved = list.editor.save()
  assert(saved.blocks.length === 2, 'List partial conversion did not preserve remainder')
  // v1 splitConvert keeps the remaining owner and inserts selected text after it.
  assert(saved.blocks[0].id === 'list' && saved.blocks[0].type === 'list', 'List remainder lost its source identity or type')
  assert(saved.blocks[0].data.style === 'ordered', 'List remainder lost ordered style')
  assert(saved.blocks[0].data.items.length === 1 && saved.blocks[0].data.items[0].id === 'two' && saved.blocks[0].data.items[0].text === 'Two', 'List remainder lost unselected item or identity')
  assert(saved.blocks[1].type === 'paragraph' && saved.blocks[1].data.text === 'One', 'List selected item did not convert to a following paragraph')
  list.editor.undo()
  await delay()
  saved = list.editor.save()
  assert(saved.blocks.length === 1 && saved.blocks[0].type === 'list' && saved.blocks[0].data.items.length === 2, 'List partial conversion undo was not atomic')
  list.editor.destroy()
  list.holder.remove()

  const cross = mount([
    { id: 'a', type: 'paragraph', dataVersion: 2, data: { text: 'FIRST' } },
    { id: 'b', type: 'paragraph', dataVersion: 2, data: { text: 'SECOND' } },
  ])
  const a = editable(cross, 'a')
  const b = editable(cross, 'b')
  const crossBefore = JSON.stringify(cross.editor.save().blocks)
  await selectCrossFields(cross, a, 2, b, 3)
  dropdown = await openType(cross)
  chooseType(dropdown, 'heading')
  await delay()
  saved = cross.editor.save()
  assert(saved.blocks.map(block => block.type).join(',') === 'paragraph,heading,heading,paragraph', 'cross-block text conversion shape is wrong')
  assert(saved.blocks[0].data.text === 'FI', 'cross-block conversion lost first prefix')
  assert(saved.blocks[1].data.text === 'RST', 'cross-block conversion lost first selected tail')
  assert(saved.blocks[2].data.text === 'SEC', 'cross-block conversion lost last selected head')
  assert(saved.blocks[3].data.text === 'OND', 'cross-block conversion lost last suffix')
  assertConvertedRange(cross, saved.blocks)
  const crossAfter = JSON.stringify(saved.blocks)
  assert(cross.editor.canUndo && !cross.editor.canRedo, 'conversion must create one history entry')
  assert(cross.editor.undo() === true, 'cross-block conversion undo was rejected')
  await delay()
  saved = cross.editor.save()
  assert(JSON.stringify(saved.blocks) === crossBefore && !cross.editor.canUndo && cross.editor.canRedo, 'cross-block conversion undo was not atomic')
  assert(cross.editor.redo() === true, 'cross-block conversion redo was rejected')
  await delay()
  assert(JSON.stringify(cross.editor.save().blocks) === crossAfter && cross.editor.canUndo && !cross.editor.canRedo, 'cross-block conversion redo did not restore the accepted document')
  assertConvertedRange(cross, cross.editor.save().blocks)
  cross.editor.destroy()
  cross.holder.remove()

  const crossBackward = mount([
    { id: 'ba', type: 'paragraph', dataVersion: 2, data: { text: 'FIRST' } },
    { id: 'bb', type: 'paragraph', dataVersion: 2, data: { text: 'SECOND' } },
  ])
  const ba = editable(crossBackward, 'ba')
  const bb = editable(crossBackward, 'bb')
  const backwardBefore = JSON.stringify(crossBackward.editor.save().blocks)
  await selectCrossFields(crossBackward, ba, 2, bb, 3, true)
  dropdown = await openType(crossBackward)
  chooseType(dropdown, 'heading')
  await delay()
  saved = crossBackward.editor.save()
  assert(saved.blocks.map(block => block.type).join(',') === 'paragraph,heading,heading,paragraph', 'backward cross-block conversion shape is wrong')
  assert(saved.blocks[0].data.text === 'FI', 'backward cross-block conversion lost first prefix')
  assert(saved.blocks[1].data.text === 'RST', 'backward cross-block conversion lost first selected tail')
  assert(saved.blocks[2].data.text === 'SEC', 'backward cross-block conversion lost last selected head')
  assert(saved.blocks[3].data.text === 'OND', 'backward cross-block conversion lost last suffix')
  assertConvertedRange(crossBackward, saved.blocks)
  const backwardAfter = JSON.stringify(saved.blocks)
  assert(crossBackward.editor.canUndo && !crossBackward.editor.canRedo, 'backward conversion must create one history entry')
  assert(crossBackward.editor.undo() === true, 'backward cross-block conversion undo was rejected')
  await delay()
  saved = crossBackward.editor.save()
  assert(JSON.stringify(saved.blocks) === backwardBefore && !crossBackward.editor.canUndo && crossBackward.editor.canRedo, 'backward cross-block conversion undo was not atomic')
  assert(crossBackward.editor.redo() === true, 'backward cross-block conversion redo was rejected')
  await delay()
  assert(JSON.stringify(crossBackward.editor.save().blocks) === backwardAfter && crossBackward.editor.canUndo && !crossBackward.editor.canRedo, 'backward cross-block conversion redo did not restore the accepted document')
  assertConvertedRange(crossBackward, crossBackward.editor.save().blocks)
  crossBackward.editor.destroy()
  crossBackward.holder.remove()

  const stale = mount([
    { id: 's', type: 'paragraph', dataVersion: 2, data: { text: 'KEEP' } },
  ])
  const s = editable(stale, 's')
  selectRange(s, 0, s, 4)
  dropdown = await openType(stale)
  const oldHeading = dropdown.querySelector('[data-plugin-type="heading"]')
  assert(oldHeading instanceof HTMLElement, 'stale type item fixture missing')
  const typeButton = stale.holder.querySelector('.oe-inline-toolbar__type-select')
  typeButton.click()
  typeButton.click()
  await delay()
  const beforeStale = JSON.stringify(stale.editor.save().blocks)
  oldHeading.click()
  assert(JSON.stringify(stale.editor.save().blocks) === beforeStale, 'retired type selector item changed document')
  const currentHeading = stale.holder.querySelector('.oe-inline-toolbar__type-dropdown [data-plugin-type="heading"]')
  assert(currentHeading instanceof HTMLElement && currentHeading !== oldHeading, 'type selector did not replace item session')
  currentHeading.click()
  await delay()
  assert(stale.editor.save().blocks.some(block => block.type === 'heading'), 'current type selector item did not convert')
  stale.editor.undo()
  stale.editor.setReadOnly(true)
  const readonlyBefore = JSON.stringify(stale.editor.save().blocks)
  currentHeading.click()
  assert(JSON.stringify(stale.editor.save().blocks) === readonlyBefore, 'retired type selector item acted in read-only mode')
  stale.editor.destroy()
  stale.holder.remove()

  const heading = mount([
    { id: 'h1', type: 'heading', dataVersion: 2, data: { text: 'FIRST', level: 2 } },
    { id: 'h2', type: 'heading', dataVersion: 2, data: { text: 'SECOND', level: 2 } },
  ])
  const h1 = editable(heading, 'h1')
  selectRange(h1, 0, h1, 5)
  await delay()
  const levelButton = heading.holder.querySelector('.oe-inline-toolbar__level-select')
  assert(levelButton instanceof HTMLButtonElement && !levelButton.hidden, 'Heading inline level control is missing')
  levelButton.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true }))
  levelButton.click()
  await delay()
  const level3 = heading.holder.querySelector('.oe-inline-toolbar__level-dropdown [data-action-id="h3"]')
  assert(level3 instanceof HTMLButtonElement, 'Heading level 3 action is missing')
  level3.click()
  await delay()
  assert(heading.editor.blocks.get('h1').data.level === 3, 'Heading inline level control did not update canonical data')
  heading.editor.undo()
  await delay()
  assert(heading.editor.blocks.get('h1').data.level === 2, 'Heading level control undo failed')
  heading.editor.redo()
  await delay()
  assert(heading.editor.blocks.get('h1').data.level === 3, 'Heading level control redo failed')

  const retiredLevel = level3
  const h2 = editable(heading, 'h2')
  selectRange(h2, 0, h2, 6)
  await delay()
  const beforeRetired = JSON.stringify(heading.editor.save().blocks)
  retiredLevel.click()
  assert(JSON.stringify(heading.editor.save().blocks) === beforeRetired, 'retired Heading level control edited a different block')
  heading.editor.setReadOnly(true)
  retiredLevel.click()
  assert(JSON.stringify(heading.editor.save().blocks) === beforeRetired, 'retired Heading control acted after read-only transition')
  heading.editor.destroy()
  heading.holder.remove()

  sandbox.replaceChildren()
  return {
    conversions: ['whole inline roundtrip/renderer', 'lossy inline rejection', 'paragraph partial forward/backward', 'List data-aware', 'cross-block forward/backward'],
    controls: ['type selector', 'Heading level'],
    history: 'atomic undo/redo',
    staleCallbacks: 'inert',
  }
}

try {
  document.querySelector('#result').textContent = JSON.stringify(await run())
  document.body.dataset.status = 'pass'
} catch (error) {
  document.querySelector('#result').textContent = describeBrowserError(error)
  document.body.dataset.status = 'fail'
}
