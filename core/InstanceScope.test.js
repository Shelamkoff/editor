import test from 'node:test'
import assert from 'node:assert/strict'
import { getEventListeners } from 'node:events'

import { InstanceScope } from './InstanceScope.js'

// Scope-only fixtures supply preparation explicitly; runtime tests verify its guard.
const prepareValue = operation => operation()

function harness({ staged = true, generation = 1 } = {}) {
  let data = { value: 1, nested: { stable: true } }
  let phase = 'idle'
  let health = 'ready'
  let currentGeneration = generation
  const updates = []
  const ids = ['one', 'two', 'three']
  let idIndex = 0

  const scope = new InstanceScope({ staged, generation })
  scope.configure({
    readOnly: false,
    health: () => health,
    phase: () => phase,
    currentGeneration: () => currentGeneration,
  })
  const context = scope.createAuthority({
    prepareValue,
    readData: () => data,
    updateData(producer) {
      const next = producer(data)
      updates.push(next)
      data = next
    },
    commitDomMutation(operation) { operation() },
    createId: prefix => `${prefix}-${ids[idIndex++]}`,
  })

  return {
    scope,
    context,
    updates,
    data: () => data,
    setData: value => { data = value },
    setPhase: value => { phase = value },
    setHealth: value => { health = value },
    setGeneration: value => { currentGeneration = value },
  }
}

test('staged scope permits detached reads but rejects persisted mutation before producer', () => {
  const { scope, context, updates } = harness({ staged: true })
  const snapshot = context.getData()
  assert.deepEqual(snapshot, { value: 1, nested: { stable: true } })
  assert.equal(Object.isFrozen(snapshot), true)
  assert.equal(Object.isFrozen(snapshot.nested), true)
  assert.throws(() => { snapshot.nested.stable = false }, TypeError)

  let producerCalls = 0
  assert.throws(
    () => context.updateData(current => {
      producerCalls++
      return { ...current, value: 2 }
    }),
    /staged/,
  )
  assert.equal(producerCalls, 0)
  assert.equal(updates.length, 0)

  scope.activate()
  context.updateData(current => ({ ...current, value: 2 }))
  assert.equal(updates.length, 1)
  assert.equal(context.getData().value, 2)
})

test('revoked scope makes retained mutation callbacks inert before producer and revokes reads', () => {
  const { scope, context, updates } = harness({ staged: false })
  let producerCalls = 0
  scope.revoke()

  context.updateData(current => {
    producerCalls++
    return { ...current, value: 2 }
  })
  assert.equal(producerCalls, 0)
  assert.equal(updates.length, 0)
  assert.throws(() => context.getData(), error => error?.name === 'AbortError')
  assert.throws(() => context.createId('x'), error => error?.name === 'AbortError')

  let operationCalls = 0
  context.commitDomMutation(() => { operationCalls++ })
  assert.equal(operationCalls, 0)
})

test('data task commits against latest live data once', () => {
  const { context, setData, data } = harness({ staged: false })
  const task = context.beginTask()
  setData({ value: 8, nested: { stable: true }, unrelated: 'latest' })

  let producerCalls = 0
  assert.equal(task.commit(current => {
    producerCalls++
    assert.equal(current.value, 8)
    assert.equal(current.unrelated, 'latest')
    return { ...current, value: 9 }
  }), true)
  assert.equal(data().value, 9)
  assert.equal(data().unrelated, 'latest')
  assert.equal(producerCalls, 1)

  assert.equal(task.commit(() => {
    producerCalls++
    return { value: 10 }
  }), false)
  assert.equal(producerCalls, 1)
})

test('read-only epoch cancels old tasks permanently across true to false transition', () => {
  const { scope, context, data } = harness({ staged: false })
  const old = context.beginTask()
  scope.setReadOnly(true)
  assert.equal(old.signal.aborted, true)
  scope.setReadOnly(false)

  let calls = 0
  assert.equal(old.commit(current => {
    calls++
    return { ...current, value: 2 }
  }), false)
  assert.equal(calls, 0)
  assert.equal(data().value, 1)

  const fresh = context.beginTask()
  assert.equal(fresh.commit(current => ({ ...current, value: 3 })), true)
  assert.equal(data().value, 3)
})

test('generation and phase guards prevent stale or reentrant task producers', () => {
  const stale = harness({ staged: false, generation: 5 })
  const staleTask = stale.context.beginTask()
  stale.setGeneration(6)
  let staleCalls = 0
  assert.equal(staleTask.commit(current => {
    staleCalls++
    return { ...current, value: 2 }
  }), false)
  assert.equal(staleCalls, 0)

  const reentrant = harness({ staged: false })
  const task = reentrant.context.beginTask()
  reentrant.setPhase('applying-projection')
  let reentrantCalls = 0
  assert.throws(
    () => task.commit(current => {
      reentrantCalls++
      return { ...current, value: 2 }
    }),
    /applying-projection/,
  )
  assert.equal(reentrantCalls, 0)
})

test('parent revoke and read-only propagate to child scopes and tasks', () => {
  const parentHarness = harness({ staged: false, generation: 3 })
  const child = new InstanceScope({
    staged: false,
    generation: 3,
    parent: parentHarness.scope,
  })
  let childData = { value: 1 }
  child.configure({
    health: () => 'ready',
    phase: () => 'idle',
    currentGeneration: () => 3,
  })
  const childContext = child.createAuthority({
    prepareValue,
    readData: () => childData,
    updateData(producer) { childData = producer(childData) },
    createId: prefix => prefix + '-id',
  })

  const task = childContext.beginTask()
  parentHarness.scope.setReadOnly(true)
  assert.equal(task.signal.aborted, true)
  assert.equal(childContext.isReadOnly(), true)

  parentHarness.scope.revoke()
  assert.equal(child.revoked, true)
  assert.throws(() => childContext.getData(), error => error?.name === 'AbortError')
})

test('validation or producer failure closes the task without retry', () => {
  let calls = 0
  const scope = new InstanceScope({ staged: false, generation: 1 })
  scope.configure({
    health: () => 'ready',
    phase: () => 'idle',
    currentGeneration: () => 1,
  })
  const context = scope.createAuthority({
    prepareValue,
    readData: () => ({ value: 1 }),
    updateData(producer) {
      producer({ value: 1 })
      throw new TypeError('validation failed')
    },
    createId: prefix => prefix + '-id',
  })
  const task = context.beginTask()
  assert.throws(() => task.commit(current => {
    calls++
    return { ...current, value: 2 }
  }), /validation failed/)
  assert.equal(calls, 1)
  assert.equal(task.signal.aborted, true)
  assert.equal(task.commit(() => {
    calls++
    return { value: 3 }
  }), false)
  assert.equal(calls, 1)
})


test('data task rejects a recursive commit before invoking its second producer', () => {
  const { context, data, updates } = harness({ staged: false })
  const task = context.beginTask()
  let nestedCalls = 0
  const result = task.commit(current => {
    assert.equal(task.commit(() => { nestedCalls++; return { value: 100 } }), false)
    return { ...current, value: 2 }
  })
  assert.equal(result, true)
  assert.equal(nestedCalls, 0)
  assert.equal(updates.length, 1)
  assert.equal(data().value, 2)
  assert.equal(task.signal.aborted, false)
  assert.equal(task.commit(() => { throw new Error('Already committed') }), false)
})

test('attaching to an already revoked parent revokes the late child before it can mutate', () => {
  const parent = new InstanceScope({ staged: false })
  parent.revoke()
  const child = new InstanceScope({ staged: false })
  assert.throws(() => child.attachParent(parent), error => error?.name === 'AbortError')
  assert.equal(child.revoked, true)
  let changed = 0
  assert.equal(child.runMutation(() => changed++), false)
  assert.equal(changed, 0)
  assert.throws(
    () => new InstanceScope({ staged: false, parent }),
    error => error?.name === 'AbortError',
  )
})

test('instance scopes reject parent cycles before read-only propagation', () => {
  const root = new InstanceScope({ staged: false })
  const child = new InstanceScope({ staged: false, parent: root })
  assert.throws(() => root.attachParent(child), /parent cycle/)
  root.setReadOnly(true)
  assert.equal(root.readOnly, true)
  assert.equal(child.readOnly, true)
  root.revoke()
  assert.equal(child.revoked, true)
})

test('late child inherits the parent read-only state and may resume when lifted', () => {
  const root = new InstanceScope({ staged: false })
  root.setReadOnly(true)
  const child = new InstanceScope({ staged: false, parent: root })
  let changed = 0
  assert.equal(child.readOnly, true)
  assert.equal(child.runMutation(() => changed++), false)
  root.setReadOnly(false)
  assert.equal(child.readOnly, false)
  assert.equal(child.runMutation(() => changed++), true)
  assert.equal(changed, 1)
})

test('active child cannot mutate or begin tasks while parent scope is staged', () => {
  const root = new InstanceScope({ staged: true })
  const child = new InstanceScope({ staged: false, parent: root })
  let data = { value: 1 }
  const context = child.createAuthority({
    prepareValue,
    readData: () => data,
    updateData(producer) { data = producer(data) },
    createId: prefix => prefix + '-id',
  })
  let calls = 0
  assert.throws(() => context.updateData(value => { calls++; return { ...value, value: 2 } }), /staged/)
  assert.throws(() => context.beginTask(), /staged/)
  assert.equal(calls, 0)
  root.activate()
  context.updateData(value => { calls++; return { ...value, value: 2 } })
  assert.equal(calls, 1)
  assert.equal(data.value, 2)
})

test('already issued child task cannot commit after parent health is revoked', () => {
  const root = new InstanceScope({ staged: false })
  let healthy = true
  root.configure({ health: () => healthy ? 'ready' : 'failed' })
  const child = new InstanceScope({ staged: false, parent: root })
  let writes = 0
  const context = child.createAuthority({
    prepareValue,
    readData: () => ({ value: 1 }),
    updateData(producer) { writes++; producer({ value: 1 }) },
    createId: prefix => prefix,
  })
  const task = context.beginTask()
  healthy = false
  let producerCalled = false
  assert.equal(task.commit(value => { producerCalled = true; return value }), false)
  assert.equal(producerCalled, false)
  assert.equal(task.signal.aborted, true)
  assert.equal(writes, 0)
})


test('child-specific read-only survives a parent read-only round trip', () => {
  const parent = new InstanceScope({ staged: false })
  const child = new InstanceScope({ staged: false, readOnly: true, parent })
  const grandchild = new InstanceScope({ staged: false, parent: child })
  let mutations = 0
  assert.equal(child.readOnly, true)
  assert.equal(grandchild.readOnly, true)
  parent.setReadOnly(true)
  parent.setReadOnly(false)
  assert.equal(child.readOnly, true, 'parent mode restored independent child mutation permission')
  assert.equal(grandchild.readOnly, true, 'parent mode restored independent grandchild permission')
  assert.equal(child.runMutation(() => mutations++), false)
  assert.equal(grandchild.runMutation(() => mutations++), false)
  assert.equal(mutations, 0)
  child.setReadOnly(false)
  assert.equal(child.readOnly, false)
  assert.equal(grandchild.readOnly, false)
  assert.equal(grandchild.runMutation(() => mutations++), true)
  assert.equal(mutations, 1)
})

test('a child cannot override a read-only ancestor by changing its local mode', () => {
  const parent = new InstanceScope({ staged: false, readOnly: true })
  const child = new InstanceScope({ staged: false, parent })
  child.setReadOnly(false)
  assert.equal(child.readOnly, true, 'child reported writable despite read-only parent')
  let mutations = 0
  assert.equal(child.runMutation(() => mutations++), false)
  assert.equal(mutations, 0)
  parent.setReadOnly(false)
  assert.equal(child.readOnly, false)
  assert.equal(child.runMutation(() => mutations++), true)
  assert.equal(mutations, 1)
})

test('configure(readOnly) immediately aborts active descendant tasks and cannot resurrect them', () => {
  const parent = new InstanceScope({ staged: false, generation: 1 })
  const child = new InstanceScope({ staged: false, generation: 1, parent })
  let data = { value: 1 }
  let producerCalls = 0
  const context = child.createAuthority({
    prepareValue,
    readData: () => data,
    updateData(producer) { producerCalls++; data = producer(data) },
  })
  const active = context.beginTask()
  parent.configure({ readOnly: true })
  assert.equal(parent.readOnly, true)
  assert.equal(child.readOnly, true)
  assert.equal(active.signal.aborted, true, 'configure did not revoke an in-flight child task')
  parent.configure({ readOnly: false })
  assert.equal(child.readOnly, false)
  assert.equal(active.commit(current => ({ ...current, value: 2 })), false)
  assert.equal(producerCalls, 0)
  const fresh = context.beginTask()
  assert.equal(fresh.commit(current => ({ ...current, value: 3 })), true)
  assert.equal(data.value, 3)
})


test('hierarchical read-only decisions match an independent oracle over 1200 mode updates', () => {
  const nodes = [
    new InstanceScope({ staged: false }),
  ]
  nodes.push(new InstanceScope({ staged: false, parent: nodes[0] }))
  nodes.push(new InstanceScope({ staged: false, parent: nodes[1] }))
  nodes.push(new InstanceScope({ staged: false, parent: nodes[0] }))
  const parents = [-1, 0, 1, 0]
  const local = [false, false, false, false]
  let seed = 0x62b2d801
  const random = size => {
    seed ^= seed << 13
    seed ^= seed >>> 17
    seed ^= seed << 5
    return (seed >>> 0) % size
  }
  let operations = 0
  for (let step = 0; step < 1200; step++) {
    const target = random(nodes.length)
    const value = random(2) === 0
    local[target] = value
    if (step % 3 === 0) nodes[target].configure({ readOnly: value })
    else nodes[target].setReadOnly(value)
    for (let index = 0; index < nodes.length; index++) {
      let expected = false
      for (let ancestor = index; ancestor >= 0; ancestor = parents[ancestor]) {
        expected ||= local[ancestor]
      }
      assert.equal(nodes[index].readOnly, expected, 'wrong effective read-only at step ' + step + ', node ' + index)
      const before = operations
      assert.equal(nodes[index].runMutation(() => operations++), !expected,
        'mutation permission diverges from ancestor restrictions at step ' + step + ', node ' + index)
      assert.equal(operations, before + (expected ? 0 : 1))
    }
  }
})
test('beginTask cannot issue a live task after its admission callbacks revoke the scope', () => {
  for (const interruption of ['revoke', 'read-only', 'read-only-roundtrip', 'parent-revoke']) {
    const parent = new InstanceScope({ staged: false, generation: 3 })
    const scope = new InstanceScope({ staged: false, generation: 3, parent })
    let probes = 0
    scope.configure({
      health: () => 'ready',
      phase: () => 'idle',
      currentGeneration: () => 3,
      currentRevision() {
        probes++
        if (interruption === 'revoke') scope.revoke()
        else if (interruption === 'read-only') scope.setReadOnly(true)
        else if (interruption === 'read-only-roundtrip') {
          scope.setReadOnly(true)
          scope.setReadOnly(false)
        } else parent.revoke()
        return 7
      },
    })
    let writes = 0
    const context = scope.createAuthority({
      prepareValue,
      readData: () => ({ text: 'Original' }),
      updateData() { writes++ },
    })
    assert.throws(() => context.beginTask(),
      error => error?.name === 'AbortError',
      interruption + ' returned a task with authoring authority after revocation')
    assert.equal(probes, 1)
    assert.equal(writes, 0)
  }
})

test('callbacks that revoke a scope during a health or phase check cannot run producers', () => {
  for (const stage of ['health', 'phase', 'parent-health']) {
    const parent = new InstanceScope({ staged: false, generation: 1 })
    const scope = new InstanceScope({ staged: false, generation: 1, parent })
    let calls = 0
    const retire = () => {
      calls++
      if (stage === 'parent-health') parent.revoke()
      else scope.revoke()
    }
    scope.configure({
      health() {
        if (stage === 'health') retire()
        return 'ready'
      },
      phase() {
        if (stage === 'phase') retire()
        return 'idle'
      },
    })
    if (stage === 'parent-health') parent.configure({
      health() { retire(); return 'ready' },
    })
    let producers = 0
    const context = scope.createAuthority({
      prepareValue,
      readData: () => ({ value: 1 }),
      updateData(producer) { producers++; producer({ value: 1 }) },
    })
    assert.equal(scope.runMutation(() => { producers++ }), false,
      stage + ' let an invalid scope run a host mutation')
    context.updateData(() => { producers++; return { value: 2 } })
    assert.equal(producers, 0, stage + ' dispatched a retired producer')
    assert.equal(calls, 1)
  }
})

test('getData refuses a scope revoked by its health callback before reading author data', () => {
  const scope = new InstanceScope({ staged: false })
  let reads = 0
  scope.configure({ health() { scope.revoke(); return 'ready' } })
  const context = scope.createAuthority({
    prepareValue,
    readData() { reads++; return { text: 'private author data' } },
    updateData() {},
  })
  assert.throws(() => context.getData(), error => error?.name === 'AbortError')
  assert.equal(reads, 0, 'revoked scope exposed data after the health check')
})
test('a data task cannot commit after generation or phase callbacks revoke its owner', () => {
  for (const stage of ['generation', 'phase']) {
    const scope = new InstanceScope({ staged: false, generation: 2 })
    scope.configure({
      currentRevision: () => 3,
      currentGeneration: () => 2,
      health: () => 'ready',
      phase: () => 'idle',
    })
    let writes = 0
    const context = scope.createAuthority({
      prepareValue,
      readData: () => ({ value: 1 }),
      updateData(producer) { writes++; producer({ value: 1 }) },
    })
    const task = context.beginTask()
    const revoke = () => scope.revoke()
    scope.configure(stage === 'generation'
      ? { currentGeneration() { revoke(); return 2 } }
      : { phase() { revoke(); return 'idle' } })
    let producerCalls = 0
    assert.equal(task.commit(current => {
      producerCalls++
      return { ...current, value: 2 }
    }), false, stage + ' revoked the owner but task.commit still reported success')
    assert.equal(task.signal.aborted, true)
    assert.equal(writes, 0)
    assert.equal(producerCalls, 0)
  }
})

test('retired instance callbacks cannot return data or identifiers after revocation', () => {
  for (const operation of ['getData', 'createId']) {
    const scope = new InstanceScope({ staged: false })
    let callbackCalls = 0
    const context = scope.createAuthority({
      prepareValue,
      readData() {
        callbackCalls++
        scope.revoke()
        return { value: 'private' }
      },
      updateData() {},
      createId() {
        callbackCalls++
        scope.revoke()
        return 'generated-but-retired'
      },
    })
    assert.throws(
      () => operation === 'getData' ? context.getData() : context.createId('item'),
      error => error?.name === 'AbortError',
      operation + ' returned a value from an already revoked owner',
    )
    assert.equal(callbackCalls, 1)
  }
})
test('revoked instance cannot run a producer after canonical input snapshot callback', () => {
  const scope = new InstanceScope({ staged: false, generation: 1 })
  let persisted = 0, producers = 0
  const input = {}
  Object.defineProperty(input, 'value', {
    enumerable: true,
    get() { scope.revoke(); return 1 },
  })
  const context = scope.createAuthority({
    prepareValue,
    readData: () => ({ value: 1 }),
    updateData(produce) {
      produce(input)
      persisted++
    },
  })
  assert.throws(
    () => context.updateData(current => {
      producers++
      return { ...current, value: 2 }
    }),
    error => error?.name === 'AbortError',
    'retired source snapshot allowed the author producer to run',
  )
  assert.equal(producers, 0)
  assert.equal(persisted, 0)
})

test('instance cannot persist a producer result after the producer retires its owner', () => {
  const scope = new InstanceScope({ staged: false, generation: 2 })
  let persisted = 0, producers = 0
  const context = scope.createAuthority({
    prepareValue,
    readData: () => ({ value: 1 }),
    updateData(produce) {
      produce({ value: 1 })
      persisted++
    },
  })
  assert.throws(
    () => context.updateData(current => {
      producers++
      scope.setReadOnly(true)
      scope.setReadOnly(false)
      return { ...current, value: 2 }
    }),
    error => error?.name === 'AbortError',
    'read-only round trip inside the producer allowed an old patch to persist',
  )
  assert.equal(producers, 1, 'test did not exercise the producer callback')
  assert.equal(persisted, 0, 'retired update result crossed into committed author data')
})
test('data task rejects revocation during its input snapshot or producer callback', () => {
  for (const interruption of ['snapshot', 'producer']) {
    const scope = new InstanceScope({ staged: false, generation: 1 })
    scope.configure({ currentGeneration: () => 1, currentRevision: () => 5 })
    let persisted = 0, producers = 0
    const source = {}
    Object.defineProperty(source, 'value', {
      enumerable: true,
      get() {
        if (interruption === 'snapshot') scope.revoke()
        return 1
      },
    })
    const context = scope.createAuthority({
      prepareValue,
      readData: () => ({ value: 1 }),
      updateData(operation) {
        operation(source)
        persisted++
      },
    })
    const task = context.beginTask()
    assert.throws(
      () => task.commit(current => {
        producers++
        if (interruption === 'producer') scope.setReadOnly(true)
        return { ...current, value: 2 }
      }),
      error => error?.name === 'AbortError',
      interruption + ' allowed an already-revoked task to publish a result',
    )
    assert.equal(task.signal.aborted, true)
    assert.equal(persisted, 0)
    assert.equal(producers, interruption === 'snapshot' ? 0 : 1)
  }
})


test('deferred DOM mutation loses authoring authority when its instance was revoked', () => {
  const scope = new InstanceScope({ staged: false, generation: 2 })
  let deferred
  let executions = 0
  const context = scope.createAuthority({
    prepareValue,
    readData: () => ({ text: 'Before' }),
    updateData() {},
    commitDomMutation(operation) { deferred = operation },
  })
  context.commitDomMutation(() => { executions++ })
  assert.equal(typeof deferred, 'function')
  scope.revoke()
  deferred()
  assert.equal(executions, 0,
    'a host-retained DOM mutation ran a producer after the instance was destroyed')
})

test('queued DOM mutation cannot reactivate after a read-only round trip', () => {
  const scope = new InstanceScope({ staged: false, generation: 3 })
  let deferred, executions = 0
  const context = scope.createAuthority({
    prepareValue,
    readData: () => ({ text: 'Before' }),
    updateData() {},
    commitDomMutation(operation) { deferred = operation },
  })
  context.commitDomMutation(() => { executions++ })
  assert.equal(typeof deferred, 'function')
  scope.setReadOnly(true)
  scope.setReadOnly(false)
  deferred()
  assert.equal(executions, 0,
    'an obsolete DOM producer retained write permission across a mode round trip')
  context.commitDomMutation(() => { executions++ })
  deferred()
  assert.equal(executions, 1,
    'a new authorized DOM mutation should work after the mode becomes writable')
})

test('DOM mutation host callback must not invoke a producer after synchronous owner revocation', () => {
  for (const interruption of ['revoke', 'read-only', 'parent-revoke']) {
    const parent = new InstanceScope({ staged: false, generation: 4 })
    const scope = new InstanceScope({ staged: false, generation: 4, parent })
    let executions = 0
    const context = scope.createAuthority({
      prepareValue,
      readData: () => ({ value: 1 }),
      updateData() {},
      commitDomMutation(operation) {
        if (interruption === 'revoke') scope.revoke()
        else if (interruption === 'read-only') scope.setReadOnly(true)
        else parent.revoke()
        operation()
      },
    })
    context.commitDomMutation(() => { executions++ })
    assert.equal(executions, 0,
      interruption + ' let a revoked scope invoke the DOM authoring operation')
  }
})

test('ordinary synchronous DOM mutation still invokes its producer once', () => {
  const scope = new InstanceScope({ staged: false, generation: 1 })
  let executions = 0
  const context = scope.createAuthority({
    prepareValue,
    readData: () => ({ text: 'Original' }),
    updateData() {},
    commitDomMutation(operation) { operation(); return 'host result' },
  })
  assert.equal(context.commitDomMutation(() => { executions++ }), 'host result')
  assert.equal(executions, 1)
})


test('active instance cannot write after document generation advances before lifecycle teardown', () => {
  const scope = new InstanceScope({ staged: false, generation: 4 })
  let hostGeneration = 4, writes = 0, producers = 0, domOperations = 0
  scope.configure({ currentGeneration: () => hostGeneration })
  const context = scope.createAuthority({
    prepareValue,
    readData: () => ({ value: 1 }),
    updateData(producer) {
      writes++
      producer({ value: 1 })
    },
    commitDomMutation(operation) { domOperations++; operation() },
  })
  hostGeneration = 5
  assert.equal(scope.runMutation(() => producers++), false)
  context.updateData(() => { producers++; return { value: 2 } })
  context.commitDomMutation(() => { producers++ })
  assert.equal(writes, 0, 'a stale scope reached the canonical update boundary')
  assert.equal(domOperations, 0, 'a stale scope scheduled a DOM mutation through its host')
  assert.equal(producers, 0, 'a stale scope executed an authored operation')
  assert.throws(() => context.beginTask(), error => error?.name === 'AbortError')
})

test('active instance refuses stale reads and ID allocations while staged snapshots remain legal', () => {
  const scope = new InstanceScope({ staged: true, generation: 7 })
  let hostGeneration = 6, reads = 0, allocations = 0
  scope.configure({ currentGeneration: () => hostGeneration })
  const context = scope.createAuthority({
    prepareValue,
    readData() { reads++; return { secret: 'candidate value' } },
    updateData() {},
    createId() { allocations++; return 'stale-id' },
  })
  assert.deepEqual(context.getData(), { secret: 'candidate value' },
    'a staged instance must read its future candidate before commit')
  assert.equal(reads, 1)
  scope.activate()
  assert.throws(() => context.getData(), error => error?.name === 'AbortError')
  assert.throws(() => context.createId('item'), error => error?.name === 'AbortError')
  assert.equal(reads, 1, 'obsolete active instance leaked author data after a generation change')
  assert.equal(allocations, 0, 'obsolete active instance allocated a data ID')
  hostGeneration = 7
  assert.deepEqual(context.getData(), { secret: 'candidate value' })
  assert.equal(context.createId('item'), 'stale-id')
})


test('phase probe advancing document generation cannot authorize a stale mutation', () => {
  const scope = new InstanceScope({ staged: false, generation: 2 })
  let committedGeneration = 2, producers = 0, phaseChecks = 0
  scope.configure({
    currentGeneration: () => committedGeneration,
    phase() {
      phaseChecks++
      committedGeneration = 3
      return 'idle'
    },
  })
  assert.equal(scope.runMutation(() => producers++), false,
    'a phase callback changed the document generation before producer execution')
  assert.equal(producers, 0)
  assert.equal(phaseChecks, 1)
})

test('data task admission refuses a revision callback that changes document generation', () => {
  const scope = new InstanceScope({ staged: false, generation: 5 })
  let committedGeneration = 5, writers = 0, revisions = 0
  scope.configure({
    currentGeneration: () => committedGeneration,
    currentRevision() {
      revisions++
      committedGeneration = 6
      return 12
    },
  })
  const context = scope.createAuthority({
    prepareValue,
    readData: () => ({ value: 1 }),
    updateData() { writers++ },
  })
  assert.throws(() => context.beginTask(), error => error?.name === 'AbortError',
    'beginTask issued a task from a generation already superseded by revision lookup')
  assert.equal(revisions, 1)
  assert.equal(writers, 0)
})

test('an active instance does not expose a snapshot after its own read callback changes generation', () => {
  const scope = new InstanceScope({ staged: false, generation: 1 })
  let actualGeneration = 1, reads = 0
  scope.configure({ currentGeneration: () => actualGeneration })
  const context = scope.createAuthority({
    prepareValue,
    readData() {
      reads++
      actualGeneration = 2
      return { text: 'Retired author data' }
    },
    updateData() {},
  })
  assert.throws(() => context.getData(), error => error?.name === 'AbortError')
  assert.equal(reads, 1)
})


test('a valid host projection edit may invoke its DOM producer after entering the projection phase', () => {
  const scope = new InstanceScope({ staged: false, generation: 3 })
  let phase = 'idle', executions = 0
  scope.configure({
    currentGeneration: () => 3,
    phase: () => phase,
  })
  const context = scope.createAuthority({
    prepareValue,
    readData: () => ({ text: 'Original' }),
    updateData() {},
    commitDomMutation(operation) {
      phase = 'editing-projection'
      try { return operation() }
      finally { phase = 'idle' }
    },
  })
  assert.equal(context.commitDomMutation(() => {
    executions++
    return 'edited'
  }), 'edited')
  assert.equal(executions, 1,
    'generation revocation guard incorrectly rejected a valid synchronous projection edit')
})


test('data task commit rejects a generation replaced during local or parent admission callbacks', () => {
  for (const interruption of ['phase', 'parent-health', 'parent-phase']) {
    let committedGeneration = 3
    let interrupt = false
    let writes = 0, producers = 0
    const parent = new InstanceScope({ staged: false, generation: 3 })
    const scope = new InstanceScope({ staged: false, generation: 3, parent })
    parent.configure({
      health() {
        if (interruption === 'parent-health' && interrupt) committedGeneration = 4
        return 'ready'
      },
      phase() {
        if (interruption === 'parent-phase' && interrupt) committedGeneration = 4
        return 'idle'
      },
    })
    scope.configure({
      currentGeneration: () => committedGeneration,
      currentRevision: () => 7,
      phase() {
        if (interruption === 'phase' && interrupt) committedGeneration = 4
        return 'idle'
      },
    })
    const context = scope.createAuthority({
      prepareValue,
      readData: () => ({ value: 1 }),
      updateData(callback) { writes++; callback({ value: 1 }) },
    })
    const task = context.beginTask()
    interrupt = true
    assert.equal(task.commit(current => {
      producers++
      return { ...current, value: 2 }
    }), false, interruption + ' committed after its document generation changed')
    assert.equal(writes, 0, interruption + ' crossed the updateData boundary')
    assert.equal(producers, 0)
    assert.equal(task.signal.aborted, true)
  }
})

test('queued instance update cannot invoke producer after host advances committed generation', () => {
  const scope = new InstanceScope({ staged: false, generation: 9 })
  let committedGeneration = 9, producers = 0, persisted = 0
  scope.configure({ currentGeneration: () => committedGeneration })
  const context = scope.createAuthority({
    prepareValue,
    readData: () => ({ value: 1 }),
    updateData(callback) {
      committedGeneration = 10
      callback({ value: 1 })
      persisted++
    },
  })
  assert.throws(() => context.updateData(current => {
    producers++
    return { ...current, value: 2 }
  }), error => error?.name === 'AbortError')
  assert.equal(producers, 0, 'stale queued producer received authority after document replacement')
  assert.equal(persisted, 0)
})

test('instance and data-task producers cannot commit after a reentrant generation change', () => {
  for (const method of ['updateData', 'task.commit']) {
    const scope = new InstanceScope({ staged: false, generation: 5 })
    let committedGeneration = 5, persisted = 0, producers = 0
    scope.configure({
      currentGeneration: () => committedGeneration,
      currentRevision: () => 2,
    })
    const context = scope.createAuthority({
      prepareValue,
      readData: () => ({ value: 1 }),
      updateData(callback) {
        callback({ value: 1 })
        persisted++
      },
    })
    const task = method === 'task.commit' ? context.beginTask() : null
    assert.throws(() => {
      const producer = current => {
        producers++
        committedGeneration = 6
        return { ...current, value: 2 }
      }
      if (task) task.commit(producer)
      else context.updateData(producer)
    }, error => error?.name === 'AbortError')
    assert.equal(producers, 1)
    assert.equal(persisted, 0, method + ' persisted after producer retired its document generation')
    if (task) assert.equal(task.signal.aborted, true)
  }
})


test('a failing task AbortController cannot interrupt parent revocation or leave sibling tasks alive', () => {
  const parent = new InstanceScope({ staged: false, generation: 1 })
  const child = new InstanceScope({ staged: false, generation: 1, parent })
  const grandchild = new InstanceScope({ staged: false, generation: 1, parent: child })
  const childContext = child.createAuthority({
    prepareValue,
    readData: () => ({ secret: 'child data' }),
    updateData() {},
  })
  const parentContext = parent.createAuthority({
    prepareValue,
    readData: () => ({ value: 1 }),
    updateData() {},
  })
  let created = 0
  const aborted = []
  class ThrowingAbortController {
    constructor() {
      this.id = ++created
      this.signal = { aborted: false }
    }
    abort() {
      aborted.push(this.id)
      if (this.id === 1) throw new Error('first task abort failed')
      this.signal.aborted = true
    }
  }
  const original = globalThis.AbortController
  let first, second
  try {
    globalThis.AbortController = ThrowingAbortController
    first = parentContext.beginTask()
    second = parentContext.beginTask()
  } finally {
    globalThis.AbortController = original
  }
  assert.doesNotThrow(() => parent.revoke())
  assert.equal(parent.revoked, true)
  assert.equal(child.revoked, true, 'failed parent abort skipped child revocation')
  assert.equal(grandchild.revoked, true)
  assert.deepEqual(aborted, [1, 2], 'failed abort stopped cleanup of an independent task')
  assert.equal(second.signal.aborted, true)
  assert.equal(first.commit(current => current), false)
  assert.throws(() => childContext.getData(), error => error?.name === 'AbortError')
  assert.equal(parent.revoke(), false)
})

test('a failing task AbortController does not prevent read-only propagation to descendants', () => {
  const parent = new InstanceScope({ staged: false, generation: 2 })
  const child = new InstanceScope({ staged: false, generation: 2, parent })
  const context = parent.createAuthority({
    prepareValue,
    readData: () => ({ value: 1 }),
    updateData() {},
  })
  class ThrowingAbortController {
    signal = { aborted: false }
    abort() { throw new Error('task abort adapter failed') }
  }
  const original = globalThis.AbortController
  let task
  try {
    globalThis.AbortController = ThrowingAbortController
    task = context.beginTask()
  } finally {
    globalThis.AbortController = original
  }
  assert.doesNotThrow(() => parent.setReadOnly(true))
  assert.equal(child.readOnly, true, 'child was not locked after a failed parent task abort')
  assert.equal(task.commit(() => { throw new Error('retired producer executed') }), false)
  parent.setReadOnly(false)
  assert.equal(child.readOnly, false)
  parent.revoke()
})

test('a failing task cancellation cannot mask the original producer exception', () => {
  const scope = new InstanceScope({ staged: false, generation: 1 })
  const context = scope.createAuthority({
    prepareValue,
    readData: () => ({ value: 1 }),
    updateData(produce) { produce({ value: 1 }) },
  })
  class ThrowingAbortController {
    signal = { aborted: false }
    abort() { throw new Error('abort adapter failed') }
  }
  const original = globalThis.AbortController
  let canceled, rejected
  try {
    globalThis.AbortController = ThrowingAbortController
    canceled = context.beginTask()
    rejected = context.beginTask()
  } finally {
    globalThis.AbortController = original
  }
  assert.doesNotThrow(() => canceled.cancel())
  assert.equal(canceled.commit(current => current), false)
  assert.throws(() => rejected.commit(() => {
    throw new TypeError('producer data was rejected')
  }), /producer data was rejected/)
  assert.equal(rejected.commit(current => current), false)
  assert.doesNotThrow(() => scope.revoke())
})


test('InstanceScope cannot miss abort when a host signal retires during listener registration', () => {
  const parent = new InstanceScope({ staged: false, generation: 2 })
  const child = new InstanceScope({ staged: false, generation: 2, parent })
  let reads = 0, listenerCalls = 0
  const childContext = child.createAuthority({
    prepareValue,
    readData() { reads++; return { text: 'private child data' } },
    updateData() {},
  })
  const signal = {
    aborted: false,
    addEventListener(type) {
      assert.equal(type, 'abort')
      listenerCalls++
      // The host retired this signal before the subscription became active:
      // no abort event will be emitted for late listeners.
      this.aborted = true
    },
    removeEventListener() {},
  }
  parent.configure({ signal })
  assert.equal(listenerCalls, 1)
  assert.equal(parent.revoked, true, 'scope survived an already-aborted host signal')
  assert.equal(child.revoked, true, 'an abandoned parent retained a live child')
  assert.throws(() => childContext.getData(), error => error?.name === 'AbortError')
  assert.equal(reads, 0)
})

test('failed host abort-listener installation revokes scope before exposing new authority', () => {
  for (const failure of ['listener', 'aborted-getter']) {
    const scope = new InstanceScope({ staged: false, generation: 1 })
    const child = new InstanceScope({ staged: false, generation: 1, parent: scope })
    let writes = 0
    const context = child.createAuthority({
      prepareValue,
      readData: () => ({ value: 1 }),
      updateData() { writes++ },
    })
    const signal = failure === 'listener'
      ? {
        aborted: false,
        addEventListener() { throw new Error('host signal registration failed') },
        removeEventListener() {},
      }
      : {
        get aborted() { throw new Error('host signal status failed') },
        addEventListener() { throw new Error('listener must not be registered') },
        removeEventListener() {},
      }
    assert.throws(() => scope.configure({ signal }), /host signal/)
    assert.equal(scope.revoked, true, 'a failed signal setup left the scope authorized')
    assert.equal(child.revoked, true, 'failed signal setup did not retire descendant scope')
    context.updateData(() => { writes++; return { value: 2 } })
    assert.equal(writes, 0)
  }
})


test('replacing the host signal retires only the previous subscription and keeps the new owner authoritative', () => {
  const h = harness({ staged: false })
  const previous = new AbortController(), current = new AbortController()
  const external = () => {}
  previous.signal.addEventListener('abort', external)
  current.signal.addEventListener('abort', external)
  const listeners = signal => getEventListeners(signal, 'abort')
  try {
    h.scope.configure({ signal: previous.signal })
    const task = h.context.beginTask()
    const first = listeners(previous.signal)
    assert.equal(first.length, 2)
    h.scope.configure({ signal: previous.signal })
    assert.equal(listeners(previous.signal).length, first.length, 'reconfiguring the same signal must not acquire another subscription')
    assert.ok(listeners(previous.signal).includes(external))
    h.scope.configure({ signal: current.signal })
    assert.deepEqual(listeners(previous.signal), [external])
    assert.equal(listeners(current.signal).length, 2)
    previous.abort()
    assert.equal(h.scope.revoked, false)
    assert.equal(task.signal.aborted, false)
    assert.equal(task.commit(data => ({ ...data, value: 7 })), true)
    assert.deepEqual(h.data(), { value: 7, nested: { stable: true } })

    const pending = h.context.beginTask()
    current.abort()
    assert.equal(h.scope.revoked, true)
    assert.equal(pending.signal.aborted, true)
    assert.equal(pending.commit(() => assert.fail('retired task ran')), false)
    assert.throws(() => h.context.getData(), { name: 'AbortError' })
    assert.deepEqual(listeners(current.signal), [external])
    assert.equal(h.updates.length, 1)
  } finally { h.scope.revoke() }
})

test('explicit revocation removes only its subscription from a shared host signal', () => {
  const first = harness({ staged: false }), second = harness({ staged: false })
  const controller = new AbortController(), external = () => {}
  const signal = controller.signal
  signal.addEventListener('abort', external)
  try {
    first.scope.configure({ signal })
    second.scope.configure({ signal })
    const firstTask = first.context.beginTask(), secondTask = second.context.beginTask()
    const listeners = getEventListeners(signal, 'abort')
    assert.equal(listeners.length, 3)
    first.scope.revoke()
    first.scope.revoke()
    assert.deepEqual(getEventListeners(signal, 'abort'), [external, listeners[2]])
    assert.equal(firstTask.signal.aborted, true)
    assert.equal(secondTask.signal.aborted, false)
    assert.equal(firstTask.commit(() => assert.fail('revoked producer ran')), false)
    assert.equal(secondTask.commit(data => ({ ...data, value: 8 })), true)
    assert.deepEqual(first.data(), { value: 1, nested: { stable: true } })
    assert.deepEqual(second.data(), { value: 8, nested: { stable: true } })
    const next = second.context.beginTask()
    controller.abort()
    assert.equal(next.signal.aborted, true)
    assert.equal(second.scope.revoked, true)
    assert.deepEqual(getEventListeners(signal, 'abort'), [external])
    assert.equal(first.updates.length, 0)
    assert.equal(second.updates.length, 1)
  } finally { first.scope.revoke(); second.scope.revoke() }
})
