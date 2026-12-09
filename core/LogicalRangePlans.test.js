import test from 'node:test'
import assert from 'node:assert/strict'
import { DocumentRuntime } from './DocumentRuntime.js'
import { DocumentStore } from './DocumentStore.js'
import { captureDocumentView } from './CanonicalTransforms.js'
import { orderedLogicalRange } from './LogicalRangePlans.js'
import { quoteDataSchema } from '../shared/blockSchemas/quote.js'
import { paragraphDataSchema } from '../shared/blockSchemas/paragraph.js'
import { plainTextTemplate } from '../tests/helpers/plainTextTemplate.js'

// Only inert plain-text templates and text traversal are modeled here. The
// browser suites cover Range, inline widgets, HTML and actual native selection.
function plainTextDocument() {
  const document = {
    createElement(tag) {
      assert.equal(tag, 'template')
      const template = plainTextTemplate(document)
      Object.defineProperty(template.content, 'firstChild', {
        get() { return this.childNodes[0] ?? null },
      })
      template.content.querySelectorAll = selector => {
        assert.equal(selector, '*')
        return []
      }
      return template
    },
    createTreeWalker(root, filter) {
      assert.equal(filter, 4)
      const nodes = root.childNodes.values()
      return { nextNode() {
        const node = nodes.next().value
        return node ? Object.assign(node, { data: node.textContent }) : null
      } }
    },
  }
  return document
}

const quote = (id, text, caption) => ({ id, type: 'quote', dataVersion: 1, data: { text, caption }, tunes: { textAlign: 'center' } })
const paragraph = (id, text) => ({ id, type: 'paragraph', dataVersion: 2, data: { text } })
const point = (blockId, fieldKey, offset) => ({ blockId, fieldKey, offset })
const documentData = blocks => ({ version: '2.0.0', blocks })

function runtime(t, blocks, { split, createId } = {}) {
  const quoteDefinition = { type: 'quote', schema: quoteDataSchema,
    ...(split ? { capabilities: { selectionSlice: { split } } } : {}) }
  const paragraphDefinition = { type: 'paragraph', schema: paragraphDataSchema }
  const definitions = new Map([['quote', quoteDefinition], ['paragraph', paragraphDefinition]])
  const commits = []
  const editor = new DocumentRuntime({ ownerDocument: plainTextDocument(),
    registry: { defaultBlockType: 'paragraph', blockTypes: [...definitions.keys()],
      getBlockDefinition: type => definitions.get(type), getInlineDefinition: () => undefined },
    data: documentData(blocks), createId, onCommit: event => commits.push(event) })
  t.after(() => editor.destroy())
  return { editor, commits }
}

test('range ordering follows document and schema order, clamps to logical UTF-16 lengths and rejects absent owners', () => {
  const blocks = [quote('z', 'A🙂B', 'Author'), quote('a', 'Second', 'Caption')]
  const store = new DocumentStore(documentData(blocks))
  const view = captureDocumentView({ ids: () => store.ids(), peek: id => store.peek(id) })
  const services = { ownerDocument: plainTextDocument(), getBlockDefinition: type => type === 'quote' ? { schema: quoteDataSchema } : undefined }
  const across = { anchor: point('a', 'text', -2), focus: point('z', 'caption', 999) }
  const within = { anchor: point('z', 'caption', 1), focus: point('z', 'text', 999) }
  const text = { anchor: point('z', 'text', 3.8), focus: point('z', 'text', 1.2) }
  for (const [bookmark, expected] of [
    [across, { start: point('z', 'caption', 6), end: point('a', 'text', 0) }],
    [within, { start: point('z', 'text', 4), end: point('z', 'caption', 1) }],
    [text, { start: point('z', 'text', 1), end: point('z', 'text', 3) }],
  ]) {
    assert.deepEqual(orderedLogicalRange(services, view, bookmark), expected)
    assert.deepEqual(orderedLogicalRange(services, view, { anchor: bookmark.focus, focus: bookmark.anchor }), expected)
  }
  for (const missing of [point('missing', 'text', 0), point('z', 'missing', 0)]) {
    assert.equal(orderedLogicalRange(services, view, { anchor: across.anchor, focus: missing }), null)
  }
  assert.deepEqual(store.export(), documentData(blocks))
})

for (const backward of [false, true]) {
  test(`structured split publishes the accepted data and exact focus as one history action (${backward ? 'backward' : 'forward'})`, t => {
    const blocks = [quote('q', 'Alpha', 'Bravo'), paragraph('tail', 'Keep')]
    const observed = []
    const { editor, commits } = runtime(t, blocks, { split(data, start, end) {
      observed.push({ data: structuredClone(data), start, end })
      return { data: { text: data.text.slice(0, start.offset), caption: data.caption.slice(end.offset) },
        focus: { fieldKey: 'caption', offset: 0 } }
    } })
    const start = point('q', 'text', 2), end = point('q', 'caption', 3)
    const bookmark = backward ? { anchor: end, focus: start } : { anchor: start, focus: end }
    assert.deepEqual(editor.splitStructuredSelection(bookmark), point('q', 'caption', 0))
    const after = [quote('q', 'Al', 'vo'), blocks[1]]
    assert.deepEqual(editor.save().blocks, after)
    assert.deepEqual(observed, [{ data: blocks[0].data,
      start: { fieldKey: 'text', offset: 2 }, end: { fieldKey: 'caption', offset: 3 } }])
    assert.equal(commits.length, 1)
    assert.equal(editor.undo(), true)
    assert.deepEqual(editor.save().blocks, blocks)
    assert.equal(editor.canUndo, false)
    assert.equal(editor.redo(), true)
    assert.deepEqual(editor.save().blocks, after)
    assert.equal(editor.canRedo, false)
    assert.equal(observed.length, 1, 'history replays accepted data, not the extension callback')
  })
}

test('a structured split cannot publish data if its focus is outside the resulting field', t => {
  const blocks = [quote('q', 'Alpha', 'Bravo'), paragraph('tail', 'Keep')]
  let focus = { fieldKey: 'caption', offset: 4 }
  const { editor, commits } = runtime(t, blocks, { split() {
    return { data: { text: 'Al', caption: 'vo' }, focus }
  } })
  const bookmark = { anchor: point('q', 'text', 2), focus: point('q', 'caption', 3) }
  const revision = editor.revision
  assert.throws(() => editor.splitStructuredSelection(bookmark), /Invalid structured selection split focus/)
  assert.deepEqual(editor.save().blocks, blocks)
  assert.equal(editor.revision, revision)
  assert.deepEqual(commits, [])
  assert.equal(editor.canUndo, false)
  focus = { fieldKey: 'caption', offset: 2 }
  assert.deepEqual(editor.splitStructuredSelection(bookmark), point('q', 'caption', 2))
  assert.deepEqual(editor.save().blocks, [quote('q', 'Al', 'vo'), blocks[1]])
  assert.equal(editor.undo(), true)
  assert.deepEqual(editor.save().blocks, blocks)
  assert.equal(editor.canUndo, false)
})

test('removing unordered and repeated block IDs preserves the surviving document and one undo boundary', t => {
  const blocks = ['z', 'y', 'x', 'w', 'v'].map(id => paragraph(id, id.toUpperCase()))
  const { editor, commits } = runtime(t, blocks, { createId() { assert.fail('a surviving block needs no new ID') } })
  assert.equal(editor.removeBlocks(['missing']), false)
  assert.equal(editor.canUndo, false)
  assert.deepEqual(commits, [])
  assert.equal(editor.removeBlocks(['w', 'y', 'missing', 'y']), 'x')
  const after = [blocks[0], blocks[2], blocks[4]]
  assert.deepEqual(editor.save().blocks, after)
  assert.equal(commits.length, 1)
  assert.equal(editor.undo(), true)
  assert.deepEqual(editor.save().blocks, blocks)
  assert.equal(editor.canUndo, false)
  assert.equal(editor.redo(), true)
  assert.deepEqual(editor.save().blocks, after)
  assert.equal(editor.canRedo, false)
})

test('removing every selected block creates one fresh default and restores all originals on Undo', t => {
  const blocks = [quote('z', 'Alpha', 'Author'), paragraph('a', 'Bravo')]
  const candidates = ['z', 'a', 'fresh']
  const { editor, commits } = runtime(t, blocks, { createId: () => candidates.shift() })
  assert.equal(editor.removeBlocks(['a', 'z', 'a']), 'fresh')
  const after = [paragraph('fresh', '')]
  assert.deepEqual(editor.save().blocks, after)
  assert.equal(commits.length, 1)
  assert.equal(editor.undo(), true)
  assert.deepEqual(editor.save().blocks, blocks)
  assert.equal(editor.canUndo, false)
  assert.equal(editor.redo(), true)
  assert.deepEqual(editor.save().blocks, after)
  assert.equal(editor.canRedo, false)
})
