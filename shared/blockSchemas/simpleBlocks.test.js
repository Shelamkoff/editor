import test from 'node:test'
import assert from 'node:assert/strict'

import { delimiterDataSchema } from './delimiter.js'
import { quoteDataSchema } from './quote.js'
import { warningDataSchema } from './warning.js'
import { rawDataSchema } from './raw.js'
import { toggleDataSchema } from './toggle.js'
import { spoilerDataSchema } from './spoiler.js'

const schemas = [
  ['delimiter', delimiterDataSchema, {}],
  ['quote', quoteDataSchema, { text: '', caption: '' }],
  ['warning', warningDataSchema, { title: '', message: '' }],
  ['raw', rawDataSchema, { html: '' }],
  ['toggle', toggleDataSchema, { title: '', content: '', open: false }],
  ['spoiler', spoilerDataSchema, { label: '', content: '' }],
]

for (const [name, schema, expected] of schemas) {
  test(`${name} schema supplies the canonical empty authoring record`, () => {
    const value = schema.createDefault()
    assert.deepEqual(value, expected)
    assert.deepEqual(schema.encode(value), { dataVersion: 1, data: expected })
  })
}

// Authored nonempty records and distinct rich-text field transformations for
// these schemas are exercised in authoredData.test.js. Keep the closed
// disclosure and raw literal cases as separate contract boundaries.
test('closed Toggle retains its disclosure state through rich-text mapping', () => {
  const data = { title: 'Closed', content: 'Body', open: false }
  const mapped = toggleDataSchema.mapRichText(data, (html, key) => {
    assert.equal(html, key === 'title' ? 'Closed' : 'Body')
    return key === 'title' ? '<b>Section</b>' : '<i>Details</i>'
  })
  assert.deepEqual(mapped, { title: '<b>Section</b>', content: '<i>Details</i>', open: false })
  assert.deepEqual(data, { title: 'Closed', content: 'Body', open: false })
})

test('raw data is not declared as rich text', () => {
  const data = { html: '<script>x</script>' }
  const mapped = rawDataSchema.mapRichText(data, () => { throw new Error('Raw source was offered as rich text') })
  assert.deepEqual(mapped, data)
})
