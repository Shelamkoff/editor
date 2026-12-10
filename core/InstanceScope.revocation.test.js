import test from 'node:test'
import assert from 'node:assert/strict'
import { getEventListeners } from 'node:events'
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

for (const trigger of ['parent', 'child']) {
  test('subtree destruction settles all owned lifetimes before the ' + trigger + ' task is notified', () => {
    const parent = new InstanceScope({ generation: 1 })
    const child = new InstanceScope({ generation: 1, parent })
    const grandchild = new InstanceScope({ generation: 1, parent: child })
    const sibling = new InstanceScope({ generation: 1, parent })
    const independent = new InstanceScope({ generation: 1 })
    const scopes = [parent, child, grandchild, sibling]
    const contexts = scopes.map(authority)
    const other = authority(independent)
    const owner = new AbortController()
    const external = () => {}
    owner.signal.addEventListener('abort', external)
    for (const scope of [...scopes, independent]) scope.configure({ signal: owner.signal })
    const listeners = getEventListeners(owner.signal, 'abort')
    assert.equal(listeners.length, 6)
    const tasks = contexts.map(context => context.beginTask())
    const independentTask = other.beginTask()
    const epochs = scopes.map(scope => scope.interactionEpoch)
    const notifications = tasks.map(() => 0)
    tasks.forEach((task, index) => task.signal.addEventListener('abort', () => { notifications[index]++ }))
    const observations = []
    let callbackError, operations = 0
    tasks[trigger === 'parent' ? 0 : 1].signal.addEventListener('abort', () => {
      try {
        observations.push(scopes.map(scope => ({ state: scope.state, readOnly: scope.readOnly, epoch: scope.interactionEpoch })))
        observations.push(scopes.map(scope => scope.runMutation(() => { operations++ })))
        observations.push(scopes.map(scope => scope.revoke()))
      } catch (error) { callbackError = error }
    })

    assert.equal(parent.revoke(), true)
    assert.equal(callbackError, undefined)
    assert.deepEqual(observations, [
      epochs.map(epoch => ({ state: 'revoked', readOnly: true, epoch: epoch + 1 })),
      scopes.map(() => false),
      scopes.map(() => false),
    ])
    assert.equal(operations, 0)
    assert.deepEqual(notifications, tasks.map(() => 1))
    assert.ok(tasks.every(task => task.signal.aborted))
    assert.deepEqual(scopes.map(scope => scope.interactionEpoch), epochs.map(epoch => epoch + 1))
    for (const [index, task] of tasks.entries()) {
      assert.equal(task.commit(() => { throw new Error('retired producer executed') }), false)
      assert.throws(() => contexts[index].getData(), { name: 'AbortError' })
      assert.equal(scopes[index].revoke(), false)
    }
    assert.deepEqual(getEventListeners(owner.signal, 'abort'), [external, listeners.at(-1)])
    assert.equal(independentTask.signal.aborted, false)
    assert.equal(independentTask.commit(current => ({ value: current.value + 1 })), true)
    assert.deepEqual(other.getData(), { value: 1 })
    assert.equal(independent.revoke(), true)
    assert.deepEqual(getEventListeners(owner.signal, 'abort'), [external])
    assert.deepEqual(notifications, tasks.map(() => 1))
  })
}
