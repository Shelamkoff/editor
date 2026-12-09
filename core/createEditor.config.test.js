// @ts-nocheck
import test from 'node:test'
import assert from 'node:assert/strict'
import { createEditor } from './index.js'

class FakeHolder {}

const invalidCases = [
  ['autofocus', 'yes', /autofocus must be a boolean/],
  ['inlinePlugins', {}, /inlinePlugins must be an array/],
  ['defaultBlock', 42, /defaultBlock must be a non-empty string/],
  ['defaultBlock', '', /defaultBlock must be a non-empty string/],
  ['locale', [], /locale must be an object/],
  ['onChange', 'later', /onChange must be a function/],
  ['onReady', 'later', /onReady must be a function/],
  ['onValidationError', 'later', /onValidationError must be a function/],
  ['onDiagnostic', 'later', /onDiagnostic must be a function/],
  ['diagnosticThresholds', [], /diagnosticThresholds must be an object/],
  ['theme', '', /theme must be a non-empty string/],
  ['theme', 42, /theme must be a non-empty string/],
  ['readOnly', 'yes', /readOnly must be a boolean/],
  ['injectStyles', 'yes', /injectStyles must be a boolean/],
  ['placeholder', 42, /placeholder must be a string/],
  ['minHeight', -1, /minHeight must be a finite number/],
  ['changeDebounceMs', -1, /changeDebounceMs must be a finite number/],
  ['historyCoalesceMs', -1, /historyCoalesceMs must be a finite number/],
  ['dragThreshold', -1, /dragThreshold must be a finite number/],
  ['historyMaxStack', 0, /historyMaxStack must be a positive safe integer/],
  ['toolboxFilterThreshold', -1, /toolboxFilterThreshold must be a non-negative safe integer/],
  ['mobileBreakpoint', -1, /mobileBreakpoint must be a finite number/],
  ['blockInsertAnimationMs', -1, /blockInsertAnimationMs must be a finite number/],
  ['blockMoveAnimationMs', Number.NaN, /blockMoveAnimationMs must be a finite number/],
  ['blockRemoveAnimationMs', Number.POSITIVE_INFINITY, /blockRemoveAnimationMs must be a finite number/],
]

test('createEditor rejects malformed v2 runtime option shapes at the public boundary', () => {
  const previous = globalThis.HTMLElement
  globalThis.HTMLElement = FakeHolder
  try {
    for (const [field, value, error] of invalidCases) {
      assert.throws(
        () => createEditor({ holder: new FakeHolder(), plugins: [{}], [field]: value }),
        error,
        field,
      )
    }
  } finally {
    globalThis.HTMLElement = previous
  }
})

test('createEditor rejects removed legacy configuration keys even when explicitly undefined', () => {
  const previous = globalThis.HTMLElement
  globalThis.HTMLElement = FakeHolder
  try {
    for (const field of ['validationMode', 'documentVersionPolicy', 'migrations']) {
      assert.throws(
        () => createEditor({ holder: new FakeHolder(), plugins: [{}], [field]: undefined }),
        new RegExp(`${field} is no longer supported`),
      )
    }
  } finally {
    globalThis.HTMLElement = previous
  }
})

test('createEditor ignores inherited top-level options', () => {
  const previous = globalThis.HTMLElement
  globalThis.HTMLElement = FakeHolder
  let reads = 0
  const prototype = {}
  Object.defineProperty(prototype, 'autofocus', {
    configurable: true,
    get() { reads++; throw new Error('inherited option accessed') },
  })
  const config = Object.create(prototype)
  config.holder = new FakeHolder()
  config.plugins = []
  try {
    assert.throws(() => createEditor(config), /non-empty plugins array/)
    assert.equal(reads, 0)
  } finally {
    globalThis.HTMLElement = previous
  }
})

test('createEditor rejects sparse v2 extension arrays without reading inherited entries', () => {
  const previous = globalThis.HTMLElement
  globalThis.HTMLElement = FakeHolder
  try {
    for (const field of ['plugins', 'inlinePlugins']) {
      let reads = 0
      const prototype = Object.create(Array.prototype)
      Object.defineProperty(prototype, '0', {
        configurable: true,
        get() { reads++; throw new Error(`inherited ${field} entry accessed`) },
      })
      const values = []
      Object.setPrototypeOf(values, prototype)
      values.length = 1
      const config = { holder: new FakeHolder(), plugins: [{}], [field]: values }
      assert.throws(() => createEditor(config), /dense array/i, field)
      assert.equal(reads, 0, field)
    }
  } finally {
    globalThis.HTMLElement = previous
  }
})

test('createEditor does not silently drop an extension removed during configuration capture', () => {
  const plugins = [{}, {}]
  Object.defineProperty(plugins, '0', {
    get() { plugins.length = 1; return {} },
  })

  assert.throws(() => createEditor({ plugins }), /plugins must be a dense array/)
})

test('createEditor accepts a holder from its owning browsing realm', () => {
  class AmbientElement {}
  class ForeignElement {
    constructor(ownerDocument) { this.ownerDocument = ownerDocument }
  }
  const ownerDocument = { defaultView: { HTMLElement: ForeignElement } }
  const holder = new ForeignElement(ownerDocument)
  const previous = globalThis.HTMLElement
  globalThis.HTMLElement = AmbientElement
  try {
    assert.throws(() => createEditor({ holder, plugins: [] }), /non-empty plugins array/)
  } finally {
    globalThis.HTMLElement = previous
  }
})

test('createEditor observes accessor-backed plugin array entries once before acquiring the holder', () => {
  const stop = new Error('Holder boundary reached')
  let reads = 0, holderReads = 0
  const holder = { get ownerDocument() { holderReads++; throw stop } }
  const plugins = []
  Object.defineProperty(plugins, '0', {
    enumerable: true,
    configurable: true,
    get() {
      reads++
      if (reads > 1) throw new Error('plugin entry was observed more than once')
      return {}
    },
  })
  plugins.length = 1
  assert.throws(() => createEditor({ holder, plugins }), error => error === stop)
  assert.equal(reads, 1)
  assert.equal(holderReads, 1)
})

test('createEditor reports early failure through its shared diagnostics boundary', async () => {
  const events = []
  const previous = globalThis.HTMLElement
  globalThis.HTMLElement = FakeHolder
  try {
    assert.throws(
      () => createEditor({
        holder: {},
        plugins: [{}],
        onDiagnostic: diagnostic => events.push(diagnostic),
      }),
      /requires an HTMLElement holder/,
    )
    assert.equal(events.length, 0, 'diagnostic callbacks must be deferred')
  } finally {
    globalThis.HTMLElement = previous
  }

  await Promise.resolve()
  assert.equal(events.length, 1)
  assert.equal(events[0].code, 'editor.create.failed')
  assert.equal(events[0].operation, 'createEditor')
  assert.equal(events[0].errorName, 'TypeError')
  assert.equal(typeof events[0].timestamp, 'number')
  assert.equal(Object.isFrozen(events[0]), true)
  assert.deepEqual(
    Object.keys(events[0]).sort(),
    ['code', 'timestamp', 'operation', 'errorName'].sort(),
    'early creation diagnostics must contain only their declared metadata',
  )
})

test('diagnostics preserve the original creation error when its name getter throws', async () => {
  const creationError = new Error('DOM creation failed')
  const nameError = new Error('error name is unavailable')
  Object.defineProperty(creationError, 'name', { get() { throw nameError } })
  const originalChild = {}
  const holder = new FakeHolder()
  holder.childNodes = [originalChild]
  holder.ownerDocument = {
    defaultView: { HTMLElement: FakeHolder },
    createElement() { throw creationError },
  }
  holder.replaceChildren = (...children) => { holder.childNodes = children }
  const events = []

  assert.throws(
    () => createEditor({ holder, plugins: [{}], onDiagnostic: event => events.push(event) }),
    error => error === creationError,
  )
  assert.deepEqual(holder.childNodes, [originalChild])
  await Promise.resolve()
  assert.equal(events.length, 1)
  assert.equal(events[0].code, 'editor.create.failed')
  assert.equal(events[0].errorName, 'UnknownError')
})


test('invalid inline tools and content styles fail before inspecting or acquiring editor resources', () => {
  const tool = { type: 'probe', icon: '', isActive: () => false, toggle() {} }
  let holderReads = 0
  const holder = { get ownerDocument() { holderReads++; throw new Error('Resource boundary crossed') } }
  const cases = [
    [{ inlineTools: {} }, /inlineTools must be an array/],
    ...[null, {}, { ...tool, type: '' }].map(value => [{ inlineTools: [value] }, /inline tool must have a non-empty string type/]),
    ...[{ icon: 3 }, { isActive: false }, { toggle: null }].map(value => [{ inlineTools: [{ ...tool, ...value }] }, /inline tool "probe" is invalid/]),
    [{ inlineTools: [tool, { ...tool }] }, /Duplicate inline tool type: probe/],
    [{ contentStyles: 'p {}' }, /contentStyles must be an array of CSS strings/],
    [{ contentStyles: ['p {}', 2] }, /contentStyles must contain only CSS strings/],
  ]
  for (const [options, expected] of cases) {
    assert.throws(() => createEditor({ holder, plugins: [{}], ...options }), expected)
    assert.equal(holderReads, 0)
  }
})

test('configuration arrays retain their admitted extent and never read appended or inherited entries', () => {
  const tool = { type: 'probe', icon: '', isActive: () => false, toggle() {} }
  const stop = new Error('Holder boundary reached')
  for (const [key, value] of [['plugins', {}], ['inlinePlugins', {}], ['inlineTools', tool], ['contentStyles', 'p {}']]) {
    let reads = 0, lateReads = 0, holderReads = 0
    const holder = { get ownerDocument() { holderReads++; throw stop } }
    const growing = [value]
    Object.defineProperty(growing, '0', { get() {
      reads++
      Object.defineProperty(growing, '1', { get() { lateReads++; throw new Error('Appended entry read') } })
      return value
    } })
    assert.throws(() => createEditor({ holder, plugins: [{}], [key]: growing }), error => error === stop, key)
    assert.deepEqual([reads, lateReads, holderReads], [1, 0, 1], key)

    const shrinking = [value, value]
    Object.defineProperty(shrinking, '0', { get() { shrinking.length = 1; return value } })
    assert.throws(() => createEditor({ holder, plugins: [{}], [key]: shrinking }), /dense array/, key)
    const inherited = new Array(1)
    const prototype = Object.create(Array.prototype, { '0': { get() { lateReads++; throw new Error('Inherited entry read') } } })
    Object.setPrototypeOf(inherited, prototype)
    assert.throws(() => createEditor({ holder, plugins: [{}], [key]: inherited }), /dense array/, key)
    assert.deepEqual([lateReads, holderReads], [0, 1], key)
  }
})

test('a failed creation releases its holder claim and restores exactly the original children for retry', () => {
  const holder = new FakeHolder(), first = {}, second = {}, observed = []
  const original = [first, second]
  holder.childNodes = [...original]
  holder.replaceChildren = (...children) => { holder.childNodes = children }
  const failures = [new Error('First creation failed'), new Error('Retry creation failed')]
  holder.ownerDocument = {
    defaultView: { HTMLElement: FakeHolder },
    createElement(tag) {
      observed.push(tag)
      // Model a host that changes its contents during element creation.
      holder.replaceChildren({ temporary: true })
      throw failures[observed.length - 1]
    },
  }
  for (const failure of failures) {
    assert.throws(() => createEditor({ holder, plugins: [{}] }), error => error === failure)
    assert.deepEqual(holder.childNodes, original)
    assert.equal(holder.childNodes[0], first)
    assert.equal(holder.childNodes[1], second)
  }
  assert.deepEqual(observed, ['div', 'div'])
})
