import test from 'node:test'
import assert from 'node:assert/strict'
import { createSpoilerPlugin } from './index.js'
import { clipboardFields } from '../../tests/helpers/clipboardFields.js'

const clipboard = createSpoilerPlugin({ injectStyles: false }).capabilities.clipboard

for (const [residual, meaning] of [['<strong></strong>', ''], ['<br>', ''], ['&nbsp;', '\u00a0']]) {
  test(`Spoiler Cut removes an otherwise empty residual block: ${residual}`, () => {
    const data = Object.freeze({ label: `${residual}<b>Author</b>`, content: '' })
    const context = clipboardFields({
      label: { before: residual, selected: '<b>Author</b>', after: '', whole: false },
    }, new Map([[residual, meaning]]))
    assert.deepEqual(clipboard.slice(data, context), {
      parts: [{ kind: 'local-block', data: { label: '<b>Author</b>', content: '' } }],
      remaining: null,
      focus: null,
    })
  })
}

test('Spoiler Cut preserves the unselected field and excludes it from the copied block', () => {
  const data = Object.freeze({ label: '<b>Before Author After</b>', content: 'Untouched secondary' })
  const context = clipboardFields({
    label: { before: '<b>Before </b>', selected: '<b>Author</b>', after: '<b> After</b>', whole: false },
  }, new Map([['<b>Before </b><b> After</b>', 'Before  After']]))
  assert.deepEqual(clipboard.slice(data, context), {
    parts: [{ kind: 'local-block', data: { label: '<b>Author</b>', content: '' } }],
    remaining: { label: '<b>Before </b><b> After</b>', content: 'Untouched secondary' },
    focus: null,
  })
  assert.deepEqual(data, { label: '<b>Before Author After</b>', content: 'Untouched secondary' })
})

test('Spoiler Cut does not remove a block with meaningful secondary content', () => {
  const data = Object.freeze({ label: '<b>Author</b>', content: 'Secondary' })
  const context = clipboardFields({
    label: { before: '<b></b>', selected: '<b>Author</b>', after: '', whole: true },
  }, new Map([['<b></b>', '']]))
  assert.deepEqual(clipboard.slice(data, context), {
    parts: [{ kind: 'local-block', data: { label: '<b>Author</b>', content: '' } }],
    remaining: { label: '<b></b>', content: 'Secondary' },
    focus: null,
  })
})

test('Spoiler Cut of the secondary field alone preserves the unselected primary field', () => {
  const data = Object.freeze({ label: 'Unselected primary', content: 'Before <i>Chosen</i> after' })
  const context = clipboardFields({
    content: { before: 'Before ', selected: '<i>Chosen</i>', after: ' after', whole: false },
  })
  assert.deepEqual(clipboard.slice(data, context), {
    parts: [{ kind: 'local-block', data: { label: '', content: '<i>Chosen</i>' } }],
    remaining: { label: 'Unselected primary', content: 'Before  after' },
    focus: null,
  })
})

test('Spoiler Cut spanning both fields keeps their exact formatted fragments and residuals', () => {
  const data = Object.freeze({ label: 'Keep <b>First</b>', content: '<i>Second</i> tail' })
  const context = clipboardFields({
    label: { before: 'Keep ', selected: '<b>First</b>', after: '', whole: false },
    content: { before: '', selected: '<i>Second</i>', after: ' tail', whole: false },
  })
  assert.deepEqual(clipboard.slice(data, context), {
    parts: [{ kind: 'local-block', data: { label: '<b>First</b>', content: '<i>Second</i>' } }],
    remaining: { label: 'Keep ', content: ' tail' },
    focus: null,
  })
})

test('Spoiler rejects a selection that intersects neither field', () => {
  const data = Object.freeze({ label: 'Author', content: 'Secondary' })
  assert.throws(() => clipboard.slice(data, clipboardFields({})), /does not intersect a field/)
  assert.deepEqual(data, { label: 'Author', content: 'Secondary' })
})
