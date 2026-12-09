import test from 'node:test'
import assert from 'node:assert/strict'
import { createTablePlugin } from './index.js'

const capability = createTablePlugin({ injectStyles: false }).capabilities.clipboard
const matrix = (rows, withHeadings = true) => ({
  withHeadings,
  rows: rows.map((values, row) => ({
    id: 'row-' + row,
    cells: values.map((text, col) => ({ id: 'cell-' + col, text })),
  })),
})
const tableKey = (row, col) => 'cell:row-' + row + ':cell-' + col
function context(values) {
  const selected = new Map(values)
  return { field(key) { return selected.get(key) ?? null } }
}
const full = text => ({ selected: text, before: '', after: '', whole: true })

test('Table selection spanning disjoint columns exports the minimal rectangle and leaves unselected source cells intact', () => {
  const data = matrix([
    ['A0', 'A1', 'A2'],
    ['B0', 'B1', 'B2'],
    ['C0', 'C1', 'C2'],
  ])
  const sliced = capability.slice(data, context([
    [tableKey(0, 1), { before: 'A', selected: '1', after: '', whole: false }],
    [tableKey(0, 2), full('A2')],
    [tableKey(1, 0), full('B0')],
    [tableKey(1, 1), full('B1')],
    [tableKey(1, 2), full('B2')],
    [tableKey(2, 0), { before: '', selected: 'C', after: '0', whole: false }],
  ]))
  assert.deepEqual(sliced, {
    parts: [{ kind: 'local-block', data: matrix([
      ['', '1', 'A2'], ['B0', 'B1', 'B2'], ['C', '', ''],
    ]) }],
    remaining: matrix([['A0', 'A', ''], ['', '', ''], ['0', 'C1', 'C2']]),
    focus: null,
  }, 'selected rectangle must retain identities, shape and exact text without leaking unselected content')
  assert.deepEqual(data, matrix([
    ['A0', 'A1', 'A2'], ['B0', 'B1', 'B2'], ['C0', 'C1', 'C2'],
  ]), 'clipboard capability mutated source data')
})

test('Table selection starting below header does not make the copied first row a heading', () => {
  const data = matrix([['Header', 'H2'], ['Alpha', 'Beta'], ['Gamma', 'Delta']])
  const slice = capability.slice(data, context([
    [tableKey(1, 0), full('Alpha')],
    [tableKey(1, 1), full('Beta')],
  ]))
  assert.deepEqual(slice, {
    parts: [{ kind: 'local-block', data: { withHeadings: false, rows: [
      { id: 'row-1', cells: [{ id: 'cell-0', text: 'Alpha' }, { id: 'cell-1', text: 'Beta' }] },
    ] } }],
    remaining: matrix([['Header', 'H2'], ['', ''], ['Gamma', 'Delta']]),
    focus: null,
  })
})

test('Table clipboard clears fully selected formatting and preserves an unselected empty cell', () => {
  const data = matrix([['<b>Title</b>', '<i></i>'], ['Footer', '']])
  const sliced = capability.slice(data, context([
    [tableKey(0, 0), { before: '<b></b>', selected: '<b>Title</b>', after: '', whole: true }],
  ]))

  assert.deepEqual(sliced, {
    parts: [{ kind: 'local-block', data: matrix([['<b>Title</b>']]) }],
    remaining: matrix([['', '<i></i>'], ['Footer', '']]),
    focus: null,
  })
  assert.deepEqual(data, matrix([['<b>Title</b>', '<i></i>'], ['Footer', '']]))
})

test('a narrow Table selection keeps the original row and column IDs rather than renumbering the rectangle', () => {
  const data = matrix([['A0', 'A1', 'A2'], ['B0', 'B1', 'B2']], false)
  const result = capability.slice(data, context([[tableKey(1, 2), full('B2')]]))
  assert.deepEqual(result, {
    parts: [{ kind: 'local-block', data: { withHeadings: false, rows: [
      { id: 'row-1', cells: [{ id: 'cell-2', text: 'B2' }] },
    ] } }],
    remaining: matrix([['A0', 'A1', 'A2'], ['B0', 'B1', '']], false),
    focus: null,
  })
  assert.deepEqual(data, matrix([['A0', 'A1', 'A2'], ['B0', 'B1', 'B2']], false))
})

const selection = createTablePlugin({ injectStyles: false }).capabilities.selectionSlice
const selectTitle = {
  sliceField(key) {
    assert.equal(key, tableKey(0, 0))
    return { before: '<b></b>', selected: '<b>Title</b>', after: '<b></b>', length: 5 }
  },
}

test('converting every Table field ignores empty markup at the selection boundaries', () => {
  const sliced = selection.slice(
    matrix([['<b>Title</b>']]),
    { fieldKey: tableKey(0, 0), offset: 0 },
    { fieldKey: tableKey(0, 0), offset: 5 },
    selectTitle,
  )

  assert.deepEqual(sliced, {
    before: null,
    selected: { kind: 'rich-text', data: { text: '<b>Title</b>' } },
    after: null,
  })
})

test('converting a whole cell preserves even blank unselected Table fields', () => {
  const sliced = selection.slice(
    matrix([['<b>Title</b>', ''], ['', '']]),
    { fieldKey: tableKey(0, 0), offset: 0 },
    { fieldKey: tableKey(0, 0), offset: 5 },
    selectTitle,
  )

  assert.equal(sliced.before, null)
  assert.deepEqual(sliced.after, matrix([['', ''], ['', '']]))
  assert.equal(sliced.selected.data.text, '<b>Title</b>')
})

test('Table settings append columns and rows with unique stable identities and preserve preexisting cells', () => {
  const before = matrix([['Name', 'Value'], ['A', '1']])
  const data = structuredClone(before)
  const settings = createTablePlugin({ injectStyles: false }).capabilities.settings
  let serial = 0
  const issued = new Set()
  const ctx = { createId() { const id = 'new-' + ++serial; issued.add(id); return id } }
  const added = settings.apply(data, 'col-add', ctx)
  assert.equal(added.withHeadings, true)
  assert.equal(added.rows.length, 2)
  for (const [index, row] of added.rows.entries()) {
    assert.equal(row.id, 'row-' + index)
    assert.deepEqual(row.cells.slice(0, 2), before.rows[index].cells)
    assert.equal(row.cells.length, 3)
    assert.equal(row.cells[2].text, '')
    assert.ok(issued.has(row.cells[2].id), 'new column must use the supplied identity allocator')
    assert.equal(new Set(row.cells.map(cell => cell.id)).size, 3, 'column growth duplicated a cell identity within a row')
  }
  assert.deepEqual(data, before)
  const columnsAdded = structuredClone(added)
  const expanded = settings.apply(added, 'row-add', ctx)
  assert.equal(expanded.withHeadings, true)
  assert.equal(expanded.rows.length, 3)
  assert.deepEqual(expanded.rows.slice(0, 2), columnsAdded.rows)
  const row = expanded.rows[2]
  assert.ok(issued.has(row.id))
  assert.deepEqual(row.cells.map(cell => cell.text), ['', '', ''])
  assert.equal(new Set(row.cells.map(cell => cell.id)).size, 3)
  assert.ok(row.cells.every(cell => issued.has(cell.id)))
  assert.equal(new Set(expanded.rows.map(row => row.id)).size, expanded.rows.length)
  assert.deepEqual(added, columnsAdded, 'row growth mutated its predecessor')
  assert.deepEqual(data, before)
})

test('a selection of 160000 Table cells avoids argument limits and reads each field once', () => {
  const size = 400
  const data = matrix(Array.from({ length: size }, () => Array(size).fill('X')))
  const selected = full('X')
  let reads = 0
  const result = capability.slice(data, { field() { reads++; return selected } })
  assert.equal(reads, size * size)
  const copied = result.parts[0].data.rows
  assert.equal(copied.length, size)
  assert.ok(copied.every(row => row.cells.length === size && row.cells.every(cell => cell.text === 'X')))
  assert.ok(result.remaining.rows.every(row => row.cells.length === size && row.cells.every(cell => cell.text === '')))
  assert.ok(data.rows.every(row => row.cells.every(cell => cell.text === 'X')))
})

test('Table clipboard rejects an empty selection even for a nonempty grid', () => {
  assert.throws(() => capability.slice(matrix([['A', 'B']]), context([])), /selection is empty/)
})
