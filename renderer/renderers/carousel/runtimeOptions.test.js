import assert from 'node:assert/strict'
import test from 'node:test'
import { applyRuntimePreset } from './runtimeOptions.js'

// These plugins are host-provided values, not implementations of Carousel.
// The adapter's contract is to retain or replace them by name.
function fixture() {
  const root = {}, ownerDocument = {}
  const keyboard = { name: 'keyboard', install() {} }
  const arrows = { name: 'arrows', install() {} }
  const dots = { name: 'dots', install() {} }
  const settings = { gap: 7, breakpoints: { 640: { slidesPerView: 2 } } }
  const slides = [{ id: 'a', type: 'image', src: '/a.png', meta: { tags: ['original'] } }]
  const options = { gap: 7, slidesPerView: 1, plugins: [keyboard, arrows, dots] }
  return { options, context: { root, ownerDocument, options: settings, slides }, keyboard, arrows, dots }
}

test('a runtime preset replaces only the named default plugins and preserves authored options', () => {
  const h = fixture()
  const replacement = { name: 'arrows', install() {} }
  const custom = { name: 'host-analytics', install() {} }
  let received
  const result = applyRuntimePreset(h.options, context => {
    received = context
    return { gap: 0, loop: false, plugins: [replacement, custom] }
  }, h.context)
  assert.equal(received.root, h.context.root)
  assert.equal(received.ownerDocument, h.context.ownerDocument)
  assert.deepEqual(received.plugins, [h.keyboard, h.arrows, h.dots])
  assert.deepEqual(result, { gap: 0, slidesPerView: 1, loop: false,
    plugins: [h.keyboard, h.dots, replacement, custom] })
  for (const [index, plugin] of [h.keyboard, h.dots, replacement, custom].entries()) {
    assert.equal(result.plugins[index], plugin, 'the selected plugin must retain its identity')
  }
  assert.deepEqual(h.options, { gap: 7, slidesPerView: 1, plugins: [h.keyboard, h.arrows, h.dots] })
})

test('a preset receives detached document data and cannot mutate the default plugin list', () => {
  const h = fixture()
  const result = applyRuntimePreset(h.options, context => {
    assert.throws(() => context.plugins.pop(), TypeError)
    context.options.breakpoints[640].slidesPerView = 9
    context.slides[0].meta.tags.push('changed')
    context.slides.push({ id: 'b' })
    return { slidesPerView: 3 }
  }, h.context)
  assert.deepEqual(h.context.options, { gap: 7, breakpoints: { 640: { slidesPerView: 2 } } })
  assert.deepEqual(h.context.slides, [{ id: 'a', type: 'image', src: '/a.png', meta: { tags: ['original'] } }])
  assert.deepEqual(result, { gap: 7, slidesPerView: 3, plugins: [h.keyboard, h.arrows, h.dots] })
})

for (const [label, preset] of [
  ['no preset', undefined],
  ['omitted plugin override', () => ({})],
  ['empty plugin override', () => ({ plugins: [] })],
]) {
  test(`${label} retains all default plugins`, () => {
    const h = fixture()
    const result = applyRuntimePreset(h.options, preset, h.context)
    assert.deepEqual(result, { gap: 7, slidesPerView: 1, plugins: [h.keyboard, h.arrows, h.dots] })
  })
}

test('a preset can introduce plugins when there are no defaults', () => {
  const h = fixture()
  const custom = { name: 'host', install() {} }
  const result = applyRuntimePreset({ gap: 4 }, context => {
    assert.deepEqual(context.plugins, [])
    return { plugins: [custom] }
  }, h.context)
  assert.deepEqual(result, { gap: 4, plugins: [custom] })
  assert.equal(result.plugins[0], custom)
})

test('invalid preset results do not silently become runtime options', () => {
  const h = fixture()
  for (const value of [undefined, null, false, 1, 'options', [], Promise.resolve({})]) {
    assert.throws(() => applyRuntimePreset(h.options, () => value, h.context), TypeError)
  }
  for (const plugins of [null, false, {}, 'arrows']) {
    assert.throws(() => applyRuntimePreset(h.options, () => ({ plugins }), h.context), TypeError)
  }
  // An iterable with map must still be rejected by the array-only contract.
  // Removing the array guard would otherwise merely throw in the later merge.
  const arrayLike = {
    map(callback) { return [h.arrows].map(callback) },
    *[Symbol.iterator]() { yield h.arrows },
  }
  assert.throws(() => applyRuntimePreset(h.options, () => ({ plugins: arrayLike }), h.context), TypeError)
  const failure = new Error('Host preset failed')
  assert.throws(() => applyRuntimePreset(h.options, () => { throw failure }, h.context), error => error === failure)
  assert.deepEqual(h.options, { gap: 7, slidesPerView: 1, plugins: [h.keyboard, h.arrows, h.dots] })
  assert.deepEqual(applyRuntimePreset(h.options, () => ({ gap: 2 }), h.context),
    { gap: 2, slidesPerView: 1, plugins: [h.keyboard, h.arrows, h.dots] })
})
