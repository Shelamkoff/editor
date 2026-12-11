import test from 'node:test'
import assert from 'node:assert/strict'
import { cloneEditorData } from './cloneEditorData.js'
import { checklistDataSchema } from './blockSchemas/checklist.js'

test('cloneEditorData isolates nested block data before hydration', () => {
  const source = {
    items: [
      { id: 'item-1', text: 'before', checked: false },
    ],
  }

  const owned = cloneEditorData(source)
  owned.items[0].text = 'local edit'
  assert.equal(source.items[0].text, 'before')

  const hydrated = checklistDataSchema.mapRichText(owned, text => text.toUpperCase())
  assert.equal(hydrated.items[0].text, 'LOCAL EDIT')
  assert.equal(owned.items[0].text, 'local edit')
})

test('cloneEditorData rejects values that change meaning in JSON', () => {
  assert.throws(() => cloneEditorData({ date: new Date() }), /non-JSON object Date/)
  assert.throws(() => cloneEditorData({ map: new Map() }), /non-JSON object Map/)
  assert.throws(() => cloneEditorData({ value: 1n }), /non-JSON bigint/)
  assert.throws(() => cloneEditorData({ value: undefined }), /non-JSON undefined/)
})

test('cloneEditorData rejects cycles but permits shared JSON subtrees', () => {
  const shared = { value: 1 }
  const cloned = cloneEditorData({ left: shared, right: shared })
  assert.deepEqual(cloned, { left: { value: 1 }, right: { value: 1 } })

  const circular = {}
  circular.self = circular
  assert.throws(() => cloneEditorData(circular), /circular reference/)
})

test('cloneEditorData clones JSON-shaped object and array proxies', () => {
  const objectTarget = { text: 'Vue', nested: { value: 1 } }
  const objectProxy = new Proxy(objectTarget, {})
  const arrayTarget = [objectProxy, { text: 'Rector' }]
  const arrayProxy = new Proxy(arrayTarget, {})

  const clonedObject = cloneEditorData(objectProxy)
  const clonedArray = cloneEditorData(arrayProxy)

  assert.deepEqual(clonedObject, objectTarget)
  assert.deepEqual(clonedArray, [objectTarget, { text: 'Rector' }])
  assert.notStrictEqual(clonedObject, objectTarget)
  assert.notStrictEqual(clonedObject.nested, objectTarget.nested)
  assert.notStrictEqual(clonedArray, arrayTarget)
  assert.notStrictEqual(clonedArray[0], objectTarget)
})

test('cloneEditorData snapshots accessor-backed JSON exactly once', () => {
  let reads = 0
  const source = {}
  Object.defineProperty(source, 'value', {
    enumerable: true,
    get() {
      reads++
      return reads === 1 ? { stable: true } : undefined
    },
  })

  const cloned = cloneEditorData(source)

  assert.deepEqual(cloned, { value: { stable: true } })
  assert.equal(reads, 1)
})

test('cloneEditorData observes an array proxy length once', () => {
  let lengthReads = 0
  const input = new Proxy(['first', 'second'], { get(target, key, receiver) {
    if (key === 'length') lengthReads++
    return Reflect.get(target, key, receiver)
  } })
  assert.deepEqual(cloneEditorData(input), ['first', 'second'])
  assert.equal(lengthReads, 1)
})

test('cloneEditorData observes an object proxy own-key list once', () => {
  let reads = 0
  const input = new Proxy({ first: 1, second: 2 }, { ownKeys(target) {
    reads++
    return Reflect.ownKeys(target)
  } })
  assert.deepEqual(cloneEditorData(input), { first: 1, second: 2 })
  assert.equal(reads, 1)
})

test('cloneEditorData retains the original object proxy shape like native JSON', () => {
  const create = () => {
    let reads = 0
    return new Proxy({ first: 1, second: 2 }, { ownKeys() {
      return ++reads === 1 ? ['first'] : ['second']
    } })
  }
  const expected = JSON.parse(JSON.stringify(create()))
  assert.deepEqual(expected, { first: 1 })
  assert.deepEqual(cloneEditorData(create()), expected)
})

test('cloneEditorData captures array shape before an entry getter grows it', () => {
  const create = () => {
    const input = []
    Object.defineProperty(input, '0', { enumerable: true, configurable: true, get() {
      input.push('later')
      return 'first'
    } })
    return input
  }
  const expected = JSON.parse(JSON.stringify(create()))
  assert.deepEqual(expected, ['first'])
  assert.deepEqual(cloneEditorData(create()), expected)
})

test('cloneEditorData rejects an entry removed while capturing the original array shape', () => {
  const input = ['first', 'second']
  Object.defineProperty(input, '0', { enumerable: true, configurable: true, get() {
    input.length = 1
    return 'first'
  } })
  assert.throws(() => cloneEditorData(input), /array hole/)
})

test('cloneEditorData drops array metadata that JSON serialization ignores', () => {
  const source = [{ value: 1 }]
  source.extra = { transient: true }

  const cloned = cloneEditorData(source)

  assert.deepEqual(cloned, [{ value: 1 }])
  assert.equal(Object.hasOwn(cloned, 'extra'), false)
})

test('cloneEditorData rejects exotic prototypes without evaluating constructor accessors', () => {
  let reads = 0
  const prototype = {}
  Object.defineProperty(prototype, 'constructor', {
    configurable: true,
    get() { reads++; throw new Error('inherited constructor accessed') },
  })
  const value = Object.create(prototype)
  value.text = 'safe own data'
  assert.throws(() => cloneEditorData(value), /non-JSON object/)
  assert.equal(reads, 0)
})

test('cloneEditorData rejects inherited sparse array entries without evaluating them', () => {
  let reads = 0
  const prototype = Object.create(Array.prototype)
  Object.defineProperty(prototype, '0', {
    configurable: true,
    get() { reads++; throw new Error('inherited array entry accessed') },
  })
  const value = []
  Object.setPrototypeOf(value, prototype)
  value.length = 1
  assert.throws(() => cloneEditorData(value), /array hole/)
  assert.equal(reads, 0)
})


test('invalid enumerable symbol metadata rejects before invoking JSON payload getters', () => {
  let reads = 0
  const value = {
    get secret() {
      reads++
      throw new Error('payload getter must not execute before symbol rejection')
    },
  }
  Object.defineProperty(value, Symbol('metadata'), {
    enumerable: true,
    get() {
      reads++
      throw new Error('symbol getter must never run')
    },
  })
  assert.throws(() => cloneEditorData(value), /enumerable symbol key/)
  assert.equal(reads, 0)
})

test('nested invalid enumerable symbol metadata is rejected before sibling data getters', () => {
  let reads = 0
  const child = {
    get secret() {
      reads++
      throw new Error('nested payload getter was executed')
    },
  }
  Object.defineProperty(child, Symbol('private'), { enumerable: true, value: true })
  const document = { blocks: [{ data: child }] }
  assert.throws(() => cloneEditorData(document), /enumerable symbol key/)
  assert.equal(reads, 0)
})

test('non-enumerable symbol metadata stays ignored during detached JSON cloning', () => {
  let reads = 0
  const value = { text: 'author data' }
  Object.defineProperty(value, Symbol('private'), {
    enumerable: false,
    get() {
      reads++
      throw new Error('non-enumerable symbol accessor executed')
    },
  })
  assert.deepEqual(cloneEditorData(value), { text: 'author data' })
  assert.equal(reads, 0)
})

test('JSON array ownership rejects invalid reported lengths without reading entries or coercing values', () => {
  let indexReads = 0
  let coercions = 0
  const invalid = [-1, 0.5, NaN, Infinity, '1', 1n, 0x100000000,
    { valueOf() { coercions++; return 0 } }]
  for (const length of invalid) {
    let lengthReads = 0
    const input = new Proxy(['value'], {
      get(target, key, receiver) {
        if (key === 'length') { lengthReads++; return length }
        indexReads++
        return Reflect.get(target, key, receiver)
      },
      getOwnPropertyDescriptor() { throw new Error('index descriptor must not be read') },
    })
    assert.throws(() => cloneEditorData(input), /valid array length/)
    assert.equal(lengthReads, 1)
  }
  assert.equal(indexReads, 0)
  assert.equal(coercions, 0)
})

test('JSON ownership rejects extreme nesting deterministically without visiting the deepest payload', () => {
  let reads = 0
  let value = { get secret() { reads++; return 'unreachable' } }
  for (let index = 0; index < 20000; index++) value = index % 2 ? { child: value } : [value]
  assert.throws(() => cloneEditorData(value), { name: 'RangeError', message: /maximum JSON nesting depth 512/ })
  assert.equal(reads, 0)
})

test('JSON ownership admits its last supported container', () => {
  let value = 42
  for (let index = 0; index < 512; index++) value = [value]
  let snapshot = cloneEditorData(value)
  for (let index = 0; index < 512; index++) snapshot = snapshot[0]
  assert.equal(snapshot, 42)
  assert.throws(() => cloneEditorData([value]), /maximum JSON nesting depth/)
})


test('shared-reference expansion rejects exponentially growing acyclic graphs before fully expanding them', () => {
  let reads = 0
  let value = { get leaf() { reads++; return 1 } }
  for (let i = 0; i < 25; i++) value = { left: value, right: value }
  assert.throws(() => cloneEditorData(value), { name: 'RangeError', message: /shared-reference expansion budget/ })
  assert.ok(reads < 65_536, 'all graph branches were evaluated before rejection')
})

test('the amplification budget does not cap independent JSON nodes or silently share cloned values', () => {
  const ordinary = Array.from({ length: 70_000 }, (_, i) => ({ index: i }))
  assert.deepEqual(cloneEditorData(ordinary), ordinary)
  const shared = { nested: { value: 1 } }
  const result = cloneEditorData([shared, shared])
  assert.notStrictEqual(result[0], result[1])
  assert.notStrictEqual(result[0].nested, result[1].nested)
})

test('shared-reference expansion accounts for duplicated string payloads as well as node count', () => {
  const shared = { text: 'x'.repeat(9 * 1024 * 1024) }
  assert.doesNotThrow(() => cloneEditorData([shared, shared]))
  assert.throws(() => cloneEditorData([shared, shared, shared]), /shared-reference expansion budget/)
})
