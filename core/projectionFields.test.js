import test from 'node:test'
import assert from 'node:assert/strict'
import { captureEditableFields, mountedRichFields, richTextFieldMap } from './projectionFields.js'

test('editable descriptor capture cannot bypass validation through an overridden array method', () => {
  const fields = [{ key: '', element: {}, mode: 'rich-text' }]
  fields.map = () => [{ key: 'forged', element: {}, mode: 'rich-text' }]
  assert.throws(() => captureEditableFields(fields), /field keys/)
})

test('field capture ignores descriptors added after reading the initial length', () => {
  const first = { key: 'first', element: {}, mode: 'rich-text' }
  const fields = [first]
  Object.defineProperty(fields, '0', {
    get() { fields.push({ ...first, key: 'added', element: {} }); return first },
  })

  assert.deepEqual(captureEditableFields(fields), [first])
})

test('field capture rejects a descriptor removed during capture', () => {
  const first = { key: 'first', element: {}, mode: 'rich-text' }
  const fields = [first, { ...first, key: 'removed', element: {} }]
  Object.defineProperty(fields, '0', {
    get() { fields.length = 1; return first },
  })

  assert.throws(() => captureEditableFields(fields), /dense array/)
})

test('editable descriptor capture rejects invalid reported array lengths', () => {
  for (const length of [-1, 0.5, NaN, Infinity, '0', 0x100000000]) {
    const fields = new Proxy([{ key: 'text', element: {}, mode: 'rich-text' }], {
      get(target, key, receiver) {
        if (key === 'length') return length
        return Reflect.get(target, key, receiver)
      },
    })
    assert.throws(() => captureEditableFields(fields), /valid array length/)
  }
})


test('captured descriptors retain their original field identity after the caller changes them', () => {
  const element = {}, replacement = {}, reads = { key: 0, element: 0, mode: 0 }
  const source = { key: 'title', element, mode: 'rich-text' }
  const descriptor = {}
  for (const key of Object.keys(reads)) Object.defineProperty(descriptor, key, {
    get() { reads[key]++; return source[key] }, enumerable: true,
  })
  const [captured] = captureEditableFields([descriptor])
  assert.deepEqual(reads, { key: 1, element: 1, mode: 1 })
  Object.assign(source, { key: 'replacement', element: replacement, mode: 'plain-text' })
  assert.equal(captured.key, 'title')
  assert.equal(captured.element, element)
  assert.equal(captured.mode, 'rich-text')
  assert.throws(() => { captured.element = replacement }, TypeError)
})

test('descriptors reject duplicate addresses, shared elements and unsupported field modes', () => {
  const element = {}, other = {}
  const first = { key: 'title', element, mode: 'rich-text' }
  assert.throws(() => captureEditableFields([first, { ...first, element: other }]), /field keys/)
  assert.throws(() => captureEditableFields([first, { ...first, key: 'body' }]), /field elements/)
  assert.throws(() => captureEditableFields([{ ...first, mode: 'html' }]), /field mode/)
  assert.throws(() => captureEditableFields([{ ...first, element: null }]), /field elements/)
})

test('mounted rich fields preserve their declared addresses and exclude independent plain-text fields', () => {
  const title = {}, body = {}, code = {}
  const candidate = new Map([['title', 'T'], ['body', 'B']])
  const fields = [
    { key: 'body', element: body, mode: 'rich-text' },
    { key: 'code', element: code, mode: 'plain-text' },
    { key: 'title', element: title, mode: 'rich-text' },
  ]
  const result = mountedRichFields(fields, candidate)
  assert.deepEqual([...result.keys()], ['body', 'title'])
  assert.equal(result.get('body'), body)
  assert.equal(result.get('title'), title)
  assert.equal(result.has('code'), false)
  assert.throws(() => mountedRichFields([{ key: 'missing', element: {}, mode: 'rich-text' }], candidate), /absent from candidate/)
})

test('schema field enumeration owns its input and rejects ambiguous addresses', () => {
  const data = { fields: [{ key: 'title', html: 'Title' }, { key: 'body', html: 'Body' }] }
  const definition = { schema: { mapRichText(snapshot, visit) {
    for (const field of snapshot.fields) {
      field.html = visit(field.html, field.key)
      field.html = 'Mapper-local mutation'
    }
    return snapshot
  } } }
  assert.deepEqual([...richTextFieldMap(definition, data)], [['title', 'Title'], ['body', 'Body']])
  assert.deepEqual(data, { fields: [{ key: 'title', html: 'Title' }, { key: 'body', html: 'Body' }] })
  for (const key of ['title', '', 3]) {
    assert.throws(() => richTextFieldMap(definition, { fields: [data.fields[0], { key, html: 'Ambiguous' }] }), /field keys/)
  }
})
