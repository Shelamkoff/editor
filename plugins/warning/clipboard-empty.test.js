import test from 'node:test'
import assert from 'node:assert/strict'
import { createWarningPlugin } from './index.js'
import { clipboardFields } from '../../tests/helpers/clipboardFields.js'

const clipboard = createWarningPlugin({ injectStyles: false }).capabilities.clipboard

for (const [residual, meaning] of [['<strong></strong>', ''], ['<br>', ''], ['&nbsp;', '\u00a0']]) {
  test(`Warning Cut removes an otherwise empty residual block: ${residual}`, () => {
    const data = Object.freeze({ title: `${residual}<b>Author</b>`, message: '' })
    const context = clipboardFields({
      title: { before: residual, selected: '<b>Author</b>', after: '', whole: false },
    }, new Map([[residual, meaning]]))
    assert.deepEqual(clipboard.slice(data, context), {
      parts: [{ kind: 'local-block', data: { title: '<b>Author</b>', message: '' } }],
      remaining: null,
      focus: null,
    })
  })
}

test('Warning Cut preserves the unselected field and excludes it from the copied block', () => {
  const data = Object.freeze({ title: '<b>Before Author After</b>', message: 'Untouched secondary' })
  const context = clipboardFields({
    title: { before: '<b>Before </b>', selected: '<b>Author</b>', after: '<b> After</b>', whole: false },
  }, new Map([['<b>Before </b><b> After</b>', 'Before  After']]))
  assert.deepEqual(clipboard.slice(data, context), {
    parts: [{ kind: 'local-block', data: { title: '<b>Author</b>', message: '' } }],
    remaining: { title: '<b>Before </b><b> After</b>', message: 'Untouched secondary' },
    focus: null,
  })
  assert.deepEqual(data, { title: '<b>Before Author After</b>', message: 'Untouched secondary' })
})

test('Warning Cut does not remove a block with meaningful secondary content', () => {
  const data = Object.freeze({ title: '<b>Author</b>', message: 'Secondary' })
  const context = clipboardFields({
    title: { before: '<b></b>', selected: '<b>Author</b>', after: '', whole: true },
  }, new Map([['<b></b>', '']]))
  assert.deepEqual(clipboard.slice(data, context), {
    parts: [{ kind: 'local-block', data: { title: '<b>Author</b>', message: '' } }],
    remaining: { title: '<b></b>', message: 'Secondary' },
    focus: null,
  })
})

test('Warning Cut of the secondary field alone preserves the unselected primary field', () => {
  const data = Object.freeze({ title: 'Unselected primary', message: 'Before <i>Chosen</i> after' })
  const context = clipboardFields({
    message: { before: 'Before ', selected: '<i>Chosen</i>', after: ' after', whole: false },
  })
  assert.deepEqual(clipboard.slice(data, context), {
    parts: [{ kind: 'local-block', data: { title: '', message: '<i>Chosen</i>' } }],
    remaining: { title: 'Unselected primary', message: 'Before  after' },
    focus: null,
  })
})

test('Warning Cut spanning both fields keeps their exact formatted fragments and residuals', () => {
  const data = Object.freeze({ title: 'Keep <b>First</b>', message: '<i>Second</i> tail' })
  const context = clipboardFields({
    title: { before: 'Keep ', selected: '<b>First</b>', after: '', whole: false },
    message: { before: '', selected: '<i>Second</i>', after: ' tail', whole: false },
  })
  assert.deepEqual(clipboard.slice(data, context), {
    parts: [{ kind: 'local-block', data: { title: '<b>First</b>', message: '<i>Second</i>' } }],
    remaining: { title: 'Keep ', message: ' tail' },
    focus: null,
  })
})

test('Warning rejects a selection that intersects neither field', () => {
  const data = Object.freeze({ title: 'Author', message: 'Secondary' })
  assert.throws(() => clipboard.slice(data, clipboardFields({})), /does not intersect a field/)
  assert.deepEqual(data, { title: 'Author', message: 'Secondary' })
})
