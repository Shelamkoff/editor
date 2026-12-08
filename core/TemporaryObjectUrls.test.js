import test from 'node:test'
import assert from 'node:assert/strict'
import { TemporaryObjectUrls } from './TemporaryObjectUrls.js'
import { DocumentRuntime } from './DocumentRuntime.js'

const url = 'blob:https://example.test/temporary'
const other = 'blob:https://example.test/other'
const definition = {
  type: 'paragraph',
  schema: {
    currentVersion: 1,
    createDefault: () => ({ text: '' }),
    encode: data => ({ dataVersion: 1, data }),
    decode: input => input,
    mapRichText: data => ({ ...data }),
  },
}
const registry = {
  defaultBlockType: 'paragraph',
  blockTypes: ['paragraph'],
  hasBlock: type => type === 'paragraph',
  getBlockDefinition: type => type === 'paragraph' ? definition : undefined,
  getInlineDefinition: () => undefined,
}
const block = (id, text) => ({ id, type: 'paragraph', dataVersion: 1, data: { text } })

function fixture(options = {}) {
  const revoked = []
  let runtime
  const pool = new TemporaryObjectUrls({ retains: value => runtime.retainsObjectURL(value) })
  runtime = new DocumentRuntime({
    registry, data: { version: '2.0.0', blocks: [block('a', 'initial'), block('b', 'sibling')] },
    history: { maxStack: 1 }, onCommit: () => pool.scheduleSweep(), ...options,
  })
  const owner = { revokeObjectURL: value => revoked.push(value) }
  const edit = (id, text) => runtime.update(id, () => ({ data: { text } }))
  return { runtime, pool, owner, revoked, edit,
    destroy() { runtime.destroy(); pool.destroy() } }
}

test('accepted resources survive Undo and Redo, then release when both live and history references expire', async () => {
  const f = fixture()
  try {
    f.edit('a', url)
    f.pool.adopt(url, f.owner)
    await Promise.resolve()
    assert.deepEqual(f.revoked, [])
    f.runtime.undo()
    await Promise.resolve()
    assert.deepEqual(f.revoked, [])
    f.runtime.redo()
    f.edit('b', url)
    f.edit('a', 'removed')
    await Promise.resolve()
    assert.deepEqual(f.revoked, [])
    f.edit('b', 'removed')
    await Promise.resolve()
    assert.deepEqual(f.revoked, [], 'latest history still contains the resource')
    f.edit('a', 'evict history')
    assert.deepEqual(f.revoked, [], 'release must not run inside the commit')
    await Promise.resolve()
    assert.deepEqual(f.revoked, [url])
  } finally { f.destroy() }
  assert.deepEqual(f.revoked, [url])
})

test('branching after Undo releases the discarded redo reference without touching current resources', async () => {
  const f = fixture()
  try {
    f.edit('a', url)
    f.pool.adopt(url, f.owner)
    f.runtime.undo()
    f.edit('b', other)
    f.pool.adopt(other, f.owner)
    await Promise.resolve()
    assert.deepEqual(f.revoked, [url])
  } finally { f.destroy() }
  assert.deepEqual(f.revoked, [url, other])
})

test('an accepted no-op resource is reclaimed, and failure or reentry during release does not strand others', async () => {
  const revoked = []
  let pool
  pool = new TemporaryObjectUrls({ retains: () => false, onError() { throw new Error('diagnostics failed') } })
  const owner = { revokeObjectURL(value) {
    revoked.push(value)
    if (value === url) { pool.destroy(); throw new Error('release failed') }
  } }
  pool.adopt(url, owner)
  pool.adopt(other, owner)
  await Promise.resolve()
  pool.destroy()
  assert.deepEqual(revoked, [url, other])
})

test('failed reachability checks retain resources conservatively until disposal', async () => {
  const revoked = []
  const pool = new TemporaryObjectUrls({ retains() { throw new Error('unavailable') } })
  pool.adopt(url, { revokeObjectURL: value => revoked.push(value) })
  await Promise.resolve()
  assert.deepEqual(revoked, [])
  pool.destroy()
  assert.deepEqual(revoked, [url])
})


test('a native Blob remains readable through a case-variant reference after history eviction', async () => {
  const f = fixture()
  const native = URL.createObjectURL(new Blob(['retained']))
  try {
    f.edit('a', native)
    f.pool.adopt(native, URL)
    const alias = native.replace('blob:', 'BLOB:') + '#preview'
    f.edit('a', alias)
    f.edit('b', 'evict original spelling')
    await Promise.resolve()
    assert.equal(await (await fetch(alias)).text(), 'retained')
    f.edit('a', 'removed')
    f.edit('b', 'evict alias')
    await Promise.resolve()
    await assert.rejects(fetch(native))
  } finally { f.destroy(); URL.revokeObjectURL(native) }
})

test('an HTML-encoded reference retains the native Blob after eviction of its literal spelling', async () => {
  const f = fixture()
  const native = URL.createObjectURL(new Blob(['retained in HTML']))
  try {
    f.edit('a', native)
    f.pool.adopt(native, URL)
    const alias = native.replace('blob:', 'b&#108;ob&colon;')
    f.edit('a', '<a href="' + alias + '">Open</a>')
    f.edit('b', 'evict original spelling')
    await Promise.resolve()
    assert.equal(await (await fetch(native)).text(), 'retained in HTML')
    f.runtime.undo()
    f.runtime.redo()
    await Promise.resolve()
    assert.equal(await (await fetch(native)).text(), 'retained in HTML')
    f.edit('a', 'removed')
    f.edit('b', 'evict HTML reference')
    await Promise.resolve()
    await assert.rejects(fetch(native))
  } finally { f.destroy(); URL.revokeObjectURL(native) }
})
