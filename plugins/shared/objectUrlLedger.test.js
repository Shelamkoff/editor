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
