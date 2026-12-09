import assert from 'node:assert/strict'
import test from 'node:test'
import { setImmediate } from 'node:timers/promises'
import { LifecycleScope } from './LifecycleScope.js'

test('lifecycle scope destroys resources once in reverse order', () => {
  const order = []
  const scope = new LifecycleScope()
  scope.register({ destroy() { order.push('first') } })
  scope.register({ destroy() { order.push('second') } })
  scope.destroy()
  scope.destroy()
  assert.deepEqual(order, ['second', 'first'])
})

test('registering after destruction releases the resource immediately', () => {
  let destroyed = 0
  const scope = new LifecycleScope()
  scope.destroy()
  assert.throws(
    () => scope.register({ destroy() { destroyed++ } }),
    /destroyed lifecycle scope/,
  )
  assert.equal(destroyed, 1)
})

test('LifecycleScope routes cleanup failures through its error sink and keeps destroying', () => {
  const errors = []
  const calls = []
  const scope = new LifecycleScope(error => errors.push(error.message))
  scope.register({ destroy() { calls.push('first') } })
  scope.register({ destroy() { calls.push('broken'); throw new Error('cleanup failed') } })
  scope.register({ destroy() { calls.push('last') } })

  assert.doesNotThrow(() => scope.destroy())
  assert.deepEqual(calls, ['last', 'broken', 'first'])
  assert.deepEqual(errors, ['cleanup failed'])
})

test('a throwing error sink cannot interrupt the remaining reverse-order cleanup', () => {
  const calls = []
  const scope = new LifecycleScope(() => {
    calls.push('sink')
    throw new Error('error sink failed')
  })
  scope.register({ destroy() { calls.push('first') } })
  scope.register({ destroy() { calls.push('broken'); throw new Error('cleanup failed') } })
  scope.register({ destroy() { calls.push('last') } })
  const warn = console.warn
  try {
    console.warn = () => {}
    assert.doesNotThrow(() => scope.destroy())
  } finally { console.warn = warn }
  scope.destroy()
  assert.deepEqual(calls, ['last', 'broken', 'sink', 'first'])
})

test('a late rejection from the error sink is reported without interrupting cleanup', async t => {
  const errors = [], warnings = [], destroyed = []
  const resourceFailure = new Error('resource failed')
  const sinkFailure = new Error('async sink failed')
  let reject
  const pending = new Promise((_, no) => { reject = no })
  const scope = new LifecycleScope(error => { errors.push(error); return pending })
  scope.register({ destroy() { destroyed.push('broken'); throw resourceFailure } })
  scope.register({ destroy() { destroyed.push('other released') } })
  t.mock.method(console, 'warn', (...args) => warnings.push(args))
  scope.destroy()
  assert.deepEqual(destroyed, ['other released', 'broken'])
  assert.equal(errors.length, 1)
  assert.equal(errors[0], resourceFailure)
  assert.deepEqual(warnings, [], 'a pending sink must not be reported as a rejection')
  reject(sinkFailure)
  await setImmediate()
  assert.equal(warnings.length, 1)
  assert.equal(warnings[0][1], sinkFailure)
  scope.destroy()
  assert.deepEqual(destroyed, ['other released', 'broken'])
  assert.equal(errors.length, 1)
})

test('late registration failure still reports the destroyed-scope contract', () => {
  const errors = []
  const scope = new LifecycleScope(error => errors.push(error.message))
  scope.destroy()
  assert.throws(
    () => scope.register({ destroy() { throw new Error('late cleanup failed') } }),
    /Cannot register a resource in a destroyed lifecycle scope/,
  )
  assert.deepEqual(errors, ['late cleanup failed'])
})

for (const outcome of ['fulfilled', 'rejected']) {
  test(`a ${outcome} asynchronous disposer cannot delay remaining cleanup or hide the synchronous contract failure`, async () => {
    const destroyed = [], errors = []
    const failure = new Error('late disposer failure')
    let resolve, reject
    const pending = new Promise((yes, no) => { resolve = yes; reject = no })
    const scope = new LifecycleScope(error => errors.push(error))
    scope.register({ destroy() { destroyed.push('first') } })
    scope.register({ destroy() { destroyed.push('async'); return pending } })
    scope.register({ destroy() { destroyed.push('last') } })
    assert.doesNotThrow(() => scope.destroy())
    // Observe the synchronous boundary before the deferred disposer settles.
    assert.deepEqual(destroyed, ['last', 'async', 'first'])
    assert.equal(errors.length, 1)
    assert.ok(errors[0] instanceof TypeError)
    assert.match(errors[0].message, /must complete synchronously/)
    if (outcome === 'fulfilled') resolve()
    else reject(failure)
    await setImmediate()
    assert.equal(errors.length, outcome === 'fulfilled' ? 1 : 2)
    if (outcome === 'rejected') assert.equal(errors[1], failure)
    scope.destroy()
    assert.deepEqual(destroyed, ['last', 'async', 'first'])
  })
}

test('registration returns the owned resource without disposing it before the scope retires', () => {
  const scope = new LifecycleScope(), released = []
  const resource = { destroy() { released.push(this) } }
  assert.equal(scope.register(resource), resource)
  assert.deepEqual(released, [])
  scope.destroy()
  assert.equal(released.length, 1)
  assert.equal(released[0], resource)
})

test('reentrant cleanup cannot reopen a retired scope or release an existing resource twice', () => {
  const calls = [], errors = [], denials = []
  const lateFailure = new Error('Late cleanup failure')
  const scope = new LifecycleScope(error => errors.push(error))
  scope.register({ destroy() { calls.push('earlier') } })
  scope.register({ destroy() {
    calls.push('current')
    const late = { destroy() { calls.push('late'); throw lateFailure } }
    try { scope.register(late) } catch (error) { denials.push(error) }
    scope.destroy()
  } })
  scope.destroy()
  assert.deepEqual(calls, ['current', 'late', 'earlier'])
  assert.equal(denials.length, 1)
  assert.match(denials[0].message, /Cannot register a resource in a destroyed lifecycle scope/)
  assert.equal(errors.length, 1)
  assert.equal(errors[0], lateFailure)
  scope.destroy()
  assert.deepEqual(calls, ['current', 'late', 'earlier'])
})

test('an error observer may attempt a late registration but cannot restore its retired scope', () => {
  const calls = [], errors = [], denials = []
  const failure = new Error('Cleanup failure')
  const scope = new LifecycleScope(error => {
    errors.push(error)
    try { scope.register({ destroy() { calls.push('late') } }) } catch (error) { denials.push(error) }
    scope.destroy()
  })
  scope.register({ destroy() { calls.push('earlier') } })
  scope.register({ destroy() { calls.push('broken'); throw failure } })
  scope.destroy()
  assert.deepEqual(calls, ['broken', 'late', 'earlier'])
  assert.equal(errors.length, 1)
  assert.equal(errors[0], failure)
  assert.equal(denials.length, 1)
  assert.match(denials[0].message, /destroyed lifecycle scope/)
  scope.destroy()
  assert.deepEqual(calls, ['broken', 'late', 'earlier'])
})

test('retiring a child scope releases only its own subscriptions and preserves the parent and sibling', () => {
  const parent = new LifecycleScope(), target = new EventTarget(), events = []
  const subscribe = (scope, label) => {
    const listener = () => events.push(label)
    target.addEventListener('change', listener)
    scope.register({ destroy() { target.removeEventListener('change', listener) } })
  }
  subscribe(parent, 'parent')
  const child = parent.register(new LifecycleScope()), sibling = parent.register(new LifecycleScope())
  subscribe(child, 'child')
  subscribe(sibling, 'sibling')
  try {
    target.dispatchEvent(new Event('change'))
    assert.deepEqual(events, ['parent', 'child', 'sibling'])
    child.destroy()
    target.dispatchEvent(new Event('change'))
    assert.deepEqual(events, ['parent', 'child', 'sibling', 'parent', 'sibling'])
    parent.destroy()
    target.dispatchEvent(new Event('change'))
    assert.deepEqual(events, ['parent', 'child', 'sibling', 'parent', 'sibling'])
  } finally { parent.destroy() }
})

test('unavailable fallback logging cannot interrupt disposal or lose subsequent failure reports', async t => {
  const scope = new LifecycleScope(), released = [], warnings = []
  const original = new Error('Synchronous disposal failure'), late = new Error('Asynchronous disposal failure')
  let reject
  const pending = new Promise((_, no) => { reject = no })
  t.mock.method(console, 'warn', (...args) => { warnings.push(args); throw new Error('Logging unavailable') })
  scope.register({ destroy() { released.push('first') } })
  scope.register({ destroy() { released.push('deferred'); return pending } })
  scope.register({ destroy() { released.push('throwing'); throw original } })
  assert.doesNotThrow(() => scope.destroy())
  assert.deepEqual(released, ['throwing', 'deferred', 'first'])
  assert.equal(warnings.length, 2)
  assert.equal(warnings[0][1], original)
  assert.match(warnings[1][1].message, /must complete synchronously/)
  reject(late)
  await setImmediate()
  assert.equal(warnings.length, 3)
  assert.equal(warnings[2][1], late)
  scope.destroy()
  assert.deepEqual(released, ['throwing', 'deferred', 'first'])
})
