import test from 'node:test'
import assert from 'node:assert/strict'
import { createTogglePlugin } from './index.js'
import { clipboardFields } from '../../tests/helpers/clipboardFields.js'

const clipboard = createTogglePlugin({ injectStyles: false }).capabilities.clipboard

for (const [residual, meaning] of [['<strong></strong>', ''], ['<br>', ''], ['&nbsp;', '\u00a0']]) {
  test(`Toggle Cut removes an otherwise empty residual block: ${residual}`, () => {
    const data = Object.freeze({ title: `${residual}<b>Author</b>`, content: '', open: true })
    const context = clipboardFields({
      title: { before: residual, selected: '<b>Author</b>', after: '', whole: false },
    }, new Map([[residual, meaning]]))
    assert.deepEqual(clipboard.slice(data, context), {
      parts: [{ kind: 'local-block', data: { title: '<b>Author</b>', content: '', open: true } }],
      remaining: null,
      focus: null,
    })
  })
}

test('Toggle Cut preserves the unselected field and excludes it from the copied block', () => {
  const data = Object.freeze({ title: '<b>Before Author After</b>', content: 'Untouched secondary', open: true })
  const context = clipboardFields({
    title: { before: '<b>Before </b>', selected: '<b>Author</b>', after: '<b> After</b>', whole: false },
  }, new Map([['<b>Before </b><b> After</b>', 'Before  After']]))
  assert.deepEqual(clipboard.slice(data, context), {
    parts: [{ kind: 'local-block', data: { title: '<b>Author</b>', content: '', open: true } }],
    remaining: { title: '<b>Before </b><b> After</b>', content: 'Untouched secondary', open: true },
    focus: null,
  })
  assert.deepEqual(data, { title: '<b>Before Author After</b>', content: 'Untouched secondary', open: true })
})

test('Toggle Cut does not remove a block with meaningful secondary content', () => {
  const data = Object.freeze({ title: '<b>Author</b>', content: 'Secondary', open: true })
  const context = clipboardFields({
    title: { before: '<b></b>', selected: '<b>Author</b>', after: '', whole: true },
  }, new Map([['<b></b>', '']]))
  assert.deepEqual(clipboard.slice(data, context), {
    parts: [{ kind: 'local-block', data: { title: '<b>Author</b>', content: '', open: true } }],
    remaining: { title: '<b></b>', content: 'Secondary', open: true },
    focus: null,
  })
})

test('Toggle Cut of the secondary field alone preserves the unselected primary field', () => {
  const data = Object.freeze({ title: 'Unselected primary', content: 'Before <i>Chosen</i> after', open: true })
  const context = clipboardFields({
    content: { before: 'Before ', selected: '<i>Chosen</i>', after: ' after', whole: false },
  })
  assert.deepEqual(clipboard.slice(data, context), {
    parts: [{ kind: 'local-block', data: { title: '', content: '<i>Chosen</i>', open: true } }],
    remaining: { title: 'Unselected primary', content: 'Before  after', open: true },
    focus: null,
  })
})

test('Toggle Cut spanning both fields keeps their exact formatted fragments and residuals', () => {
  const data = Object.freeze({ title: 'Keep <b>First</b>', content: '<i>Second</i> tail', open: false })
  const context = clipboardFields({
    title: { before: 'Keep ', selected: '<b>First</b>', after: '', whole: false },
    content: { before: '', selected: '<i>Second</i>', after: ' tail', whole: false },
  })
  assert.deepEqual(clipboard.slice(data, context), {
    parts: [{ kind: 'local-block', data: { title: '<b>First</b>', content: '<i>Second</i>', open: false } }],
    remaining: { title: 'Keep ', content: ' tail', open: false },
    focus: null,
  })
})

test('Toggle rejects a selection that intersects neither field', () => {
  const data = Object.freeze({ title: 'Author', content: 'Secondary', open: true })
  assert.throws(() => clipboard.slice(data, clipboardFields({})), /does not intersect a field/)
  assert.deepEqual(data, { title: 'Author', content: 'Secondary', open: true })
})
