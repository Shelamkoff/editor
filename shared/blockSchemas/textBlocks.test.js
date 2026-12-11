import test from 'node:test'
import assert from 'node:assert/strict'

import { paragraphDataSchema } from './paragraph.js'
import { headingDataSchema } from './heading.js'

test('Paragraph v2 rejects legacy records and encodes current text', () => {
  assert.deepEqual(paragraphDataSchema.createDefault(), { text: '' })

  assert.throws(
    () => paragraphDataSchema.decode({ data: { text: 'Body' } }),
    /dataVersion is required/,
  )
  assert.throws(
    () => paragraphDataSchema.decode({ dataVersion: 1, data: { text: 'Body', align: 'center' } }),
    /Unsupported data version 1/,
  )

  assert.deepEqual(paragraphDataSchema.encode({ text: 'Body' }), {
    dataVersion: 2,
    data: { text: 'Body' },
  })
})

test('Heading v2 rejects legacy records and encodes integer levels 2 through 6', () => {
  assert.deepEqual(headingDataSchema.createDefault(), { text: '', level: 2 })

  assert.throws(
    () => headingDataSchema.decode({
      dataVersion: 1,
      data: { text: 'Title', level: 4, align: 'right' },
    }),
    /Unsupported data version 1/,
  )

  for (const level of [2, 3, 4, 5, 6]) {
    assert.deepEqual(headingDataSchema.encode({ text: 'Title', level }), {
      dataVersion: 2,
      data: { text: 'Title', level },
    })
  }
  for (const level of [1, 7, 2.5]) {
    assert.throws(
      () => headingDataSchema.encode({ text: 'Title', level }),
      { name: 'RangeError', message: /Heading level must be an integer from 2 through 6/ },
    )
  }
})

test('text block schemas reject malformed current data instead of coercing it', () => {
  assert.throws(
    () => paragraphDataSchema.encode({ text: 42 }),
    /Paragraph text must be a string/,
  )
  assert.throws(
    () => headingDataSchema.decode({ dataVersion: 2, data: { text: [], level: 2 } }),
    /Heading text must be a string/,
  )
})

test('text block schema defaults are detached values', () => {
  for (const [schema, expected] of [
    [paragraphDataSchema, { text: '' }],
    [headingDataSchema, { text: '', level: 2 }],
  ]) {
    const first = schema.createDefault()
    const second = schema.createDefault()
    first.text = 'changed'
    assert.notStrictEqual(first, second)
    assert.deepEqual(second, expected)
  }
})


test('current Paragraph and Heading schemas reject plugin-owned alignment', () => {
  assert.throws(
    () => paragraphDataSchema.encode({ text: 'Body', align: 'center' }),
    /Paragraph alignment must use block tunes/,
  )
  assert.throws(
    () => headingDataSchema.encode({ text: 'Title', level: 2, align: 'right' }),
    /Heading alignment must use block tunes/,
  )
})
