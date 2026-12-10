import test from 'node:test'
import assert from 'node:assert/strict'
import { InstanceScope } from './InstanceScope.js'

function authority(scope) {
  let data = { value: 0 }
  return scope.createAuthority({
    prepareValue: operation => operation(),
    readData: () => data,
    updateData(producer, _options, assertOwner) {
      const next = producer(data)
      assertOwner()
      data = next
    },
  })
}

for (const trigger of ['parent', 'child', 'attach']) {
  test('a reentrant read-only round trip during ' + trigger + ' cancellation retires the whole previous subtree', () => {
    const parent = new InstanceScope({ generation: 1, readOnly: trigger === 'attach' })
    const child = new InstanceScope({ generation: 1, ...(trigger === 'attach' ? {} : { parent }) })
    const grandchild = new InstanceScope({ generation: 1, parent: child })
    const sibling = new InstanceScope({ generation: 1, parent: child })
    const independent = new InstanceScope({ generation: 1 })
    const scopes = trigger === 'attach' ? [child, grandchild, sibling] : [parent, child, grandchild, sibling]
    const contexts = scopes.map(authority)
    const other = authority(independent)
    const independentTask = other.beginTask()
    const old = contexts.map(context => context.beginTask())
    const epochs = scopes.map(scope => scope.interactionEpoch)
    const notifications = old.map(() => 0)
    old.forEach((task, index) => task.signal.addEventListener('abort', () => { notifications[index]++ }))

    const triggerIndex = trigger === 'child' ? 1 : 0
    let atCancellation, attempted, fresh, callbackError, oldProducerCalls = 0
    old[triggerIndex].signal.addEventListener('abort', () => {
      // Collect observations instead of asserting inside a platform listener.
      // EventTarget reports listener errors out of band in native Node.
      try {
        atCancellation = scopes.map(scope => ({ readOnly: scope.readOnly, epoch: scope.interactionEpoch }))
        parent.setReadOnly(false)
        attempted = old.map(task => task.commit(current => {
          oldProducerCalls++
          return { value: current.value + 100 }
        }))
        fresh = contexts.map(context => context.beginTask())
      } catch (error) { callbackError = error }
    })

    if (trigger === 'attach') child.attachParent(parent)
    else parent.setReadOnly(true)
    assert.equal(callbackError, undefined)
    assert.deepEqual(attempted, old.map(() => false), 'reopening must not revive tasks from the previous epoch')
    assert.equal(oldProducerCalls, 0)
    assert.deepEqual(atCancellation, epochs.map(epoch => ({ readOnly: true, epoch: epoch + 1 })),
      'all effective mode transitions must be settled before invoking abort listeners')
    assert.deepEqual(notifications, old.map(() => 1))
    assert.ok(old.every(task => task.signal.aborted))
    assert.ok(scopes.every(scope => !scope.readOnly))
    assert.deepEqual(scopes.map(scope => scope.interactionEpoch), epochs.map(epoch => epoch + 2))
    assert.equal(fresh.length, old.length)
    assert.ok(fresh.every(task => !task.signal.aborted), 'outer cancellation must not retire tasks of the newer epoch')
    assert.equal(independentTask.signal.aborted, false)
    for (const [index, task] of old.entries()) {
      assert.equal(task.commit(() => { throw new Error('retired producer executed') }), false)
      assert.deepEqual(contexts[index].getData(), { value: 0 })
      assert.equal(fresh[index].commit(current => ({ value: current.value + 1 })), true)
      assert.deepEqual(contexts[index].getData(), { value: 1 })
    }
    assert.equal(independentTask.commit(() => ({ value: 2 })), true)
    assert.deepEqual(other.getData(), { value: 2 })
    parent.revoke()
    independent.revoke()
    assert.deepEqual(notifications, old.map(() => 1))
    assert.ok(fresh.every(task => !task.signal.aborted))
  })
}
