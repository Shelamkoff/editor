import test from 'node:test'
import assert from 'node:assert/strict'
import { prepareCurrentDocument, prepareNewDocument } from './DocumentIngestion.js'
import { documentValidationIssue } from '../shared/documentValidationIssue.js'
import { createVersionedDataSchema } from '../shared/versionedDataSchema.js'

function harness(normalizeData, normalizeTunes = value => value) {
  const definition = {
    type: 'custom',
    schema: {
      currentVersion: 1,
      decode(input) { return { dataVersion: 1, data: input.data } },
    },
  }
  return {
    defaultBlockType: 'custom',
    getBlockDefinition: type => type === 'custom' ? definition : undefined,
    getInlineDefinition: () => undefined,
    normalizeData: (_definition, value) => ({ dataVersion: 1, data: normalizeData(value) }),
    normalizeTunes,
    createBlockId: () => 'new',
    assembleRecord: () => { throw new Error('No new block should be assembled') },
  }
}

const base = () => ({
  version: '2.0.0',
  blocks: [{
    id: 'a', type: 'custom', dataVersion: 1, revision: 'producer-revision',
    data: { nested: { first: 1, second: 2 }, list: [{ a: 1, b: 2 }] },
    tunes: { first: true, second: false },
  }],
})

test('canonical document ingestion retains revision for semantic JSON object reordering', () => {
  const document = base()
  const services = harness(data => ({
    list: data.list.map(item => ({ b: item.b, a: item.a })),
    nested: { second: data.nested.second, first: data.nested.first },
  }), tunes => ({ second: tunes.second, first: tunes.first }))
  const result = prepareCurrentDocument(document, services)
  assert.equal(result.blocks[0].revision, 'producer-revision',
    'normalization reordered JSON object keys and invalidated a semantically identical revision')
  assert.deepEqual(result.blocks[0].data, {
    list: [{ b: 2, a: 1 }],
    nested: { second: 2, first: 1 },
  })
})

test('canonical document ingestion invalidates revisions for meaningful nested edits', () => {
  const document = base()
  const services = harness(data => ({
    ...data,
    nested: { ...data.nested, second: 9 },
  }))
  const result = prepareCurrentDocument(document, services)
  assert.equal(Object.hasOwn(result.blocks[0], 'revision'), false)
})

test('canonical document ingestion invalidates revisions when an array is reordered', () => {
  const document = base()
  document.blocks[0].data.list.push({ a: 3, b: 4 })
  const services = harness(data => ({
    ...data,
    list: [...data.list].reverse(),
  }))
  const result = prepareCurrentDocument(document, services)
  assert.equal(Object.hasOwn(result.blocks[0], 'revision'), false)
})


test('document ingestion rejects an async text normalizer even when the block mapper ignores its result', () => {
  const schema = createVersionedDataSchema({
    currentVersion: 1,
    createDefault: () => ({ text: '' }),
    normalize: data => ({ text: data.text }),
    mapRichText(data, transform) {
      transform(data.text, 'text')
    },
  })
  const definition = { type: 'custom', schema }
  const services = {
    getBlockDefinition: type => type === 'custom' ? definition : undefined,
    getInlineDefinition: () => undefined,
    normalizeData: (_definition, data) => schema.encode(
      schema.mapRichText(data, () => Promise.resolve('<b>late</b>')),
    ),
    normalizeTunes: value => value,
  }
  const document = {
    version: '2.0.0',
    blocks: [{ id: 'a', type: 'custom', dataVersion: 1, data: { text: 'Original' } }],
  }
  assert.throws(() => prepareCurrentDocument(document, services), /must complete synchronously/)
})


test('current ingestion preserves inert blocks and orphan sidecars while normalizing registered tunes', () => {
  const input = base()
  input.blocks[0].inline = { orphan: { type: 'future-inline', dataVersion: 7, data: { labels: ['Keep'] } } }
  input.blocks.push({ id: 'unknown', type: 'future-block', dataVersion: 9, revision: 23,
    data: { labels: ['Inert'] }, tunes: { custom: ['Keep'] },
    inline: { unloaded: { type: 'future-inline', dataVersion: 8, data: { labels: ['Opaque'] } } } })
  const before = structuredClone(input)
  const seen = []
  const services = harness(data => data, tunes => {
    seen.push(structuredClone(tunes))
    return undefined
  })
  const actual = prepareCurrentDocument(input, services)
  const normalized = structuredClone(before.blocks[0])
  delete normalized.tunes
  delete normalized.revision
  assert.deepEqual(actual, { version: '2.0.0', blocks: [normalized, before.blocks[1]] })
  assert.deepEqual(seen, [before.blocks[0].tunes])
  actual.blocks[0].inline.orphan.data.labels.push('Consumer edit')
  actual.blocks[1].data.labels[0] = 'Consumer edit'
  actual.blocks[1].tunes.custom.push('Consumer tune')
  actual.blocks[1].inline.unloaded.data.labels[0] = 'Consumer widget edit'
  assert.deepEqual(input, before)
})

test('meaningfully changed tunes retire only the affected producer revision', () => {
  const input = base()
  input.blocks.push({ ...structuredClone(input.blocks[0]), id: 'sibling' })
  input.blocks[0].tunes.marker = 'normalize'
  const services = harness(data => data, tunes => tunes.marker ? { ...tunes, first: false } : tunes)
  const expected = structuredClone(input)
  delete expected.blocks[0].revision
  expected.blocks[0].tunes.first = false
  assert.deepEqual(prepareCurrentDocument(input, services), expected)
})

test('empty current documents and new documents use the same registered default assembly', () => {
  const calls = []
  const services = harness(value => value)
  const definition = services.getBlockDefinition('custom')
  let serial = 0
  definition.schema.createDefault = () => ({ text: 'Default', labels: ['Initial'] })
  services.createBlockId = type => { calls.push(type); return `new-${++serial}` }
  services.assembleRecord = (id, type, owner, data) => {
    assert.equal(owner, definition)
    return { id, type, dataVersion: 1, data }
  }
  const first = prepareNewDocument(services)
  const second = prepareCurrentDocument({ version: '2.0.0', blocks: [] }, services)
  const expected = id => ({ version: '2.0.0', blocks: [{ id, type: 'custom', dataVersion: 1,
    data: { text: 'Default', labels: ['Initial'] } }] })
  assert.deepEqual(first, expected('new-1'))
  assert.deepEqual(second, expected('new-2'))
  first.blocks[0].data.labels.push('Local edit')
  assert.deepEqual(second, expected('new-2'))
  assert.deepEqual(calls, ['custom', 'custom'])
})

test('document preparation classifies schema failures without misclassifying allocator failures', () => {
  const failure = new Error('Rejected default payload')
  const services = harness(value => value)
  const definition = services.getBlockDefinition('custom')
  definition.schema.createDefault = () => ({ text: 'Default' })
  const assertFailure = (operation, error, issue) => {
    assert.throws(operation, thrown => {
      assert.equal(thrown, error)
      assert.deepEqual(documentValidationIssue(thrown), issue)
      return true
    })
  }
  services.createBlockId = () => { throw failure }
  assertFailure(() => prepareNewDocument(services), failure, undefined)
  services.createBlockId = () => 'new'
  const defaultFailure = new Error('Rejected default data')
  definition.schema.createDefault = () => { throw defaultFailure }
  assertFailure(() => prepareNewDocument(services), defaultFailure, { reason: 'invalid-data', type: 'custom' })
  definition.schema.createDefault = () => ({ text: 'Default' })
  const assemblyFailure = new Error('Rejected default record')
  services.assembleRecord = () => { throw assemblyFailure }
  assertFailure(() => prepareNewDocument(services), assemblyFailure, { reason: 'invalid-data', type: 'custom' })
  const normalizationError = new Error('Rejected registered payload')
  services.normalizeData = () => { throw normalizationError }
  assertFailure(() => prepareCurrentDocument(base(), services), normalizationError,
    { reason: 'invalid-data', blockId: 'a', type: 'custom' })
  const missing = { ...services, defaultBlockType: 'unloaded' }
  assert.throws(() => prepareNewDocument(missing), /Unknown default block type: unloaded/)
})
