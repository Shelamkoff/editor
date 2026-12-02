import { createParagraphPlugin } from '../../plugins/paragraph/index.js'
import { createTablePlugin } from '../../plugins/table/index.js'
import { runTableTransferCase, tableTransferCases } from './table-transfer-fixture.js'
import { assert, editableField, equal, make, para, paste, run, test } from './regressions/harness.js'

if (document.querySelector('meta[http-equiv="Content-Security-Policy"]')) {
  test('Table transfer rejects untrusted HTML', () => {
    let denied = false
    try { document.createElement('div').innerHTML = '<b>untrusted</b>' }
    catch (error) { denied = error instanceof TypeError }
    assert(denied)
  })
}

const nativeInput = (method, params) => method === 'Input.dispatchMouseEvent'
  ? window.__testInput('Input.hover', { x: params.x, y: params.y })
  : window.__testInput(method, params)

test('Table HTML paste keeps nested cell content inside the outer grid', async () => {
  const editor = make([para('anchor', '')], {
    plugins: [createParagraphPlugin({ injectStyles: false }), createTablePlugin({ injectStyles: false })],
  })
  const before = editor.save().blocks
  editor.blocks.focus('anchor', { fieldKey: 'text', offset: 'start' })
  await paste(editableField(editor, 'anchor'), {
    'text/html': '<table><thead><tr><th>Topic</th><th>Notes</th></tr></thead><tbody>'
      + '<tr><td>Outer <table><tbody><tr><td>Nested</td></tr></tbody></table></td><td><strong>Details</strong></td></tr>'
      + '</tbody></table>',
    'text/plain': 'Fallback',
  })

  const after = editor.save().blocks
  equal(after.map(block => block.type), ['table'])
  const { rows, withHeadings } = after[0].data
  assert(withHeadings, 'The outer heading row was lost')
  equal(rows.map(row => row.cells.length), [2, 2])
  equal(rows[0].cells.map(cell => cell.text), ['Topic', 'Notes'])
  assert(rows[1].cells[0].text.includes('Nested'), 'The nested cell text was lost')
  equal(rows[1].cells[1].text, '<b>Details</b>')
  assert(editor.undo(), 'The paste was not undoable')
  equal(editor.save().blocks, before)
  assert(editor.redo(), 'The paste was not redoable')
  equal(editor.save().blocks, after)
})

for (const spec of tableTransferCases) {
  test('Table transfer/' + spec.id, async () => {
    const result = await runTableTransferCase({ spec, nativeInput })
    assert(!result.error, result.error)
    equal(result.completedPhases, result.planned)
    equal(result.diagnostics, [])
    equal(result.unsupported, [])
    for (const observation of result.observations) equal(observation.actual, observation.expected, observation.phase + '/' + observation.property)
  })
}
await run()
