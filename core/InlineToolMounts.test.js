import test from 'node:test'
import assert from 'node:assert/strict'

import { InlineToolMounts } from './InlineToolMounts.js'

const runtime = { prepareExtensionValue: operation => operation() }
function tool(type, callbacks = {}) {
  return {
    type, icon: '<i></i>', title: type,
    isActive() { return true },
    toggle() {},
    ...callbacks,
  }
}

test('failed mount retires both scopes and independently unbinds and destroys all started tools', () => {
  const steps = []
  const first = tool('first', {
    bindSelectionPort(port) { steps.push(port === null ? 'first unbind' : 'first bind') },
    onMount() { steps.push('first mount') },
    destroy() { steps.push('first destroy') },
  })
  const second = tool('second', {
    bindSelectionPort(port) {
      steps.push(port === null ? 'second unbind' : 'second bind')
      if (port === null) throw new Error('unbind failed')
    },
    onMount() { steps.push('second mount'); throw new Error('mount failed') },
    destroy() { steps.push('second destroy') },
  })
  const failures = []
  const mounts = new InlineToolMounts([first, second], runtime, error => failures.push(error.message))
  const [firstLease, secondLease] = mounts.tools
  mounts.start(firstLease, {}, {}, {}, () => steps.push('first revoked'))
  assert.throws(() => mounts.start(secondLease, {}, {}, {}, () => steps.push('second revoked')), /mount failed/)
  mounts.destroy()
  mounts.destroy()
  assert.deepEqual(steps, [
    'first bind', 'first mount', 'second bind', 'second mount',
    'first revoked', 'second revoked',
    'second unbind', 'second destroy', 'first unbind', 'first destroy',
  ])
  assert.deepEqual(failures, ['unbind failed'])
  const next = new InlineToolMounts([first, second], runtime)
  next.destroy()
})

test('one live owner cannot be mounted twice and duplicate sources are rejected before claiming', () => {
  const original = tool('first')
  assert.throws(() => new InlineToolMounts([original, original], runtime), /more than once/)
  const mounted = new InlineToolMounts([original], runtime)
  assert.throws(() => new InlineToolMounts([original], runtime), /already mounted/)
  mounted.destroy()
  const reused = new InlineToolMounts([original], runtime)
  reused.destroy()
})

test('mounted tool snapshots retain original behavior, receiver and metadata', () => {
  let reads = 0
  const received = [], selection = { range: {}, blockId: 'a', text: 'Author text' }
  const button = {}, port = {}, mutations = {}, actionContext = { range: selection.range }
  const panel = {}
  const original = tool('editor', {
    title: 'Format', shortcut: 'Mod+B', tag: 'b', count: 0,
    isActive(value) { received.push(['active', this, value]); return this.count > 0 },
    toggle(value) { received.push(['toggle', this, value]); this.count++ },
    getIcon(active) { received.push(['icon', this, active]); return active ? '<b>active</b>' : '<i>inactive</i>' },
    getTitle(active) { received.push(['title', this, active]); return active ? 'Remove format' : 'Apply format' },
    isDropdownOpen() { return this.count > 0 },
    renderActions(context) { received.push(['actions', this, context]); return panel },
    bindSelectionPort(value) { received.push(['port', this, value]) },
    onMount(element, context) { received.push(['mount', this, element, context]) },
    destroy() { received.push(['destroy', this]) },
  })
  Object.defineProperty(original, 'icon', {
    get() { reads++; return '<i>icon</i>' },
    configurable: true,
  })
  const mounted = new InlineToolMounts([original], runtime)
  try {
    const [snapshot] = mounted.tools
    // Replacing extension methods after registration cannot change behavior.
    for (const name of ['isActive', 'toggle', 'getIcon', 'getTitle', 'isDropdownOpen', 'renderActions', 'bindSelectionPort', 'onMount', 'destroy']) {
      original[name] = () => { throw new Error('Late replacement: ' + name) }
    }
    original.title = 'Later title'
    original.shortcut = 'Mod+I'
    original.tag = 'i'
    assert.deepEqual({ type: snapshot.type, icon: snapshot.icon, title: snapshot.title, shortcut: snapshot.shortcut, tag: snapshot.tag },
      { type: 'editor', icon: '<i>icon</i>', title: 'Format', shortcut: 'Mod+B', tag: 'b' })
    assert.equal(Object.isFrozen(snapshot), true)
    mounted.start(snapshot, port, button, mutations)
    assert.equal(snapshot.isActive(selection), false)
    assert.equal(snapshot.isDropdownOpen(), false)
    assert.equal(snapshot.getIcon(false), '<i>inactive</i>')
    assert.equal(snapshot.getTitle(false), 'Apply format')
    snapshot.toggle(selection)
    assert.equal(snapshot.isActive(selection), true)
    assert.equal(snapshot.isDropdownOpen(), true)
    assert.equal(snapshot.getIcon(true), '<b>active</b>')
    assert.equal(snapshot.getTitle(true), 'Remove format')
    assert.equal(snapshot.renderActions(actionContext), panel)
    assert.equal(original.count, 1)
    assert.equal(reads, 1)
    mounted.destroy()
    assert.equal(received.length, 12)
    assert.ok(received.every(([, receiver]) => receiver === original))
    assert.deepEqual(received.map(([method, , ...args]) => [method, ...args]), [
      ['port', port], ['mount', button, mutations], ['active', selection], ['icon', false], ['title', false],
      ['toggle', selection], ['active', selection], ['icon', true], ['title', true], ['actions', actionContext],
      ['port', null], ['destroy'],
    ])
  } finally { mounted.destroy() }
})

// A rejected acquisition must not start a resource or run its disposer.
test('only a current unstarted tool can be mounted; unstarted claims remain reusable after disposal', () => {
  const calls = []
  const source = tool('first', { onMount() { calls.push('mounted') }, destroy() { calls.push('destroyed') } })
  const unused = tool('unused', { onMount() { calls.push('unused mount') }, destroy() { calls.push('unused destroy') } })
  const a = new InlineToolMounts([source, unused], runtime)
  const b = new InlineToolMounts([tool('other')], runtime)
  const [first, waiting] = a.tools
  try {
    assert.throws(() => a.start(b.tools[0], {}, {}, {}), /mount is not available/)
    assert.deepEqual(calls, [])
    a.start(first, {}, {}, {})
    assert.throws(() => a.start(first, {}, {}, {}), /mount is not available/)
    assert.deepEqual(calls, ['mounted'])
    a.destroy()
    assert.deepEqual(calls, ['mounted', 'destroyed'])
    assert.throws(() => a.start(waiting, {}, {}, {}), /already destroyed/)
    assert.deepEqual(calls, ['mounted', 'destroyed'])
    const reused = new InlineToolMounts([source, unused], runtime)
    try { reused.start(reused.tools[1], {}, {}, {}) } finally { reused.destroy() }
    assert.deepEqual(calls, ['mounted', 'destroyed', 'unused mount', 'unused destroy'])
  } finally { a.destroy(); b.destroy() }
})

test('invalid tool metadata fails before a claim, allowing corrected reuse', () => {
  const invalid = tool('format')
  invalid.icon = 7
  assert.throws(() => new InlineToolMounts([invalid], runtime), /icon must be a string/)
  invalid.icon = '<b></b>'
  const mounted = new InlineToolMounts([invalid], runtime)
  mounted.destroy()
})

test('each failed destroy is contained without hiding later lifecycle cleanup', () => {
  const steps = []
  const errors = []
  const first = tool('first', { destroy() { steps.push('first'); throw new Error('first failed') } })
  const second = tool('second', { destroy() { steps.push('second'); throw new Error('second failed') } })
  const mounted = new InlineToolMounts([first, second], runtime, error => errors.push(error.message))
  for (const t of mounted.tools) mounted.start(t, null, {}, {})
  mounted.destroy()
  assert.deepEqual(steps, ['second', 'first'])
  assert.deepEqual(errors, ['second failed', 'first failed'])
})

test('extension cleanup runs under observation authority and independently completes', () => {
  let observing = false
  const runtimeWithObservation = {
    prepareExtensionValue: operation => operation(),
    observeExtension(operation) {
      assert.equal(observing, false)
      observing = true
      try { return operation() }
      finally { observing = false }
    },
  }
  const calls = []
  const first = tool('first', {
    bindSelectionPort(port) {
      if (port === null) {
        assert.equal(observing, true)
        calls.push('first unbind')
        throw new Error('unbinding failed')
      }
    },
    destroy() { assert.equal(observing, true); calls.push('first destroy') },
  })
  const second = tool('second', {
    destroy() { assert.equal(observing, true); calls.push('second destroy') },
  })
  const errors = []
  const mounts = new InlineToolMounts([first, second], runtimeWithObservation, error => errors.push(error.message))
  for (const item of mounts.tools) mounts.start(item, {}, {}, {})
  mounts.destroy()
  assert.deepEqual(calls, ['second destroy', 'first unbind', 'first destroy'])
  assert.deepEqual(errors, ['unbinding failed'])
})

test('all inline tool sources are reserved before reading extension metadata', () => {
  const first = tool('first')
  const shared = tool('shared')
  let attempts = 0
  Object.defineProperty(first, 'icon', {
    configurable: true,
    get() {
      attempts++
      // Another editor/toolbar may be constructed synchronously by a getter.
      // It cannot acquire an instance reserved by this construction.
      assert.throws(() => new InlineToolMounts([shared], runtime), /already mounted/)
      return '<i>first</i>'
    },
  })
  const mounted = new InlineToolMounts([first, shared], runtime)
  assert.equal(attempts, 1)
  assert.deepEqual(mounted.tools.map(entry => entry.type), ['first', 'shared'])
  mounted.destroy()

  // Neither reservation may survive the owner's teardown.
  const reused = new InlineToolMounts([shared], runtime)
  reused.destroy()
})

test('failed later tool metadata capture releases every earlier reservation', () => {
  const first = tool('first')
  const second = tool('second')
  second.icon = null
  assert.throws(
    () => new InlineToolMounts([first, second], runtime),
    /icon must be a string/,
  )
  second.icon = '<i>second</i>'
  const mounted = new InlineToolMounts([first, second], runtime)
  assert.deepEqual(mounted.tools.map(entry => entry.type), ['first', 'second'])
  mounted.destroy()
})

test('synchronous revocation during port binding prevents an onMount on a destroyed owner', () => {
  const calls = []
  let mounts
  const source = tool('reentrant', {
    bindSelectionPort(port) {
      calls.push(port === null ? 'unbind' : 'bind')
      if (port !== null) mounts.destroy()
    },
    onMount() { calls.push('mounted after revocation') },
    destroy() { calls.push('destroy') },
  })
  mounts = new InlineToolMounts([source], runtime)
  mounts.start(mounts.tools[0], {}, {}, {}, () => calls.push('revoke'))
  assert.deepEqual(calls, ['bind', 'revoke', 'unbind', 'destroy'])
  mounts.destroy()
  const reused = new InlineToolMounts([source], runtime)
  reused.destroy()
})

test('inline mount callbacks run inside the observation guard and cannot mutate the document', () => {
  let observing = false
  let forbiddenMutations = 0
  let observedCalls = 0
  const guardedRuntime = {
    prepareExtensionValue: operation => operation(),
    observeExtension(operation) {
      assert.equal(observing, false, 'nested observation guard leaked')
      observing = true
      try { return operation() }
      finally { observing = false }
    },
  }
  const attemptMutation = () => {
    if (observing) return // a real DocumentRuntime rejects this operation
    forbiddenMutations++
  }
  const source = tool('mount-guard', {
    bindSelectionPort(port) {
      if (port !== null) {
        observedCalls++
        attemptMutation()
      }
    },
    onMount() {
      observedCalls++
      attemptMutation()
    },
  })
  const mounts = new InlineToolMounts([source], guardedRuntime)
  try {
    mounts.start(mounts.tools[0], {}, {}, {})
    assert.equal(observedCalls, 2)
    assert.equal(forbiddenMutations, 0,
      'inline setup hooks escaped observation authority and mutated live editor state')
  } finally { mounts.destroy() }
})

test('thenable inspection after inline mount hooks cannot escape observation authority', () => {
  let observing = false
  let unguarded = 0
  const calls = []
  const runtimeWithObservation = {
    prepareExtensionValue: operation => operation(),
    observeExtension(operation) {
      assert.equal(observing, false)
      observing = true
      try { return operation() }
      finally { observing = false }
    },
  }
  const result = () => ({
    get then() {
      calls.push('then getter')
      if (!observing) unguarded++
      return () => {}
    },
  })
  const source = tool('thenable-acquisition', {
    bindSelectionPort(port) {
      if (port !== null) return result()
    },
  })
  const mounts = new InlineToolMounts([source], runtimeWithObservation)
  try {
    assert.throws(() => mounts.start(mounts.tools[0], {}, {}, {}), /synchronously/)
    assert.deepEqual(calls, ['then getter'])
    assert.equal(unguarded, 0, 'thenable getter from bindSelectionPort escaped observation phase')
  } finally { mounts.destroy() }
})

test('onMount result inspection cannot run mutation-capable getter after the guard exits', () => {
  let observing = false
  let unguarded = 0
  const runtimeWithObservation = {
    prepareExtensionValue: operation => operation(),
    observeExtension(operation) {
      assert.equal(observing, false)
      observing = true
      try { return operation() }
      finally { observing = false }
    },
  }
  const source = tool('thenable-on-mount', {
    onMount() {
      return {
        get then() {
          if (!observing) unguarded++
          return () => {}
        },
      }
    },
  })
  const mounts = new InlineToolMounts([source], runtimeWithObservation)
  try {
    assert.throws(() => mounts.start(mounts.tools[0], {}, {}, {}), /synchronously/)
    assert.equal(unguarded, 0, 'onMount thenable getter was evaluated after observation')
  } finally { mounts.destroy() }
})

test('inline tool teardown examines returned thenables while observation is still active', () => {
  let observing = false
  let unguarded = 0
  const errors = []
  const runtimeWithObservation = {
    prepareExtensionValue: operation => operation(),
    observeExtension(operation) {
      assert.equal(observing, false)
      observing = true
      try { return operation() }
      finally { observing = false }
    },
  }
  const result = () => ({
    get then() {
      if (!observing) unguarded++
      return () => {}
    },
  })
  const source = tool('thenable-cleanup', {
    bindSelectionPort(port) { if (port === null) return result() },
    destroy() { return result() },
  })
  const mounts = new InlineToolMounts([source], runtimeWithObservation, err => errors.push(err.message))
  mounts.start(mounts.tools[0], {}, {}, {})
  mounts.destroy()
  assert.equal(unguarded, 0, 'cleanup thenable getters bypassed observation protection')
  assert.deepEqual(errors, [
    'Extension operation must complete synchronously',
    'Extension operation must complete synchronously',
  ])
})

test('inline mount captures indexed sources exactly once without caller iterator or map', () => {
  const first = tool('first'), second = tool('second')
  const sources = [first, second]
  let reads = 0
  Object.defineProperty(sources, '0', { get() { reads++; return first } })
  sources[Symbol.iterator] = () => { throw new Error('iterator must not run') }
  sources.map = () => { throw new Error('map must not run') }
  const mounts = new InlineToolMounts(sources, runtime)
  assert.deepEqual(mounts.tools.map(item => item.type), ['first', 'second'])
  assert.equal(reads, 1)
  mounts.destroy()
})

test('inline mount cannot overwrite ownership acquired while reading a later array entry', () => {
  const first = tool('first'), second = tool('second')
  const sources = [first, second]
  let other
  Object.defineProperty(sources, '1', { get() {
    other = new InlineToolMounts([first], runtime)
    return second
  } })
  try {
    assert.throws(() => new InlineToolMounts(sources, runtime), /already mounted/)
    assert.throws(() => new InlineToolMounts([first], runtime), /already mounted/)
    assert.deepEqual(other.tools.map(item => item.type), ['first'])
  } finally { other?.destroy() }
  new InlineToolMounts([first, second], runtime).destroy()
})

test('inline mounts reject invalid array lengths before acquiring any source', () => {
  const source = tool('first')
  for (const length of [-1, 0.5, NaN, Infinity, '0', 0x100000000]) {
    let sourceReads = 0
    const sources = new Proxy([source], {
      get(target, key, receiver) {
        if (key === 'length') return length
        if (key === '0') sourceReads++
        return Reflect.get(target, key, receiver)
      },
    })
    assert.throws(() => new InlineToolMounts(sources, runtime), /valid array length/)
    assert.equal(sourceReads, 0, 'Invalid length must be rejected before reading a tool source')
  }
  new InlineToolMounts([source], runtime).destroy()
})


// A retired tool must not strand the other owners when revocation, extension
// cleanup or the error observer itself fails.
test('cleanup remains complete and reports the original failures even if its observer throws', () => {
  const firstSignal = new AbortController(), secondSignal = new AbortController()
  const revokeError = new Error('First authority revoked with an error')
  const unbindError = new Error('Second unbind failed')
  const destroyError = new Error('Second destroy failed')
  const released = [], observed = []
  const first = tool('first', { destroy() {
    released.push(['first', firstSignal.signal.aborted, secondSignal.signal.aborted])
  } })
  const second = tool('second', {
    bindSelectionPort(port) { if (port === null) throw unbindError },
    destroy() {
      released.push(['second', firstSignal.signal.aborted, secondSignal.signal.aborted])
      throw destroyError
    },
  })
  const mounts = new InlineToolMounts([first, second], runtime, error => {
    observed.push(error)
    throw new Error('Diagnostic observer failed')
  })
  try {
    mounts.start(mounts.tools[0], {}, {}, {}, () => { firstSignal.abort(); throw revokeError })
    mounts.start(mounts.tools[1], {}, {}, {}, () => secondSignal.abort())
    assert.doesNotThrow(() => mounts.destroy())
    assert.deepEqual(released, [['second', true, true], ['first', true, true]])
    assert.equal(observed.length, 3)
    assert.ok(observed.includes(revokeError))
    assert.ok(observed.includes(unbindError))
    assert.ok(observed.includes(destroyError))
    mounts.destroy()
    assert.equal(released.length, 2)
    assert.equal(observed.length, 3)
    const successor = new InlineToolMounts([first, second], runtime)
    successor.destroy()
  } finally { mounts.destroy() }
})

for (const hook of ['bindSelectionPort', 'onMount', 'destroy']) {
  test(`late rejection from ${hook} is reported after retirement without stranding a successor`, async t => {
    const failure = new Error('Late extension rejection')
    let reject
    const pending = new Promise((_, no) => { reject = no })
    // Confirm the hook actually returned the deferred result before rejecting it.
    let called = 0
    const source = tool('late', { [hook](port) {
      if (hook === 'bindSelectionPort' && port === null) return
      if (++called === 1) return pending
    } })
    const observed = []
    const mounts = new InlineToolMounts([source], runtime, error => observed.push(error))
    t.after(() => mounts.destroy())
    const start = () => mounts.start(mounts.tools[0], {}, {}, {})
    if (hook === 'destroy') start()
    else assert.throws(start, /must complete synchronously/)
    mounts.destroy()
    assert.equal(called, 1)
    if (hook === 'destroy') assert.match(observed[0]?.message ?? '', /must complete synchronously/)
    else assert.deepEqual(observed, [])
    const successor = new InlineToolMounts([source], runtime)
    t.after(() => successor.destroy())
    successor.start(successor.tools[0], {}, {}, {})
    reject(failure)
    await new Promise(resolve => setImmediate(resolve))
    assert.equal(observed.length, hook === 'destroy' ? 2 : 1)
    assert.equal(observed.at(-1), failure)
    successor.destroy()
    assert.equal(called, 2)
  })
}
