import assert from 'node:assert/strict'
import test from 'node:test'
import { setImmediate } from 'node:timers/promises'

import { ChangeNotifier } from './ChangeNotifier.js'

// A controlled timer host proves when the persistence source was entered.
// Calling a captured callback also models work already queued by the host.
function controlledTimers() {
  const pending = new Map(), registrations = []
  let next = 0
  const host = {
    setTimeout(callback, delay) {
      const handle = ++next
      registrations.push({ handle, delay })
      pending.set(handle, callback)
      return handle
    },
    clearTimeout(handle) { pending.delete(handle) },
  }
  return { host, pending, registrations, fire(handle) {
    const callback = pending.get(handle)
    assert.equal(typeof callback, 'function', 'the requested timer must still be pending')
    pending.delete(handle)
    return callback()
  } }
}

test('destroy suppresses an onChange callback whose save is already in flight', async t => {
  const timers = controlledTimers(), seen = []
  let resolveSave, saves = 0
  const save = new Promise(resolve => { resolveSave = resolve })
  const notifier = new ChangeNotifier(() => { saves++; return save }, data => seen.push(data), 0, timers.host)
  t.after(() => notifier.destroy())
  notifier.schedule()
  const running = timers.fire(1)
  assert.equal(saves, 1, 'save must be in flight before destruction')
  notifier.destroy()
  resolveSave({ version: 'test', blocks: [] })
  await running
  assert.deepEqual(seen, [])
  assert.equal(timers.pending.size, 0)
})

test('a newer scheduled save suppresses an older result that settles later', async t => {
  const timers = controlledTimers(), resolvers = [], seen = []
  const notifier = new ChangeNotifier(
    () => new Promise(resolve => { resolvers.push(resolve) }),
    data => seen.push(data), 0, timers.host,
  )
  t.after(() => notifier.destroy())
  notifier.schedule()
  const older = timers.fire(1)
  assert.equal(resolvers.length, 1)
  notifier.schedule()
  const newer = timers.fire(2)
  assert.equal(resolvers.length, 2)
  const latest = { version: 'new', blocks: [] }
  resolvers[1](latest)
  await newer
  resolvers[0]({ version: 'old', blocks: [] })
  await older
  assert.deepEqual(seen, [latest])
  assert.equal(timers.pending.size, 0)
})


for (const outcome of ['fulfilled', 'rejected']) {
  test(`a ${outcome} retired save cannot notify during the successor debounce interval`, async t => {
    const timers = controlledTimers(), outstanding = [], seen = [], errors = []
    const notifier = new ChangeNotifier(
      () => new Promise((resolve, reject) => outstanding.push({ resolve, reject })),
      data => seen.push(data), 73, timers.host, error => errors.push(error),
    )
    t.after(() => notifier.destroy())
    notifier.schedule()
    const retired = timers.fire(1)
    assert.equal(outstanding.length, 1)
    notifier.schedule()
    assert.deepEqual([...timers.pending.keys()], [2])
    if (outcome === 'fulfilled') outstanding[0].resolve({ version: 'retired', blocks: [] })
    else outstanding[0].reject(new Error('Retired save failed'))
    await retired
    assert.deepEqual(seen, [])
    assert.deepEqual(errors, [])
    assert.equal(outstanding.length, 1, 'successor must still be waiting for its debounce interval')
    assert.deepEqual([...timers.pending.keys()], [2])
    const successor = timers.fire(2)
    assert.equal(outstanding.length, 2)
    const latest = { version: 'current', blocks: [{ id: 'a', type: 'paragraph', data: { text: 'Latest' } }] }
    outstanding[1].resolve(latest)
    await successor
    assert.deepEqual(seen, [latest])
    assert.deepEqual(errors, [])
    assert.equal(timers.pending.size, 0)
  })
}

test('change debounce uses the supplied timer host instead of ambient timers', async () => {
  const callbacks = []
  const timerHost = {
    setTimeout(callback) { callbacks.push(callback); return 1 },
    clearTimeout() {},
  }
  const originalSetTimeout = globalThis.setTimeout
  globalThis.setTimeout = () => { throw new Error('ambient setTimeout must not be used') }
  const seen = []
  const notifier = new ChangeNotifier(
    () => ({ version: 'owned', blocks: [] }),
    data => seen.push(data.version),
    0,
    timerHost,
  )
  try {
    notifier.schedule()
  } finally {
    globalThis.setTimeout = originalSetTimeout
  }
  assert.equal(callbacks.length, 1)
  await callbacks[0]()
  assert.deepEqual(seen, ['owned'])
  notifier.destroy()
})


test('change observer failures are routed through the configured error sink', async () => {
  const callbacks = []
  const timerHost = {
    setTimeout(callback) { callbacks.push(callback); return 1 },
    clearTimeout() {},
  }
  const errors = []
  const notifier = new ChangeNotifier(
    () => ({ version: 'test', blocks: [] }),
    async () => { throw new TypeError('observer failed') },
    0,
    timerHost,
    error => errors.push(error),
  )

  notifier.schedule()
  await callbacks[0]()
  await Promise.resolve()

  assert.equal(errors.length, 1)
  assert.equal(errors[0]?.name, 'TypeError')
  assert.equal(errors[0]?.message, 'observer failed')
  notifier.destroy()
})

test('async onChange rejection is contained by the notifier', async () => {
  const callbacks = []
  const timerHost = {
    setTimeout(callback) { callbacks.push(callback); return 1 },
    clearTimeout() {},
  }
  let warnings = 0
  const previousWarn = console.warn
  console.warn = () => { warnings++ }
  const notifier = new ChangeNotifier(
    () => ({ version: 'test', blocks: [] }),
    async () => { throw new Error('async callback failed') },
    0,
    timerHost,
  )

  try {
    notifier.schedule()
    await callbacks[0]()
    await Promise.resolve()
  } finally {
    notifier.destroy()
    console.warn = previousWarn
  }

  assert.equal(warnings, 1)
})

test('superseded and destroyed debounce callbacks cannot save or cancel the next timer lease', async () => {
  const callbacks = []
  const cleared = []
  const timerHost = {
    setTimeout(callback) { callbacks.push(callback); return callbacks.length },
    clearTimeout(handle) { cleared.push(handle) },
  }
  let saves = 0
  const notifier = new ChangeNotifier(
    () => { saves++; return { version: 'test', blocks: [] } },
    () => {},
    0,
    timerHost,
  )

  notifier.schedule()
  notifier.schedule()
  // Model a timer callback already queued when the host receives clearTimeout.
  await callbacks[0]()
  notifier.destroy()
  await callbacks[1]()

  assert.equal(saves, 0, 'neither retired callback can invoke the persistence source')
  assert.deepEqual(cleared, [1, 2], 'a stale callback must not erase the current timer handle')
})

test('rejected superseded save does not report stale errors after a newer change', async () => {
  const callbacks = []
  const outstanding = []
  const errors = []
  const versions = []
  const timerHost = {
    setTimeout(callback) { callbacks.push(callback); return callbacks.length },
    clearTimeout() {},
  }
  const notifier = new ChangeNotifier(
    () => new Promise((resolve, reject) => outstanding.push({ resolve, reject })),
    data => versions.push(data.version),
    0,
    timerHost,
    error => errors.push(error),
  )

  notifier.schedule()
  const older = callbacks[0]()
  notifier.schedule()
  const newer = callbacks[1]()
  outstanding[1].resolve({ version: 'new', blocks: [] })
  await newer
  outstanding[0].reject(new Error('retired save'))
  await older

  assert.deepEqual(versions, ['new'])
  assert.deepEqual(errors, [])
  notifier.destroy()
})

test('destroy suppresses late save and observer rejections after their work has started', async t => {
  const timers = controlledTimers(), errors = [], saveNotifications = []
  let rejectSave
  const notifier = new ChangeNotifier(
    () => new Promise((_, reject) => { rejectSave = reject }),
    data => saveNotifications.push(data),
    0, timers.host, error => errors.push(error),
  )
  t.after(() => notifier.destroy())
  notifier.schedule()
  const pending = timers.fire(1)
  assert.equal(typeof rejectSave, 'function', 'save must have started before destruction')
  notifier.destroy()
  rejectSave(new Error('retired save'))
  await pending
  assert.deepEqual(errors, [])
  assert.deepEqual(saveNotifications, [])

  let rejectObserver
  const seen = []
  const snapshot = { version: 'test', blocks: [] }
  const observerNotifier = new ChangeNotifier(
    () => snapshot,
    data => {
      seen.push(data)
      return new Promise((_, reject) => { rejectObserver = reject })
    },
    0, timers.host, error => errors.push(error),
  )
  t.after(() => observerNotifier.destroy())
  observerNotifier.schedule()
  const observing = timers.fire(2)
  await setImmediate()
  assert.deepEqual(seen, [snapshot], 'observer must have started before destruction')
  assert.equal(typeof rejectObserver, 'function')
  observerNotifier.destroy()
  rejectObserver(new Error('retired observer'))
  await observing
  assert.deepEqual(errors, [])
  assert.deepEqual(seen, [snapshot])
})

test('throwing error sink cannot reject a scheduled notification task', async () => {
  const callbacks = []
  const timerHost = {
    setTimeout(callback) { callbacks.push(callback); return callbacks.length },
    clearTimeout() {},
  }
  const warnings = []
  const previousWarn = console.warn
  const notifier = new ChangeNotifier(
    () => { throw new Error('save failed') },
    () => {},
    0,
    timerHost,
    () => { throw new Error('sink failed') },
  )
  try {
    console.warn = (...args) => warnings.push(args)
    notifier.schedule()
    await assert.doesNotReject(callbacks[0]())
    assert.equal(warnings.length, 1)
    assert.match(warnings[0][0], /Error sink failed/)
  } finally {
    notifier.destroy()
    console.warn = previousWarn
  }
})

test('rejected asynchronous error sink is observed without rejecting timer task', async () => {
  const callbacks = []
  const timerHost = {
    setTimeout(callback) { callbacks.push(callback); return callbacks.length },
    clearTimeout() {},
  }
  const warnings = []
  const previousWarn = console.warn
  const notifier = new ChangeNotifier(
    () => { throw new Error('save failed') },
    () => {},
    0,
    timerHost,
    async () => { throw new Error('async error sink failed') },
  )
  try {
    console.warn = (...args) => warnings.push(args)
    notifier.schedule()
    await assert.doesNotReject(callbacks[0]())
    for (let index = 0; index < 4; index++) await Promise.resolve()
    assert.equal(warnings.length, 1)
    assert.match(warnings[0][0], /Error sink failed/)
  } finally {
    notifier.destroy()
    console.warn = previousWarn
  }
})
test('reentrant timer registration cannot orphan the newer debounce', () => {
  const liveTimers = new Map()
  const cleared = []
  let issued = 0
  let notifier
  const host = {
    setTimeout(callback) {
      const id = ++issued
      liveTimers.set(id, callback)
      if (id === 1) notifier.schedule()
      return id
    },
    clearTimeout(id) {
      cleared.push(id)
      liveTimers.delete(id)
    },
  }
  notifier = new ChangeNotifier(
    () => ({ version: 'test', blocks: [] }), () => {}, 100, host,
  )
  notifier.schedule()
  assert.deepEqual([...liveTimers.keys()], [2],
    'outer timer registration retained an obsolete timer after a newer schedule')
  notifier.destroy()
  assert.deepEqual([...liveTimers.keys()], [],
    'destroy must release the latest timer even after synchronous reentry')
  assert.deepEqual(cleared, [1, 2],
    'stale outer timer and current inner timer must each be released once')
})

test('destroy during timer registration releases the returned unowned timer', () => {
  const liveTimers = new Set()
  let notifier
  const host = {
    setTimeout() {
      liveTimers.add(1)
      notifier.destroy()
      return 1
    },
    clearTimeout(id) { liveTimers.delete(id) },
  }
  notifier = new ChangeNotifier(
    () => ({ version: 'test', blocks: [] }), () => {}, 100, host,
  )
  notifier.schedule()
  assert.deepEqual([...liveTimers], [],
    'destroy invoked during registration left a timer holding a retired editor')
})
test('reentrant timer cancellation does not clear the same lease twice', () => {
  const pending = new Set()
  const cancelled = []
  let created = 0
  let nested = false
  let notifier
  const host = {
    setTimeout() {
      const id = ++created
      pending.add(id)
      return id
    },
    clearTimeout(id) {
      cancelled.push(id)
      pending.delete(id)
      if (!nested) {
        nested = true
        notifier.schedule()
      }
    },
  }
  notifier = new ChangeNotifier(
    () => ({ version: 'test', blocks: [] }), () => {}, 100, host,
  )
  notifier.schedule()
  notifier.schedule()
  assert.equal(created, 2, 'superseded scheduler allocated a stale extra timer')
  assert.deepEqual(cancelled, [1], 'the old timer was canceled more than once')
  assert.deepEqual([...pending], [2])
  notifier.destroy()
  assert.deepEqual(cancelled, [1, 2])
  assert.deepEqual([...pending], [])
})
test('an already-fired synchronous timer does not remain pending', async t => {
  const cleared = [], seen = []
  let running
  const timerHost = {
    setTimeout(callback) {
      running = callback()
      return 1
    },
    clearTimeout(id) { cleared.push(id) },
  }
  const snapshot = { version: 'test', blocks: [] }
  const notifier = new ChangeNotifier(() => snapshot, data => seen.push(data), 0, timerHost)
  t.after(() => notifier.destroy())
  notifier.schedule()
  await running
  assert.deepEqual(seen, [snapshot])
  notifier.destroy()
  assert.deepEqual(cleared, [], 'an already-completed callback must not leave a cancellable timer lease')
})

test('reentrant destruction through timer cancellation is idempotent', () => {
  const cleared = []
  let notifier
  const host = {
    setTimeout() { return 1 },
    clearTimeout(id) {
      cleared.push(id)
      if (cleared.length === 1) notifier.destroy()
    },
  }
  notifier = new ChangeNotifier(
    () => ({ version: 'test', blocks: [] }), () => {}, 100, host,
  )
  notifier.schedule()
  notifier.destroy()
  notifier.destroy()
  assert.deepEqual(cleared, [1],
    'the reentrant destructor canceled the same timer more than once')
})


test('throwing console diagnostics cannot reject notification timers', async () => {
  const callbacks = []
  const host = {
    setTimeout(callback) { callbacks.push(callback); return callbacks.length },
    clearTimeout() {},
  }
  const oldWarn = console.warn
  let warnings = 0
  console.warn = () => {
    warnings++
    throw new Error('diagnostic console is unavailable')
  }
  const notifier = new ChangeNotifier(
    () => { throw new Error('save failed') },
    () => {},
    0,
    host,
  )
  const observerNotifier = new ChangeNotifier(
    () => ({ version: 'current', blocks: [] }),
    () => { throw new Error('change observer failed') },
    0,
    host,
  )

  try {
    notifier.schedule()
    observerNotifier.schedule()
    await assert.doesNotReject(callbacks[0](),
      'a thrown warning replaced the original save failure')
    await assert.doesNotReject(callbacks[1](),
      'a thrown warning escaped the asynchronous observer boundary')
    assert.equal(warnings, 2)
  } finally {
    notifier.destroy()
    observerNotifier.destroy()
    console.warn = oldWarn
  }
})


test('a throwing timer cancellation does not block a newer saved notification', async () => {
  const callbacks = []
  const cleared = []
  const host = {
    setTimeout(callback) { callbacks.push(callback); return callbacks.length },
    clearTimeout(id) {
      cleared.push(id)
      throw new Error('owner window timer cleanup failed')
    },
  }
  const seen = []
  let saves = 0
  const notifier = new ChangeNotifier(
    () => { saves++; return { version: 'current', blocks: [] } },
    data => seen.push(data.version),
    0,
    host,
  )
  try {
    notifier.schedule()
    assert.doesNotThrow(() => notifier.schedule(),
      'a failing clearTimeout prevented the successor notification')
    await callbacks[0]()
    assert.equal(saves, 0, 'a canceled but still queued timer saved stale data')
    assert.equal(callbacks.length, 2)
    await callbacks[1]()
    assert.deepEqual(seen, ['current'])
    assert.deepEqual(cleared, [1])
  } finally {
    notifier.destroy()
  }
})

test('destroying a notifier is safe when host clearTimeout itself throws', async () => {
  const callbacks = []
  let cancellations = 0
  let saves = 0
  const host = {
    setTimeout(callback) { callbacks.push(callback); return 1 },
    clearTimeout() {
      cancellations++
      throw new Error('dead timer realm')
    },
  }
  const notifier = new ChangeNotifier(
    () => { saves++; return { version: 'test', blocks: [] } },
    () => {},
    0,
    host,
  )
  notifier.schedule()
  assert.doesNotThrow(() => notifier.destroy())
  assert.doesNotThrow(() => notifier.destroy())
  await callbacks[0]()
  assert.equal(cancellations, 1)
  assert.equal(saves, 0, 'retired timer callback saved after failed cancellation')
})


test('failed timer registration cannot publish an unowned notification callback', async () => {
  const errors = []
  let registration = 0
  let abandoned
  let successor
  let saves = 0
  const host = {
    setTimeout(callback) {
      registration++
      if (registration === 1) {
        // An owner adapter can enqueue work before discovering that timer
        // installation failed. This callback has no cancellable handle.
        abandoned = callback
        throw new Error('timer registration failed')
      }
      successor = callback
      return registration
    },
    clearTimeout() {},
  }
  const seen = []
  const notifier = new ChangeNotifier(
    () => { saves++; return { version: 'current', blocks: [] } },
    data => seen.push(data.version),
    0,
    host,
    error => errors.push(error),
  )
  try {
    assert.doesNotThrow(() => notifier.schedule())
    assert.equal(errors.length, 1)
    assert.match(errors[0].message, /timer registration failed/)
    await abandoned()
    assert.equal(saves, 0, 'unowned timer wrote a snapshot after registration failure')
    notifier.schedule()
    await successor()
    assert.equal(saves, 1)
    assert.deepEqual(seen, ['current'])
  } finally {
    notifier.destroy()
  }
})

test('a throwing timer host and throwing diagnostics do not escape schedule', () => {
  const originalWarn = console.warn
  let attempts = 0
  console.warn = () => {
    attempts++
    throw new Error('diagnostic console is unavailable')
  }
  const notifier = new ChangeNotifier(
    () => ({ version: 'current', blocks: [] }),
    () => {},
    0,
    {
      setTimeout() { throw new Error('timers are unavailable') },
      clearTimeout() {},
    },
  )
  try {
    assert.doesNotThrow(() => notifier.schedule())
    assert.equal(attempts, 1)
  } finally {
    notifier.destroy()
    console.warn = originalWarn
  }
})

test('debounce forwards the configured delay and snapshot and does not allocate without an observer', async t => {
  const timers = controlledTimers(), seen = []
  let saves = 0
  const snapshot = { version: '2.0.0', blocks: [{ id: 'a', type: 'paragraph', data: { text: 'Current' } }] }
  const save = () => { saves++; return snapshot }
  const disabled = new ChangeNotifier(save, undefined, 73, timers.host)
  t.after(() => disabled.destroy())
  disabled.schedule()
  assert.deepEqual(timers.registrations, [])
  assert.equal(saves, 0)
  const notifier = new ChangeNotifier(save, data => seen.push(data), 73, timers.host)
  t.after(() => notifier.destroy())
  notifier.schedule()
  notifier.schedule()
  assert.deepEqual(timers.registrations, [{ handle: 1, delay: 73 }, { handle: 2, delay: 73 }])
  assert.deepEqual([...timers.pending.keys()], [2])
  assert.equal(saves, 0)
  await timers.fire(2)
  assert.equal(saves, 1)
  assert.deepEqual(seen, [snapshot])
  notifier.destroy()
  notifier.schedule()
  assert.equal(timers.registrations.length, 2)
})

test('late rejection of a superseded observer cannot report an error or disturb the next notification', async t => {
  const timers = controlledTimers(), seen = [], errors = []
  const retiredFailure = new Error('Retired observer rejected'), currentFailure = new Error('Current observer rejected')
  let version = 'old', rejectOld, rejectCurrent
  const notifier = new ChangeNotifier(() => ({ version, blocks: [] }), data => {
    seen.push(data.version)
    if (data.version === 'old') return new Promise((_, reject) => { rejectOld = reject })
    if (data.version === 'current') return new Promise((_, reject) => { rejectCurrent = reject })
  }, 0, timers.host, error => errors.push(error))
  t.after(() => notifier.destroy())
  notifier.schedule()
  const older = timers.fire(1)
  await Promise.resolve()
  assert.deepEqual(seen, ['old'])
  version = 'current'
  notifier.schedule()
  const current = timers.fire(2)
  await Promise.resolve()
  assert.deepEqual(seen, ['old', 'current'])
  rejectOld(retiredFailure)
  await older
  assert.deepEqual(errors, [])
  rejectCurrent(currentFailure)
  await current
  assert.deepEqual(errors, [currentFailure])
  version = 'successor'
  notifier.schedule()
  await timers.fire(3)
  assert.deepEqual(seen, ['old', 'current', 'successor'])
  assert.deepEqual(errors, [currentFailure])
})

test('a failed outer timer registration cannot invalidate a successfully registered successor', async t => {
  const timers = controlledTimers(), errors = [], seen = []
  let notifier, orphan, first = true
  const failure = new Error('Retired registration failed')
  const host = {
    setTimeout(callback, delay) {
      if (first) {
        first = false
        orphan = callback
        notifier.schedule()
        throw failure
      }
      return timers.host.setTimeout(callback, delay)
    },
    clearTimeout: timers.host.clearTimeout,
  }
  let saves = 0
  notifier = new ChangeNotifier(() => ({ version: String(++saves), blocks: [] }), data => seen.push(data.version), 10, host, error => errors.push(error))
  t.after(() => notifier.destroy())
  assert.doesNotThrow(() => notifier.schedule())
  assert.deepEqual(errors, [])
  assert.deepEqual(timers.registrations, [{ handle: 1, delay: 10 }])
  await orphan()
  assert.equal(saves, 0)
  await timers.fire(1)
  assert.deepEqual(seen, ['1'])
  assert.deepEqual(errors, [])
})
