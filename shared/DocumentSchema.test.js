import test from 'node:test'
import assert from 'node:assert/strict'

import {
  decodeCurrentBlock,
  decodeCurrentDocument,
  decodeCurrentInlineMap,
  decodeSnapshottedInlineMap,
  snapshotCurrentDocumentEnvelope,
  snapshotCurrentInlineMap,
} from './DocumentSchema.js'
import { documentValidationIssue } from './documentValidationIssue.js'

const currentV1 = {
  currentVersion: 1,
  createDefault: () => ({ value: '' }),
  decode({ dataVersion, data }) {
    assert.equal(dataVersion, 1)
    return { dataVersion: 1, data: { value: String(data.value ?? '') } }
  },
  encode(data) { return { dataVersion: 1, data: { value: String(data.value ?? '') } } },
}

const currentV2 = {
  currentVersion: 2,
  createDefault: () => ({ text: '' }),
  decode({ dataVersion, data }) {
    assert.equal(dataVersion, 2)
    return { dataVersion: 2, data: { text: String(data.text ?? '') } }
  },
  encode(data) { return { dataVersion: 2, data: { text: String(data.text ?? '') } } },
}

test('own inline keys survive decoding for registered and unloaded payloads', () => {
  const input = JSON.parse('{"__proto__":{"type":"known","dataVersion":1,"data":{"value":"Own"}},"constructor":{"type":"unloaded","dataVersion":5,"data":{"label":"Opaque"}}}')
  const decoded = decodeCurrentInlineMap(input, { getInlineSchema: type => type === 'known' ? currentV1 : undefined })
  assert.deepEqual(decoded, input)
  assert.equal(Object.getPrototypeOf(decoded), Object.prototype)
  decoded.__proto__.data.value = 'Changed'
  assert.equal(input.__proto__.data.value, 'Own')
})

test('shared failure metadata follows the boundary, including inline identity and primitive schema throws', () => {
  const run = (input, resolvers) => {
    try { decodeCurrentDocument(input, resolvers) } catch (error) { return error }
    assert.fail('Expected rejection')
  }
  const source = inline => ({ version: '2.0.0', blocks: [{ id: 'a', type: 'known', dataVersion: 2, data: { text: 'A' }, inline }] })
  const resolvers = { getBlockSchema: () => currentV2, getInlineSchema: () => currentV1 }
  const version = run(source({ x: { type: 'widget', dataVersion: 2, data: {} } }), resolvers)
  assert.ok(version instanceof RangeError)
  assert.deepEqual(documentValidationIssue(version), { reason: 'unsupported-data-version', blockId: 'a', inlineId: 'x', type: 'widget' })
  const malformed = run({ version: '2.0.0', blocks: [{ id: 'a', type: 'known', dataVersion: 0, data: {} }] }, resolvers)
  assert.ok(malformed instanceof TypeError)
  assert.equal(documentValidationIssue(malformed).reason, 'invalid-input')
  const invalid = run({ version: '2.0.0', blocks: [{ id: 'a', type: 'known', dataVersion: 2, data: {} }] }, {
    getBlockSchema: () => ({ ...currentV2, decode() { throw null } }),
  })
  assert.equal(invalid.cause, null)
  assert.deepEqual(documentValidationIssue(invalid), { reason: 'invalid-data', blockId: 'a', type: 'known' })
})

test('current document boundary requires the exact envelope and record metadata', () => {
  const valid = {
    version: '2.0.0',
    blocks: [{ id: 'a', type: 'known', dataVersion: 2, data: { text: 'A' } }],
  }
  assert.deepEqual(snapshotCurrentDocumentEnvelope(valid), valid)

  for (const input of [
    { blocks: [] },
    { version: '1.0.0', blocks: [] },
    { version: '99.0.0', blocks: [] },
  ]) {
    assert.throws(
      () => snapshotCurrentDocumentEnvelope(input),
      input.version === undefined ? TypeError : RangeError,
    )
  }

  assert.throws(
    () => snapshotCurrentDocumentEnvelope({
      version: '2.0.0',
      blocks: [{ type: 'known', dataVersion: 2, data: {} }],
    }),
    /id must be a non-empty string/,
  )
  assert.throws(
    () => snapshotCurrentDocumentEnvelope({
      version: '2.0.0',
      blocks: [{ id: 'a', type: 'known', data: {} }],
    }),
    /dataVersion is required/,
  )
  assert.throws(
    () => snapshotCurrentDocumentEnvelope({
      version: '2.0.0',
      blocks: [
        { id: 'same', type: 'known', dataVersion: 2, data: {} },
        { id: 'same', type: 'known', dataVersion: 2, data: {} },
      ],
    }),
    /Duplicate block id/,
  )
})

test('known block versions are exact while currentVersion 1 remains valid', () => {
  let v2DecodeCalls = 0
  const trackedV2 = {
    ...currentV2,
    decode(input) {
      v2DecodeCalls++
      return currentV2.decode(input)
    },
  }
  const resolvers = {
    getBlockSchema(type) {
      return type === 'v1' ? currentV1 : type === 'v2' ? trackedV2 : undefined
    },
  }

  assert.deepEqual(
    decodeCurrentBlock({ id: 'one', type: 'v1', dataVersion: 1, data: { value: 'ok' } }, resolvers).data,
    { value: 'ok' },
  )
  assert.throws(
    () => decodeCurrentBlock({ id: 'two', type: 'v2', dataVersion: 1, data: { text: 'old' } }, resolvers),
    /Unsupported block "v2" data version 1/,
  )
  assert.equal(v2DecodeCalls, 0, 'version mismatch must be rejected before schema callbacks')
})

test('unregistered current types stay inert and owned', () => {
  const source = {
    version: '2.0.0',
    blocks: [{
      id: 'opaque',
      type: 'extension-not-installed',
      dataVersion: 7,
      data: { nested: { value: 1 } },
    }],
  }
  const decoded = decodeCurrentDocument(source)
  assert.deepEqual(decoded, source)
  assert.notStrictEqual(decoded.blocks[0].data, source.blocks[0].data)
  decoded.blocks[0].data.nested.value = 2
  assert.equal(source.blocks[0].data.nested.value, 1)
})

test('block and inline schema lookups retain their resolver object', () => {
  const registry = {
    schemas: new Map([['note', currentV2], ['tag', currentV1]]),
    getBlockSchema(type) { return this.schemas.get(type) },
    getInlineSchema(type) { return this.schemas.get(type) },
  }
  const input = {
    id: 'a', type: 'note', dataVersion: 2, data: { text: '{{entry}}' },
    inline: { entry: { type: 'tag', dataVersion: 1, data: { value: 42 } } },
  }
  const decoded = decodeCurrentDocument({ version: '2.0.0', blocks: [input] }, registry)
  assert.deepEqual(decoded.blocks[0].inline.entry.data, { value: '42' })
})

test('a widget registered after capture must match its current version before decoding', () => {
  const registry = new Map()
  const lookup = type => registry.get(type)
  const map = snapshotCurrentInlineMap({
    entry: { type: 'tag', dataVersion: 1, data: { value: 'old' } },
  }, lookup)
  registry.set('tag', { currentVersion: 2, decode: input => input })
  assert.throws(() => decodeSnapshottedInlineMap(map, lookup), error => {
    assert.deepEqual(documentValidationIssue(error), {
      reason: 'unsupported-data-version', inlineId: 'entry', type: 'tag',
    })
    return error instanceof RangeError
  })
})

test('known and unknown inline widgets use the same exact current boundary', () => {
  const input = {
    known: { type: 'mention', dataVersion: 1, data: { value: 7 } },
    opaque: { type: 'future-inline', dataVersion: 4, data: { value: 8 } },
  }
  const resolvers = { getInlineSchema: type => type === 'mention' ? currentV1 : undefined }
  assert.deepEqual(decodeCurrentInlineMap(input, resolvers), {
    known: { type: 'mention', dataVersion: 1, data: { value: '7' } },
    opaque: { type: 'future-inline', dataVersion: 4, data: { value: 8 } },
  })

  for (const widget of Object.values(input)) {
    assert.throws(
      () => decodeCurrentInlineMap({ entry: { ...widget, unexpected: true } }, resolvers),
      { name: 'TypeError', message: /unsupported field "unexpected"/ },
    )
    const { type, data } = widget
    assert.throws(
      () => decodeCurrentInlineMap({ entry: { type, data } }, resolvers),
      { name: 'TypeError', message: /dataVersion is required/ },
    )
  }
  assert.throws(
    () => decodeCurrentInlineMap({
      known: { type: 'mention', dataVersion: 2, data: { value: 'old' } },
    }, resolvers),
    /Unsupported inline widget "mention" data version 2/,
  )
})

test('unsupported envelope fields and late invalid records are rejected before a decoded document is returned', () => {
  assert.throws(
    () => decodeCurrentDocument({ version: '2.0.0', blocks: [], legacy: true }),
    /unsupported field "legacy"/,
  )

  let calls = 0
  const schema = {
    ...currentV2,
    decode(input) {
      calls++
      if (input.data.bad) throw new TypeError('bad data')
      return currentV2.decode(input)
    },
  }
  assert.throws(
    () => decodeCurrentDocument({
      version: '2.0.0',
      blocks: [
        { id: 'a', type: 'known', dataVersion: 2, data: { text: 'A' } },
        { id: 'b', type: 'known', dataVersion: 2, data: { bad: true } },
      ],
    }, { getBlockSchema: () => schema }),
    /bad data/,
  )
  assert.equal(calls, 2)
})

test('document boundary observes top-level and block accessors once', () => {
  const reads = { version: 0, blocks: 0, data: 0 }
  const block = {
    id: 'a',
    type: 'known',
    dataVersion: 2,
    get data() { reads.data++; return { text: 'A' } },
  }
  const document = {
    get version() { reads.version++; return '2.0.0' },
    get blocks() { reads.blocks++; return [block] },
  }
  const snapshot = snapshotCurrentDocumentEnvelope(document)
  assert.equal(snapshot.blocks[0].data.text, 'A')
  assert.deepEqual(reads, { version: 1, blocks: 1, data: 1 })
})

test('document snapshot keeps the block count captured before reading entries', () => {
  const first = { id: 'first', type: 'custom', dataVersion: 1, data: {} }
  const added = { ...first, id: 'added' }
  const source = [first]
  let lengthReads = 0
  const blocks = new Proxy(source, {
    get(target, key, receiver) {
      if (key === 'length') lengthReads++
      if (key === '0') target.push(added)
      return Reflect.get(target, key, receiver)
    },
  })

  const snapshot = snapshotCurrentDocumentEnvelope({ version: '2.0.0', blocks })
  assert.deepEqual(snapshot.blocks, [first])
  assert.equal(lengthReads, 1)
})

test('document snapshot rejects a block that disappears during capture', () => {
  const first = { id: 'first', type: 'custom', dataVersion: 1, data: {} }
  const blocks = [first, { ...first, id: 'removed' }]
  Object.defineProperty(blocks, '0', {
    get() { blocks.length = 1; return first },
  })

  assert.throws(() => snapshotCurrentDocumentEnvelope({ version: '2.0.0', blocks }), /dense array/)
})

test('document, block and inline envelopes each enumerate their keys once', () => {
  const keyReads = []
  function observeKeys(label, source) {
    return new Proxy(source, {
      ownKeys(target) { keyReads.push(label); return Reflect.ownKeys(target) },
    })
  }
  const widget = observeKeys('widget', { type: 'mention', dataVersion: 1, data: { value: 'A' } })
  const inline = observeKeys('inline map', { mention: widget })
  const block = observeKeys('block', { id: 'a', type: 'custom', dataVersion: 1, data: {}, inline })
  const document = observeKeys('document', { version: '2.0.0', blocks: [block] })

  const snapshot = decodeCurrentDocument(document)
  assert.equal(snapshot.blocks[0].inline.mention.data.value, 'A')
  assert.deepEqual(keyReads, ['document', 'block', 'inline map', 'widget'])
})

test('unsupported document field getter is never executed before rejection', () => {
  let reads = 0
  const input = {
    version: '2.0.0',
    blocks: [],
    get unsupportedDocumentField() {
      reads++
      throw new Error('unexpected document getter executed')
    },
  }
  assert.throws(() => snapshotCurrentDocumentEnvelope(input), /unsupported field "unsupportedDocumentField"/)
  assert.equal(reads, 0)
})

test('unsupported document version rejects before reading its block payload getter', () => {
  let reads = 0
  const input = {
    version: '1.0.0',
    get blocks() {
      reads++
      throw new Error('wrong-version document payload was read')
    },
  }
  assert.throws(() => snapshotCurrentDocumentEnvelope(input), error => {
    assert.match(error.message, /Unsupported document version/)
    assert.equal(documentValidationIssue(error)?.reason, 'unsupported-document-version')
    return true
  })
  assert.equal(reads, 0)
})

test('unsupported document versions are rejected before resolving a block snapshot callback', () => {
  const options = { get snapshotBlock() { throw new Error('unexpected snapshot lookup') } }
  assert.throws(() => snapshotCurrentDocumentEnvelope({ version: '1.0.0', blocks: [] }, options), RangeError)
})

test('unsupported block metadata getters are not executed before shape rejection', () => {
  let reads = 0
  const input = {
    id: 'a',
    type: 'custom',
    dataVersion: 1,
    data: { value: 'ok' },
    get legacyField() {
      reads++
      throw new Error('unexpected block getter executed')
    },
  }
  assert.throws(() => decodeCurrentBlock(input), /unsupported field "legacyField"/)
  assert.equal(reads, 0)
})

test('invalid block identity rejects before inspecting unrelated payload getters', () => {
  let reads = 0
  const input = {
    id: '',
    type: 'custom',
    dataVersion: 1,
    get data() {
      reads++
      throw new Error('invalid block payload getter should not run')
    },
  }
  assert.throws(() => decodeCurrentBlock(input), /id must be a non-empty string/)
  assert.equal(reads, 0)
})

test('unsupported inline envelope fields are rejected without reading their getters', () => {
  let reads = 0
  const input = {
    mention: {
      type: 'mention', dataVersion: 1, data: { value: 'Valid' },
      get unsupportedField() {
        reads++
        throw new Error('unsupported inline metadata getter executed')
      },
    },
  }
  assert.throws(
    () => decodeCurrentInlineMap(input, { getInlineSchema: () => currentV1 }),
    /unsupported field "unsupportedField"/,
  )
  assert.equal(reads, 0, 'rejected inline metadata executed extension getter')
})

test('a known version mismatch takes precedence over a throwing block data getter', () => {
  const block = {
    id: 'a', type: 'known', dataVersion: 1,
    get data() { throw new Error('unsupported data was read') },
  }
  const resolvers = { getBlockSchema: () => currentV2 }
  for (const decode of [
    () => decodeCurrentBlock(block, resolvers),
    () => decodeCurrentDocument({ version: '2.0.0', blocks: [block] }, resolvers),
  ]) {
    assert.throws(decode, error => {
      assert.deepEqual(documentValidationIssue(error), {
        reason: 'unsupported-data-version', blockId: 'a', type: 'known',
      })
      return error instanceof RangeError
    })
  }
})

test('known block version is rejected before traversing getter-backed block payload', () => {
  let reads = 0
  const input = {
    id: 'block', type: 'known', dataVersion: 99,
    data: {
      get hidden() {
        reads++
        throw new Error('incorrectly inspected rejected block data')
      },
    },
  }
  assert.throws(() => decodeCurrentBlock(input, {
    getBlockSchema: () => currentV2,
  }), error => {
    assert.match(error.message, /Unsupported block "known" data version 99/)
    assert.deepEqual(documentValidationIssue(error), {
      reason: 'unsupported-data-version', blockId: 'block', type: 'known',
    })
    return true
  })
  assert.equal(reads, 0, 'wrong-version block traversed its private payload')
})

test('known inline widget version is rejected before inspecting getter-backed inline payload', () => {
  let reads = 0
  const input = {
    mention: {
      type: 'mention', dataVersion: 99,
      data: {
        get hidden() {
          reads++
          throw new Error('incorrectly inspected rejected inline payload')
        },
      },
    },
  }
  assert.throws(() => decodeCurrentInlineMap(input, {
    getInlineSchema: () => currentV1,
  }), error => {
    assert.match(error.message, /Unsupported inline widget "mention" data version 99/)
    assert.deepEqual(documentValidationIssue(error), {
      reason: 'unsupported-data-version', inlineId: 'mention', type: 'mention',
    })
    return true
  })
  assert.equal(reads, 0, 'wrong-version inline widget traversed its private payload')
})

test('first invalid inline occurrence rejects without reading any later occurrence getters', () => {
  let reads = 0
  const input = {
    first: { type: 'mention', dataVersion: 99, data: {} },
    get second() {
      reads++
      throw new Error('later inline entry was read before first failure')
    },
  }
  assert.throws(() => decodeCurrentInlineMap(input, {
    getInlineSchema: () => currentV1,
  }), /Unsupported inline widget "mention" data version 99/)
  assert.equal(reads, 0, 'decoder eagerly cloned unrelated following inline entries')
})

test('inline occurrence metadata is captured once and detached from its original data', () => {
  const reads = { type: 0, dataVersion: 0, data: 0 }
  const original = { value: 'Initial' }
  const input = {
    mention: {
      get type() { reads.type++; return 'mention' },
      get dataVersion() { reads.dataVersion++; return 1 },
      get data() { reads.data++; return original },
    },
  }
  const decoded = decodeCurrentInlineMap(input, { getInlineSchema: () => currentV1 })
  assert.deepEqual(decoded, {
    mention: { type: 'mention', dataVersion: 1, data: { value: 'Initial' } },
  })
  assert.deepEqual(reads, { type: 1, dataVersion: 1, data: 1 })
  original.value = 'Mutated'
  assert.equal(decoded.mention.data.value, 'Initial')
})

test('inline map still rejects an enumerable symbol key without reading its getter', () => {
  let reads = 0
  const input = { mention: { type: 'mention', dataVersion: 1, data: { value: 'A' } } }
  Object.defineProperty(input, Symbol('hidden'), {
    enumerable: true,
    get() {
      reads++
      throw new Error('symbol getter must not execute')
    },
  })
  assert.throws(() => decodeCurrentInlineMap(input), /symbol key/)
  assert.equal(reads, 0)
})

test('shallow document envelope rejects enumerable symbol metadata without evaluating its getter', () => {
  let reads = 0
  const input = { version: '2.0.0', blocks: [] }
  Object.defineProperty(input, Symbol('extra'), {
    enumerable: true,
    get() {
      reads++
      throw new Error('document symbol getter must not execute')
    },
  })
  assert.throws(() => snapshotCurrentDocumentEnvelope(input), /symbol key/)
  assert.equal(reads, 0)
})

test('shallow block envelope rejects enumerable symbol metadata without evaluating its getter', () => {
  let reads = 0
  const input = { id: 'a', type: 'opaque', dataVersion: 7, data: { value: 'kept' } }
  Object.defineProperty(input, Symbol('extra'), {
    enumerable: true,
    get() {
      reads++
      throw new Error('block symbol getter must not execute')
    },
  })
  assert.throws(() => decodeCurrentBlock(input), /symbol key/)
  assert.equal(reads, 0)
})

test('block decoder defers nested inline payload cloning until its version is accepted', () => {
  let reads = 0
  const input = {
    id: 'a', type: 'known', dataVersion: 2, data: { text: 'valid' },
    inline: {
      mention: {
        type: 'mention',
        dataVersion: 99,
        data: {
          get secret() {
            reads++
            throw new Error('inline payload was inspected too early')
          },
        },
      },
    },
  }
  assert.throws(() => decodeCurrentBlock(input, {
    getBlockSchema: () => currentV2,
    getInlineSchema: () => currentV1,
  }), error => {
    assert.match(error.message, /Unsupported inline widget "mention" data version 99/)
    assert.deepEqual(documentValidationIssue(error), {
      reason: 'unsupported-data-version', blockId: 'a', inlineId: 'mention', type: 'mention',
    })
    return true
  })
  assert.equal(reads, 0)
})

test('document block count must be a native array length before any block payload is observed', () => {
  for (const length of [-1, NaN, 0.5, Infinity, '0', 0x100000000]) {
    const blocks = new Proxy([], {
      get(target, key, receiver) {
        return key === 'length' ? length : Reflect.get(target, key, receiver)
      },
      getOwnPropertyDescriptor() { throw new Error('block index inspected before length validation') },
    })
    assert.throws(() => decodeCurrentDocument({ version: '2.0.0', blocks }), error => {
      assert.match(error.message, /valid array length/)
      assert.equal(documentValidationIssue(error)?.reason, 'invalid-input')
      return true
    })
  }
})

test('block and inline payloads share the same complete block nesting budget', () => {
  const nested = count => {
    let value = 'leaf'
    for (let i = 0; i < count; i++) value = { child: value }
    return value
  }
  const record = { id: 'opaque', type: 'opaque', dataVersion: 1, data: nested(255) }
  assert.doesNotThrow(() => decodeCurrentBlock(record))
  assert.throws(() => decodeCurrentBlock({ ...record, data: nested(256) }), /maximum JSON nesting depth/)
  const widget = count => ({
    ...record, data: {},
    inline: { widget: { type: 'unknown', dataVersion: 1, data: nested(count) } },
  })
  assert.doesNotThrow(() => decodeCurrentBlock(widget(253)))
  assert.throws(() => decodeCurrentBlock(widget(254)), /maximum JSON nesting depth/)
})

test('schema-generated over-depth data is rejected before projection', () => {
  let data = {}
  for (let i = 0; i < 255; i++) data = { child: data }
  const schema = { currentVersion: 1, decode: () => ({ dataVersion: 1, data }) }
  const block = { id: 'known', type: 'known', dataVersion: 1, data: {} }
  assert.throws(() => decodeCurrentBlock(block, { getBlockSchema: () => schema }), error => {
    assert.match(error.message, /maximum JSON nesting depth/)
    assert.equal(documentValidationIssue(error)?.reason, 'invalid-data')
    return true
  })
})

for (const target of ['block', 'inline']) {
  function assertDecoderRejected(schema) {
    const block = {
      id: 'a', type: 'text', dataVersion: 1, data: {},
      inline: { x: { type: 'mention', dataVersion: 1, data: {} } },
    }
    const resolvers = target === 'block'
      ? { getBlockSchema: () => schema }
      : { getInlineSchema: () => schema }
    assert.throws(() => decodeCurrentDocument({ version: '2.0.0', blocks: [block] }, resolvers), error => {
      assert.deepEqual(documentValidationIssue(error), target === 'block'
        ? { reason: 'invalid-data', blockId: 'a', type: 'text' }
        : { reason: 'invalid-data', blockId: 'a', type: 'mention', inlineId: 'x' })
      return error instanceof TypeError
    })
  }

  test(`document decoding contains a rejected asynchronous ${target} schema lookup`, async () => {
    const lookup = async () => { throw new Error('Rejected asynchronous lookup') }
    const block = {
      id: 'a', type: 'text', dataVersion: 1, data: {},
      inline: { x: { type: 'mention', dataVersion: 1, data: {} } },
    }
    const resolvers = target === 'block' ? { getBlockSchema: lookup } : { getInlineSchema: lookup }
    assert.throws(() => decodeCurrentDocument({ version: '2.0.0', blocks: [block] }, resolvers), TypeError)
    await new Promise(resolve => setImmediate(resolve))
  })

  test(`document decoding contains a rejected asynchronous ${target} schema result`, async () => {
    assertDecoderRejected({
      currentVersion: 1,
      async decode() { throw new Error('Rejected asynchronous decoder') },
    })
    // A synchronous refusal must also consume the decoder's later rejection.
    await new Promise(resolve => setImmediate(resolve))
  })

  test(`${target} decoding rejects an array carrying schema result properties`, () => {
    assertDecoderRejected({
      currentVersion: 1,
      decode: () => Object.assign([], { dataVersion: 1, data: {} }),
    })
  })

  test(`${target} decoding cannot change the admitted document data version`, () => {
    assertDecoderRejected({
      currentVersion: 1,
      decode({ data }) {
        this.currentVersion = 2
        return { dataVersion: 2, data }
      },
    })
  })
}

test('document envelope capture cannot publish a Promise instead of a block', () => {
  const block = { id: 'a', type: 'text', dataVersion: 1, data: {} }
  assert.throws(() => snapshotCurrentDocumentEnvelope({ version: '2.0.0', blocks: [block] }, {
    async snapshotBlock() { return block },
  }), /must complete synchronously/)
})
