import test from 'node:test'
import assert from 'node:assert/strict'
import { createQuotePlugin } from './index.js'
import { clipboardFields } from '../../tests/helpers/clipboardFields.js'

const clipboard = createQuotePlugin({ injectStyles: false }).capabilities.clipboard

for (const [residual, meaning] of [['<strong></strong>', ''], ['<br>', ''], ['&nbsp;', '\u00a0']]) {
  test(`Quote Cut removes an otherwise empty residual block: ${residual}`, () => {
    const data = Object.freeze({ text: `${residual}<b>Author</b>`, caption: '' })
    const context = clipboardFields({
      text: { before: residual, selected: '<b>Author</b>', after: '', whole: false },
    }, new Map([[residual, meaning]]))
    assert.deepEqual(clipboard.slice(data, context), {
      parts: [{ kind: 'local-block', data: { text: '<b>Author</b>', caption: '' } }],
      remaining: null,
      focus: null,
    })
  })
}

test('Quote Cut preserves the unselected field and excludes it from the copied block', () => {
  const data = Object.freeze({ text: '<b>Before Author After</b>', caption: 'Untouched secondary' })
  const context = clipboardFields({
    text: { before: '<b>Before </b>', selected: '<b>Author</b>', after: '<b> After</b>', whole: false },
  }, new Map([['<b>Before </b><b> After</b>', 'Before  After']]))
  assert.deepEqual(clipboard.slice(data, context), {
    parts: [{ kind: 'local-block', data: { text: '<b>Author</b>', caption: '' } }],
    remaining: { text: '<b>Before </b><b> After</b>', caption: 'Untouched secondary' },
    focus: null,
  })
  assert.deepEqual(data, { text: '<b>Before Author After</b>', caption: 'Untouched secondary' })
})

test('Quote Cut does not remove a block with meaningful secondary content', () => {
  const data = Object.freeze({ text: '<b>Author</b>', caption: 'Secondary' })
  const context = clipboardFields({
    text: { before: '<b></b>', selected: '<b>Author</b>', after: '', whole: true },
  }, new Map([['<b></b>', '']]))
  assert.deepEqual(clipboard.slice(data, context), {
    parts: [{ kind: 'local-block', data: { text: '<b>Author</b>', caption: '' } }],
    remaining: { text: '<b></b>', caption: 'Secondary' },
    focus: null,
  })
})

test('Quote Cut of the secondary field alone preserves the unselected primary field', () => {
  const data = Object.freeze({ text: 'Unselected primary', caption: 'Before <i>Chosen</i> after' })
  const context = clipboardFields({
    caption: { before: 'Before ', selected: '<i>Chosen</i>', after: ' after', whole: false },
  })
  assert.deepEqual(clipboard.slice(data, context), {
    parts: [{ kind: 'local-block', data: { text: '', caption: '<i>Chosen</i>' } }],
    remaining: { text: 'Unselected primary', caption: 'Before  after' },
    focus: null,
  })
})

test('Quote Cut spanning both fields keeps their exact formatted fragments and residuals', () => {
  const data = Object.freeze({ text: 'Keep <b>First</b>', caption: '<i>Second</i> tail' })
  const context = clipboardFields({
    text: { before: 'Keep ', selected: '<b>First</b>', after: '', whole: false },
    caption: { before: '', selected: '<i>Second</i>', after: ' tail', whole: false },
  })
  assert.deepEqual(clipboard.slice(data, context), {
    parts: [{ kind: 'local-block', data: { text: '<b>First</b>', caption: '<i>Second</i>' } }],
    remaining: { text: 'Keep ', caption: ' tail' },
    focus: null,
  })
})

test('Quote rejects a selection that intersects neither field', () => {
  const data = Object.freeze({ text: 'Author', caption: 'Secondary' })
  assert.throws(() => clipboard.slice(data, clipboardFields({})), /does not intersect a field/)
  assert.deepEqual(data, { text: 'Author', caption: 'Secondary' })
})
