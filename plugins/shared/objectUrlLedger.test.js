import test from 'node:test'
import assert from 'node:assert/strict'
import { createObjectUrlLedger } from './objectUrlLedger.js'

test('object URL cleanup uses each exact acquisition realm and rejects late allocations', () => {
  const ledger = createObjectUrlLedger()
  const released = []
  const a = { createObjectURL: () => 'blob:a', revokeObjectURL: url => released.push(['a', url]) }
  const b = { createObjectURL: () => 'blob:b', revokeObjectURL: url => released.push(['b', url]) }
  const file = new Blob(['content'])
  assert.equal(ledger.create(a, file), 'blob:a')
  assert.equal(ledger.create(b, file), 'blob:b')
  ledger.release('blob:a')
  ledger.release('blob:a')
  ledger.destroy()
  ledger.destroy()
  assert.equal(ledger.create(a, file), '')
  assert.deepEqual(released, [['a', 'blob:a'], ['b', 'blob:b']])
})

test('reentrant URL acquisition after ledger destruction immediately releases the orphan', () => {
  const ledger = createObjectUrlLedger()
  const released = []
  const owner = {
    createObjectURL() { ledger.destroy(); return 'blob:late' },
    revokeObjectURL(url) { released.push(url); ledger.destroy() },
  }
  assert.equal(ledger.create(owner, new Blob()), '')
  assert.deepEqual(released, ['blob:late'])
})

for (const retireDuringHandoff of [false, true]) {
  test(`a rejected ownership handoff ${retireDuringHandoff ? 'during runtime retirement releases' : 'retains'} the exact provisional resource`, async () => {
    const acquired = [], released = [], attempted = []
    const file = new Blob(['Authored media'], { type: 'text/plain' })
    const owner = {
      createObjectURL(value) { acquired.push(value); return URL.createObjectURL(value) },
      revokeObjectURL(url) { released.push(url); URL.revokeObjectURL(url) },
    }
    const ledger = createObjectUrlLedger((url, realm) => {
      attempted.push([url, realm])
      if (retireDuringHandoff) ledger.destroy()
      throw new Error('Ownership rejected before acceptance')
    })
    const url = ledger.create(owner, file)
    try {
      assert.equal(acquired.length, 1)
      assert.equal(acquired[0], file, 'the allocated URL must belong to the authored file')
      assert.equal(await (await fetch(url)).text(), 'Authored media')
      ledger.commit(url)
      assert.equal(attempted.length, 1)
      assert.equal(attempted[0][0], url)
      assert.equal(attempted[0][1], owner)
      if (retireDuringHandoff) {
        assert.deepEqual(released, [url])
        await assert.rejects(fetch(url), TypeError)
      } else {
        assert.deepEqual(released, [], 'rejected transfer must not invalidate committed media')
        assert.equal(await (await fetch(url)).text(), 'Authored media')
      }
      ledger.destroy()
      ledger.destroy()
      ledger.release(url)
      assert.deepEqual(released, [url], 'the resource must be released once by its actual owner')
      await assert.rejects(fetch(url), TypeError)
    } finally {
      ledger.destroy()
      URL.revokeObjectURL(url)
    }
  })
}

test('a duplicate URL from another provider cannot replace the original cleanup owner', () => {
  const ledger = createObjectUrlLedger()
  const released = []
  const a = { createObjectURL: () => 'blob:shared', revokeObjectURL: url => released.push(['original', url]) }
  const b = { createObjectURL: () => 'blob:shared', revokeObjectURL: url => released.push(['duplicate', url]) }
  const file = new Blob(['Authored media'])
  try {
    assert.equal(ledger.create(a, file), 'blob:shared')
    assert.throws(() => ledger.create(b, file), /already owned URL/)
    assert.deepEqual(released, [])
    ledger.release('blob:shared')
    assert.deepEqual(released, [['original', 'blob:shared']])
  } finally { ledger.destroy() }
  assert.deepEqual(released, [['original', 'blob:shared']])
})

test('invalid object URL results are not owned or transferred and a later valid allocation still works', () => {
  const attempted = [], released = []
  const ledger = createObjectUrlLedger((url, realm) => attempted.push([url, realm]))
  let value
  const owner = { createObjectURL: () => value, revokeObjectURL: url => released.push(url) }
  const file = new Blob(['Authored media'])
  try {
    for (value of [null, 7, '', 'https://example.test/not-a-blob']) {
      assert.throws(() => ledger.create(owner, file), /must return a blob URL/)
      ledger.commit(value)
      ledger.release(value)
    }
    assert.deepEqual(attempted, [])
    assert.deepEqual(released, [])
    value = 'blob:valid'
    assert.equal(ledger.create(owner, file), 'blob:valid')
    ledger.commit('blob:valid')
    ledger.commit('blob:valid')
    assert.equal(attempted.length, 1)
    assert.equal(attempted[0][0], 'blob:valid')
    assert.equal(attempted[0][1], owner)
  } finally { ledger.destroy() }
  assert.deepEqual(released, [], 'only the accepting host now owns the valid URL')
})

test('standalone committed media stays readable until the runtime retires', async () => {
  const ledger = createObjectUrlLedger()
  const file = new Blob(['Standalone media'], { type: 'text/plain' })
  const url = ledger.create(URL, file)
  try {
    ledger.commit(url)
    ledger.commit(url)
    assert.equal(await (await fetch(url)).text(), 'Standalone media')
    ledger.destroy()
    await assert.rejects(fetch(url), TypeError)
  } finally {
    ledger.destroy()
    URL.revokeObjectURL(url)
  }
})

test('failed URL revocation and diagnostics cannot strand another owned resource', async t => {
  const ledger = createObjectUrlLedger()
  const revoked = []
  const failure = new Error('URL provider refused cleanup')
  const broken = {
    createObjectURL: () => 'blob:broken',
    revokeObjectURL(url) { revoked.push(url); throw failure },
  }
  t.mock.method(console, 'warn', () => { throw new Error('diagnostics failed') })
  const file = new Blob(['Still owned'], { type: 'text/plain' })
  ledger.create(broken, file)
  const url = ledger.create(URL, file)
  try {
    assert.equal(await (await fetch(url)).text(), 'Still owned')
    ledger.destroy()
    await assert.rejects(fetch(url), TypeError)
    ledger.destroy()
    assert.deepEqual(revoked, ['blob:broken'])
  } finally {
    ledger.destroy()
    URL.revokeObjectURL(url)
  }
})

test('reentrant release of the same URL cannot invoke its provider twice', () => {
  const ledger = createObjectUrlLedger()
  const revoked = []
  const owner = {
    createObjectURL: () => 'blob:reentrant',
    revokeObjectURL(url) {
      revoked.push(url)
      if (revoked.length === 1) ledger.release(url)
    },
  }
  const url = ledger.create(owner, new Blob(['media']))
  try {
    ledger.release(url)
    ledger.destroy()
    assert.deepEqual(revoked, [url])
  } finally { ledger.destroy() }
})
