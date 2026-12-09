import { createScriptTool } from '../../inline-tools/scriptTool.js'
import { test, assert, equal, run, make, para, editorHolder } from './regressions/harness.js'
import { selectAcross } from './native-input-helpers.js'

const labels = { sup: 'Superscript', sub: 'Subscript', none: 'Normal' }
const modeButton = (panel, mode) => panel.querySelector(`button[aria-label="${labels[mode]}"]`)
const selectionPorts = new WeakMap()
function makeScriptEditor(blocks) {
  const tool = createScriptTool(labels)
  let selectionPort = null
  const editor = make(blocks, { inlineTools: [{
    ...tool,
    bindSelectionPort(port) {
      selectionPort = port
      tool.bindSelectionPort(port)
    },
  }] })
  selectionPorts.set(editor, () => selectionPort?.range)
  return editor
}
const fields = editor => [...editorHolder(editor).querySelectorAll('.oe-paragraph')]
const textLeaf = element => document.createTreeWalker(element, NodeFilter.SHOW_TEXT).nextNode()

async function open(editor, backward = false) {
  const hosts = fields(editor)
  const first = textLeaf(hosts[0]), last = textLeaf(hosts.at(-1))
  if (hosts.length > 1) {
    // Separate editing hosts need the editor's cross-field gesture. A native
    // Selection setter alone may be clipped before the editor sees the range.
    // The portable native suite independently exercises trusted pointer input.
    await selectAcross(editor, hosts[0], 0, hosts.at(-1), last.length, backward)
  } else {
    hosts[0].focus()
    const native = window.getSelection()
    if (backward) native.setBaseAndExtent(last, last.length, first, 0)
    else native.setBaseAndExtent(first, 0, last, last.length)
    document.dispatchEvent(new Event('selectionchange'))
    document.dispatchEvent(new MouseEvent('mouseup', { bubbles: true }))
  }
  await new Promise(requestAnimationFrame)
  await new Promise(requestAnimationFrame)
  checkDirection(editor, backward)
  editorHolder(editor).querySelector('[data-tool="script"]').click()
  const panel = editorHolder(editor).querySelector('.oe-inline-toolbar__script-panel')
  assert(panel, 'Script action panel did not open')
  return panel
}

// Read authored text offsets independently of Rector's offset mapper.
function offsetIn(host, node, offset) {
  assert(host.contains(node), 'selection endpoint changed owner')
  const prefix = document.createRange()
  prefix.selectNodeContents(host)
  prefix.setEnd(node, offset)
  return prefix.toString().length
}

function checkDirection(editor, backward) {
  const hosts = fields(editor), native = window.getSelection()
  const first = hosts[0], last = hosts.at(-1)
  const expectedText = hosts.map(host => host.textContent).join('')
  const range = selectionPorts.get(editor)()
  assert(range && !range.collapsed, 'formatting range was lost')
  equal(range.toString().replace(/\r?\n/g, ''), expectedText, 'selected text changed')
  equal(offsetIn(first, range.startContainer, range.startOffset), 0, 'logical start changed')
  equal(offsetIn(last, range.endContainer, range.endOffset), last.textContent.length, 'logical end changed')

  const anchorHost = backward ? last : first
  const focusHost = backward ? first : last
  equal(offsetIn(anchorHost, native.anchorNode, native.anchorOffset),
    backward ? anchorHost.textContent.length : 0, 'selection anchor or direction changed')
  if (focusHost.contains(native.focusNode)) {
    equal(offsetIn(focusHost, native.focusNode, native.focusOffset),
      backward ? 0 : focusHost.textContent.length, 'native focus changed')
  } else {
    // A clipped native presentation is valid only when the complete logical
    // range is visibly highlighted and the anchor host owns the exact clip.
    assert(hosts.length > 1 && !native.isCollapsed && native.rangeCount === 1,
      'native selection disappeared instead of retaining a directed clip')
    assert(document.activeElement === anchorHost, 'clipped selection changed focus owner')
    equal(offsetIn(anchorHost, native.focusNode, native.focusOffset),
      backward ? 0 : anchorHost.textContent.length, 'native clip changed its boundary')
    const highlight = globalThis.CSS?.highlights?.get('oe-cross-select-v2')
    assert(highlight && highlight.size === 1, 'complete logical range is not highlighted')
    const [visible] = highlight
    equal(offsetIn(first, visible.startContainer, visible.startOffset), 0, 'highlight start changed')
    equal(offsetIn(last, visible.endContainer, visible.endOffset), last.textContent.length, 'highlight end changed')
    equal(visible.toString().replace(/\r?\n/g, ''), expectedText, 'highlight lost authored text')
  }
}

for (const backward of [false, true]) {
  for (const [initial, mode, expected] of [
    ['Alpha', 'sup', '<sup>Alpha</sup>'],
    ['Alpha', 'sub', '<sub>Alpha</sub>'],
    ['<sub>Alpha</sub>', 'sup', '<sup>Alpha</sup>'],
    ['<sup>Alpha</sup>', 'sub', '<sub>Alpha</sub>'],
    ['<sup>Alpha</sup>', 'sup', 'Alpha'],
    ['<sub>Alpha</sub>', 'none', 'Alpha'],
  ]) {
    test(`Script ${backward ? 'backward' : 'forward'} ${initial} -> ${mode} is one reversible action`, async () => {
      const editor = makeScriptEditor([para('a', initial)])
      const before = editor.save().blocks, events = []
      editor.on('transaction:committed', event => events.push(event))
      const panel = await open(editor, backward)
      modeButton(panel, mode).click()
      equal(editor.save().blocks[0].data.text, expected)
      equal(events.length, 1)
      assert(!panel.isConnected, 'accepted mode action left its old panel active')
      checkDirection(editor, backward)
      equal(editor.undo(), true)
      equal(editor.save().blocks, before)
      equal(editor.canUndo, false)
      checkDirection(editor, backward)
      equal(editor.redo(), true)
      equal(editor.save().blocks[0].data.text, expected)
      checkDirection(editor, backward)
    })
  }
}

for (const backward of [false, true]) {
  test(`cross-block Script ${backward ? 'backward' : 'forward'} preserves both blocks and one history step`, async () => {
    const editor = makeScriptEditor([para('a', 'Alpha'), para('b', 'Bravo')])
    const before = editor.save().blocks
    const panel = await open(editor, backward)
    modeButton(panel, 'sup').click()
    equal(editor.save().blocks.map(block => block.data.text), ['<sup>Alpha</sup>', '<sup>Bravo</sup>'])
    checkDirection(editor, backward)
    equal(editor.undo(), true)
    equal(editor.save().blocks, before)
    equal(editor.canUndo, false)
    checkDirection(editor, backward)
    equal(editor.redo(), true)
    equal(editor.save().blocks.map(block => block.data.text), ['<sup>Alpha</sup>', '<sup>Bravo</sup>'])
    equal(editor.canRedo, false)
    checkDirection(editor, backward)
  })
}

test('a retired Script panel cannot change data or close its replacement panel', async () => {
  const editor = makeScriptEditor([para('a', 'Alpha')])
  const previous = await open(editor)
  const stale = modeButton(previous, 'sup')
  editor.blocks.update('a', () => ({ data: { text: 'Changed' } }))
  const current = await open(editor)
  const before = editor.save().blocks
  assert(current !== previous)
  stale.click()
  equal(editor.save().blocks, before)
  assert(current.isConnected, 'retired panel closed its successor')
  modeButton(current, 'sub').click()
  equal(editor.save().blocks[0].data.text, '<sub>Changed</sub>')
})

test('a read-only round trip cannot revive retained Script panel buttons', async () => {
  const editor = makeScriptEditor([para('a', 'Alpha')])
  const panel = await open(editor)
  const before = editor.save().blocks
  editor.setReadOnly(true)
  editor.setReadOnly(false)
  modeButton(panel, 'sup').click()
  equal(editor.save().blocks, before)
  equal(editor.canUndo, false)
  const fresh = await open(editor)
  modeButton(fresh, 'sup').click()
  equal(editor.save().blocks[0].data.text, '<sup>Alpha</sup>')
})

test('Normal on unformatted text closes its accepted panel without manufacturing history', async () => {
  const editor = makeScriptEditor([para('a', 'Alpha')])
  const before = editor.save().blocks
  const panel = await open(editor)
  modeButton(panel, 'none').click()
  equal(editor.save().blocks, before)
  equal(editor.canUndo, false)
  assert(!panel.isConnected)
})

for (const mode of ['sup', 'sub']) for (const boundary of ['Text', 'Element']) {
  test(`Script ${mode} removes the same Alpha selection through ${boundary} boundaries`, async () => {
    const initial = `<i><${mode}>Alpha</${mode}></i> rest`
    const editor = makeScriptEditor([para('a', initial)])
    const before = editor.save().blocks, events = []
    editor.on('transaction:committed', event => events.push(event))
    const field = fields(editor)[0], wrapper = field.querySelector('i'), text = textLeaf(wrapper)
    const node = boundary === 'Element' ? wrapper : text
    field.focus()
    window.getSelection().setBaseAndExtent(node, 0, node, boundary === 'Element' ? wrapper.childNodes.length : text.length)
    document.dispatchEvent(new Event('selectionchange'))
    document.dispatchEvent(new MouseEvent('mouseup', { bubbles: true }))
    await new Promise(requestAnimationFrame)
    await new Promise(requestAnimationFrame)
    editorHolder(editor).querySelector('[data-tool="script"]').click()
    const panel = editorHolder(editor).querySelector('.oe-inline-toolbar__script-panel')
    assert(panel, 'Script panel did not open for the equivalent interval')
    modeButton(panel, mode).click()
    equal(editor.save().blocks[0].data.text, '<i>Alpha</i> rest')
    equal(events.length, 1)
    equal(selectionPorts.get(editor)()?.toString(), 'Alpha')
    equal(editor.undo(), true)
    equal(editor.save().blocks, before)
    equal(editor.canUndo, false)
    equal(editor.redo(), true)
    equal(editor.save().blocks[0].data.text, '<i>Alpha</i> rest')
    equal(selectionPorts.get(editor)()?.toString(), 'Alpha')
  })
}

await run()
