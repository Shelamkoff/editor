import test from 'node:test'
import assert from 'node:assert/strict'
import { EditorRenderer } from '@shelamkoff/rector-renderer'

const passthroughSchema = Object.freeze({
  currentVersion: 1,
  createDefault: () => ({}),
  decode({ dataVersion, data }) {
    if (dataVersion !== 1) throw new RangeError('unsupported data version')
    if (!data || typeof data !== 'object' || Array.isArray(data)) throw new TypeError('data must be an object')
    return { dataVersion: 1, data: { ...data } }
  },
  encode(data) {
    if (!data || typeof data !== 'object' || Array.isArray(data)) throw new TypeError('data must be an object')
    return { dataVersion: 1, data: { ...data } }
  },
})

test('renderer config rejects legacy blockTypes and malformed inline renderer entries', () => {
  assert.throws(
    () => new EditorRenderer({ blockTypes: ['missing'] }),
    /registerRenderer/i,
  )
  assert.throws(
    () => new EditorRenderer({ inlineRenderers: [{}] }),
    /inline renderer.*non-empty string type/i,
  )
  assert.throws(
    () => new EditorRenderer({ inlineRenderers: [{ type: 'mention', schema: { decode() {} } }] }),
    /current exact-version schema/i,
  )
  assert.throws(
    () => new EditorRenderer({ inlineRenderers: [
      { type: 'mention', schema: passthroughSchema, render() {} },
      { type: 'mention', schema: passthroughSchema, render() {} },
    ] }),
    /duplicate renderer inline renderer type/i,
  )
})

test('registerRenderer rejects malformed custom renderer contracts before registration', () => {
  const renderer = new EditorRenderer({})
  assert.throws(() => renderer.registerRenderer(null), /custom renderer must be an object/i)
  assert.throws(() => renderer.registerRenderer({ type: '', schema: passthroughSchema, render() {} }), /non-empty string type/i)
  assert.throws(() => renderer.registerRenderer({ type: 'custom', render() {} }), /must provide a block data schema/i)
  assert.throws(() => renderer.registerRenderer({ type: 'custom', schema: passthroughSchema }), /must implement render\(\)/i)
  assert.throws(() => renderer.registerRenderer({ type: 'custom', schema: passthroughSchema, render() {}, styles: 'x.css' }), /styles must be an array of strings/i)
  assert.equal(renderer.hasRenderer('custom'), false)
})

test('renderer config ignores inherited top-level options', () => {
  let reads = 0
  const prototype = {}
  Object.defineProperty(prototype, 'injectStyles', {
    configurable: true,
    get() { reads++; throw new Error('inherited renderer option accessed') },
  })
  const config = Object.create(prototype)
  assert.doesNotThrow(() => new EditorRenderer(config))
  assert.equal(reads, 0)
})

test('renderer config rejects sparse public arrays without reading inherited entries', () => {
  const field = 'inlineRenderers'
  let reads = 0
  const prototype = Object.create(Array.prototype)
  Object.defineProperty(prototype, '0', {
    configurable: true,
    get() { reads++; throw new Error(`inherited ${field} entry accessed`) },
  })
  const values = []
  Object.setPrototypeOf(values, prototype)
  values.length = 1
  assert.throws(() => new EditorRenderer({ [field]: values }), /dense array/i, field)
  assert.equal(reads, 0, field)

  const lateHole = new Array(2)
  Object.defineProperty(lateHole, '0', { get() { reads++; return null } })
  assert.throws(() => new EditorRenderer({ [field]: lateHole }), /dense array/i, field)
  assert.equal(reads, 0, field)
})

test('registerRenderer observes accessor-backed type once', () => {
  const editorRenderer = new EditorRenderer({})
  let reads = 0
  const custom = {
    schema: passthroughSchema,
    get type() {
      reads++
      return reads === 1 ? 'stable-custom' : 'drifted-custom'
    },
    render() {
      return /** @type {any} */ ({})
    },
  }

  editorRenderer.registerRenderer(custom)
  assert.equal(reads, 1)
  assert.equal(editorRenderer.hasRenderer('stable-custom'), true)
  assert.equal(editorRenderer.hasRenderer('drifted-custom'), false)
})

test('renderer config observes inlineRenderers entries once', () => {
  let pluginEntryReads = 0
  let pluginTypeReads = 0
  const plugin = {
    get type() { pluginTypeReads++; return 'probe' },
    schema: passthroughSchema,
    render() { return /** @type {any} */ ({}) },
  }
  const inlineRenderers = []
  Object.defineProperty(inlineRenderers, '0', {
    enumerable: true,
    configurable: true,
    get() { pluginEntryReads++; return plugin },
  })
  inlineRenderers.length = 1

  assert.doesNotThrow(() => new EditorRenderer({ inlineRenderers }))
  assert.equal(pluginEntryReads, 1)
  assert.equal(pluginTypeReads, 1)
})

test('renderer config keeps the initial inline renderer array length', () => {
  const inlineRenderers = []
  Object.defineProperty(inlineRenderers, '0', {
    get() {
      inlineRenderers.push(null)
      return { type: 'probe', schema: passthroughSchema, render() {} }
    },
  })
  const renderer = new EditorRenderer({ inlineRenderers })
  renderer.destroy()
})

test('renderer registration rejects a stylesheet removed during capture', () => {
  const styles = ['/first.css', '/removed.css']
  Object.defineProperty(styles, '0', {
    get() { styles.length = 1; return '/first.css' },
  })
  const renderer = new EditorRenderer({})

  assert.throws(() => renderer.registerRenderer({
    type: 'custom', schema: passthroughSchema, render() {}, styles,
  }), /styles must be a dense array/)
  assert.equal(renderer.hasRenderer('custom'), false)
})
