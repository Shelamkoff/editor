import test from 'node:test'
import assert from 'node:assert/strict'
import { InstanceScope } from './InstanceScope.js'

// Scope-only fixtures supply preparation explicitly; runtime tests verify its guard.
const prepareValue = operation => operation()

test('DataTask captures the revision at acquisition and forwards a one-shot field continuation', () => {
  let revision = 7
  let data = { url: 'https://example.test/new', title: '' }
  const operations = []
  const scope = new InstanceScope({ staged: false, generation: 1 })
  scope.configure({
    currentGeneration: () => 1,
    currentRevision: () => revision,
    health: () => 'ready',
    phase: () => 'idle',
  })
  const context = scope.createAuthority({
    prepareValue,
    readData: () => data,
    updateData(producer, options) {
      operations.push(options)
      data = producer(data)
    },
  })
  const task = context.beginTask()
  revision = 8 // another unrelated action happened while metadata was loading
  assert.equal(task.commit(current => ({ ...current, title: 'Fetched' }), {
    mergeWithPreviousField: 'url',
  }), true)
  assert.equal(data.title, 'Fetched')
  assert.deepEqual(operations, [{
    historyContinuation: { baseRevision: 7, fieldKey: 'url' },
  }])
  assert.equal(task.commit(() => { throw new Error('Task reused') }), false)
  scope.revoke()
})

test('DataTask without an explicit history continuation preserves ordinary updates', () => {
  const scope = new InstanceScope({ staged: false, generation: 1 })
  const updates = []
  scope.configure({ currentGeneration: () => 1, currentRevision: () => 3 })
  const context = scope.createAuthority({
    prepareValue,
    readData: () => ({ value: 1 }),
    updateData(producer, options) {
      updates.push(options)
      assert.deepEqual(producer({ value: 1 }), { value: 2 })
    },
  })
  assert.equal(context.beginTask().commit(current => ({ ...current, value: 2 })), true)
  assert.deepEqual(updates, [undefined])
  scope.revoke()
})

test('revoked or invalid DataTask continuation cannot authorize a mutation', () => {
  const scope = new InstanceScope({ staged: false, generation: 1 })
  scope.configure({ currentGeneration: () => 1, currentRevision: () => 3 })
  let writes = 0
  const context = scope.createAuthority({
    prepareValue,
    readData: () => ({ url: 'https://example.test/new' }),
    updateData() { writes++ },
  })
  const invalid = context.beginTask()
  assert.throws(() => invalid.commit(x => x, { mergeWithPreviousField: '' }), TypeError)
  assert.equal(writes, 0)
  invalid.cancel()
  const retired = context.beginTask()
  scope.setReadOnly(true)
  assert.equal(retired.signal.aborted, true)
  assert.equal(retired.commit(x => x, { mergeWithPreviousField: 'url' }), false)
  assert.equal(writes, 0)
  scope.revoke()
})

for (const order of ['older-first', 'newer-first']) {
  test('concurrent tasks retain their own acquisition revision and use the latest accepted data (' + order + ')', () => {
    let revision = 7
    let data = { value: 0, label: 'initial' }
    const accepted = [], inputs = []
    const scope = new InstanceScope({ generation: 1 })
    scope.configure({ currentGeneration: () => 1, currentRevision: () => revision })
    const context = scope.createAuthority({
      prepareValue,
      readData: () => data,
      updateData(producer, options, assertOwner) {
        const candidate = producer(data)
        assertOwner()
        data = candidate
        accepted.push({ options, data: structuredClone(candidate) })
        revision++
      },
    })
    const older = context.beginTask()
    revision = 9
    data = { value: 20, label: 'intervening edit' }
    const newer = context.beginTask()
    revision = 12
    data = { value: 30, label: 'latest edit' }

    // An option failure does not consume the task or recapture its revision.
    const fault = new Error('invalid option capture')
    assert.throws(() => older.commit(() => {
      throw new Error('unexpected producer')
    }, { get mergeWithPreviousField() { throw fault } }), error => error === fault)
    assert.equal(older.signal.aborted, false)
    assert.equal(newer.signal.aborted, false)
    assert.deepEqual(accepted, [])
    const operations = order === 'older-first'
      ? [[older, 7, 'older', 1], [newer, 9, 'newer', 2]]
      : [[newer, 9, 'newer', 2], [older, 7, 'older', 1]]
    let expectedValue = 30
    for (const [task, baseRevision, fieldKey, increment] of operations) {
      let reads = 0
      const previous = { value: expectedValue, label: 'latest edit' }
      assert.equal(task.commit(current => {
        inputs.push(structuredClone(current))
        assert.deepEqual(current, previous)
        assert.equal(Object.isFrozen(current), true)
        return { ...current, value: current.value + increment }
      }, { get mergeWithPreviousField() { reads++; return fieldKey } }), true)
      expectedValue += increment
      assert.equal(reads, 1)
      assert.deepEqual(context.getData(), { value: expectedValue, label: 'latest edit' })
      assert.deepEqual(accepted.at(-1), {
        options: { historyContinuation: { baseRevision, fieldKey } },
        data: { value: expectedValue, label: 'latest edit' },
      })
      assert.equal(task.signal.aborted, false)
      assert.equal(task.commit(() => { throw new Error('repeated producer') }), false)
    }
    assert.equal(inputs.length, 2)
    assert.equal(accepted.length, 2)
    assert.equal(revision, 14)
    scope.revoke()
    assert.equal(older.signal.aborted, false, 'accepted task must not be aborted by later scope retirement')
    assert.equal(newer.signal.aborted, false)
  })
}

test('retirement during result capture consumes only the affected task before publication', () => {
  const scope = new InstanceScope({ generation: 1 })
  scope.configure({ currentGeneration: () => 1, currentRevision: () => 5 })
  let data = { value: 1 }
  const accepted = [], dispatches = []
  const context = scope.createAuthority({
    prepareValue,
    readData: () => data,
    updateData(producer, options, assertOwner) {
      dispatches.push(options)
      // This adapter models the host's candidate capture followed by its
      // explicit owner check immediately before canonical publication.
      const candidate = structuredClone({ ...producer(data) })
      assertOwner()
      data = candidate
      accepted.push(candidate)
    },
  })
  const retired = context.beginTask()
  const sibling = context.beginTask()
  let captures = 0, producers = 0
  assert.throws(() => retired.commit(current => {
    producers++
    assert.deepEqual(current, { value: 1 })
    return { get value() { captures++; retired.cancel(); return 2 } }
  }, { mergeWithPreviousField: 'value' }), error => error?.name === 'AbortError')
  assert.equal(captures, 1)
  assert.equal(producers, 1)
  assert.equal(retired.signal.aborted, true)
  assert.equal(sibling.signal.aborted, false)
  assert.deepEqual(context.getData(), { value: 1 })
  assert.deepEqual(accepted, [])
  assert.equal(retired.commit(() => { throw new Error('retired producer retried') }), false)
  assert.equal(sibling.commit(current => ({ value: current.value + 2 })), true)
  assert.deepEqual(context.getData(), { value: 3 })
  assert.deepEqual(accepted, [{ value: 3 }])
  assert.deepEqual(dispatches, [{ historyContinuation: { baseRevision: 5, fieldKey: 'value' } }, undefined])
  assert.equal(sibling.signal.aborted, false)
  scope.revoke()
  assert.equal(sibling.signal.aborted, false)
})
