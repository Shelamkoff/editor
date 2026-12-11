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
    assert.equal(f.runtime.undo(), true)
    assert.equal(f.runtime.get('a').data.text, 'initial')
    await Promise.resolve()
    assert.deepEqual(f.revoked, [])
    assert.equal(f.runtime.redo(), true)
    assert.equal(f.runtime.get('a').data.text, url)
    await Promise.resolve()
    assert.deepEqual(f.revoked, [])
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
    assert.equal(f.runtime.undo(), true)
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
  assert.deepEqual(revoked, [url, other])
  pool.destroy()
  assert.deepEqual(revoked, [url, other])
})

test('failed reachability checks retain resources conservatively until disposal', async () => {
  const revoked = []
  const failure = new Error('unavailable')
  const reported = []
  const pool = new TemporaryObjectUrls({
    retains() { throw failure },
    onError: error => reported.push(error),
  })
  pool.adopt(url, { revokeObjectURL: value => revoked.push(value) })
  await Promise.resolve()
  assert.deepEqual(reported, [failure])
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
    const html = '<a href="' + alias + '">Open</a>'
    f.edit('a', html)
    f.edit('b', 'evict original spelling')
    await Promise.resolve()
    assert.equal(await (await fetch(native)).text(), 'retained in HTML')

    f.edit('a', 'removed')
    assert.equal(f.runtime.undo(), true)
    assert.equal(f.runtime.get('a').data.text, html)
    await Promise.resolve()
    assert.equal(await (await fetch(native)).text(), 'retained in HTML')

    assert.equal(f.runtime.redo(), true)
    assert.equal(f.runtime.get('a').data.text, 'removed')
    await Promise.resolve()
    assert.equal(await (await fetch(native)).text(), 'retained in HTML')
    f.edit('b', 'evict HTML reference')
    await Promise.resolve()
    await assert.rejects(fetch(native))
  } finally { f.destroy(); URL.revokeObjectURL(native) }
})

test('repeated adoption retains the original owner and waits for an explicit negative reachability result', async t => {
  const native = URL.createObjectURL(new Blob(['owned by original realm']))
  const revoked = [], checked = []
  let retained
  const pool = new TemporaryObjectUrls({ retains(value) { checked.push(value); return retained } })
  t.after(() => { pool.destroy(); URL.revokeObjectURL(native) })
  const original = { revokeObjectURL(value) { revoked.push({ owner: this, value }); URL.revokeObjectURL(value) } }
  const duplicate = { revokeObjectURL(value) { revoked.push({ owner: this, value }) } }
  pool.adopt(native, original)
  pool.adopt(native, duplicate)
  await Promise.resolve()
  assert.deepEqual(checked, [native])
  assert.deepEqual(revoked, [])
  assert.equal(await (await fetch(native)).text(), 'owned by original realm')
  retained = false
  pool.scheduleSweep()
  await Promise.resolve()
  assert.deepEqual(revoked, [{ owner: original, value: native }])
  await assert.rejects(fetch(native))
  pool.destroy()
  assert.equal(revoked.length, 1)
})

test('a reentrant handoff during release belongs to a successor sweep and late adoption is reclaimed after destruction', async t => {
  const released = [], inspected = []
  const late = 'blob:https://example.test/late'
  const pool = new TemporaryObjectUrls({ retains(value) { inspected.push(value); return false } })
  t.after(() => pool.destroy())
  const owner = { revokeObjectURL(value) {
    released.push(value)
    if (value === url) pool.adopt(other, owner)
  } }
  pool.adopt(url, owner)
  await Promise.resolve()
  assert.deepEqual(inspected, [url])
  assert.deepEqual(released, [url])
  await Promise.resolve()
  assert.deepEqual(inspected, [url, other])
  assert.deepEqual(released, [url, other])
  pool.destroy()
  pool.adopt(late, owner)
  assert.deepEqual(released, [url, other, late])
  await Promise.resolve()
  assert.deepEqual(inspected, [url, other])
  assert.deepEqual(released, [url, other, late])
})

test('unavailable reachability and a failing revocation do not prevent releasing unrelated resources', async t => {
  const failure = new Error('Reachability unavailable'), releaseFailure = new Error('Release unavailable')
  const third = 'blob:https://example.test/third'
  const inspected = [], released = [], observed = []
  const pool = new TemporaryObjectUrls({ retains(value) {
    inspected.push(value)
    if (value === url) throw failure
    return false
  }, onError(error) { observed.push(error); throw new Error('Observer failed') } })
  t.after(() => pool.destroy())
  const owner = { revokeObjectURL(value) {
    released.push(value)
    if (value === other) throw releaseFailure
  } }
  for (const value of [url, other, third]) pool.adopt(value, owner)
  await Promise.resolve()
  assert.deepEqual(inspected, [url, other, third])
  assert.deepEqual(released, [other, third])
  assert.deepEqual(observed, [failure, releaseFailure])
  pool.destroy()
  assert.deepEqual(released, [other, third, url])
  assert.deepEqual(observed, [failure, releaseFailure])
})
