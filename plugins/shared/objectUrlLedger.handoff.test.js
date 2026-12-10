import test from 'node:test'
import assert from 'node:assert/strict'
import { createObjectUrlLedger } from './objectUrlLedger.js'

function provider(t, name, released, onRevoke = () => {}) {
  const allocated = []
  t.after(() => allocated.forEach(url => URL.revokeObjectURL(url)))
  return {
    createObjectURL(file) {
      const url = URL.createObjectURL(file)
      allocated.push(url)
      return url
    },
    revokeObjectURL(url) {
      released.push([name, url])
      URL.revokeObjectURL(url)
      onRevoke(url)
    },
  }
}

for (const destroyDuringHandoff of [false, true]) {
  test(`accepted URL remains readable after reentrant local ${destroyDuringHandoff ? 'destruction' : 'release'}`, async t => {
    const released = [], adopted = []
    const media = provider(t, 'media', released)
    const spare = provider(t, 'spare', released)
    let entered = false
    const ledger = createObjectUrlLedger((url, owner) => {
      adopted.push([url, owner])
      if (entered) return
      entered = true
      // A host can synchronously close the originating plugin during handoff.
      // Its accepted URL must already be outside the local cleanup authority.
      ledger.release(url)
      ledger.commit(url)
      if (destroyDuringHandoff) ledger.destroy()
    })
    t.after(() => ledger.destroy())
    const accepted = ledger.create(media, new Blob(['Accepted content']))
    const provisional = ledger.create(spare, new Blob(['Uncommitted content']))
    assert.equal(await (await fetch(accepted)).text(), 'Accepted content')
    assert.equal(await (await fetch(provisional)).text(), 'Uncommitted content')
    ledger.commit(accepted)
    assert.equal(adopted.length, 1)
    assert.equal(adopted[0][0], accepted)
    assert.equal(adopted[0][1], media)
    assert.deepEqual(released, destroyDuringHandoff ? [['spare', provisional]] : [])
    ledger.release(accepted)
    ledger.commit(accepted)
    ledger.destroy()
    assert.equal(adopted.length, 1)
    assert.deepEqual(released, [['spare', provisional]])
    await assert.rejects(fetch(provisional), TypeError)
    assert.equal(await (await fetch(accepted)).text(), 'Accepted content')
    // Only the accepting owner may release the successfully transferred URL.
    adopted[0][1].revokeObjectURL(accepted)
    await assert.rejects(fetch(accepted), TypeError)
    ledger.destroy()
    assert.deepEqual(released, [['spare', provisional], ['media', accepted]])
  })
}

test('destroy retires every provisional URL before any provider can reenter release or transfer', async t => {
  const released = [], adopted = []
  const ledger = createObjectUrlLedger((url, owner) => adopted.push([url, owner]))
  t.after(() => ledger.destroy())
  let other, reentered = false
  const firstOwner = provider(t, 'first', released, () => {
    if (reentered) return
    reentered = true
    ledger.commit(other)
    ledger.release(other)
    ledger.destroy()
  })
  const secondOwner = provider(t, 'second', released)
  const first = ledger.create(firstOwner, new Blob(['First content']))
  other = ledger.create(secondOwner, new Blob(['Second content']))
  assert.equal(await (await fetch(first)).text(), 'First content')
  assert.equal(await (await fetch(other)).text(), 'Second content')
  ledger.destroy()
  assert.equal(reentered, true)
  assert.deepEqual(adopted, [], 'a retired provisional URL cannot escape destruction through handoff')
  assert.deepEqual(released, [['first', first], ['second', other]])
  await assert.rejects(fetch(first), TypeError)
  await assert.rejects(fetch(other), TypeError)
  ledger.destroy()
  assert.equal(ledger.create({ createObjectURL() { throw new Error('retired ledger allocated a URL') } }, new Blob()), '')
  assert.deepEqual(released, [['first', first], ['second', other]])
})
