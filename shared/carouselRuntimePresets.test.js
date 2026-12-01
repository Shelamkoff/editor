import assert from 'node:assert/strict'
import test from 'node:test'
import { snapshotCarouselRuntimePresets } from './carouselRuntimePresets.js'

test('Carousel settings retain the host preset registered when configuration is captured', () => {
  const preset = () => ({ slidesPerView: 1.5 })
  const presets = Object.assign(Object.create({ inherited: preset }), { cards: preset })
  const snapshot = snapshotCarouselRuntimePresets(presets)
  presets.cards = () => ({ slidesPerView: 3 })
  presets.newPreset = preset

  assert.deepEqual(Object.keys(snapshot), ['cards'])
  assert.equal(snapshot.inherited, undefined)
  assert.deepEqual(snapshot.cards(), { slidesPerView: 1.5 })
  assert.equal(Object.isFrozen(snapshot), true)
  assert.equal(Object.isFrozen(presets), false)
})

test('Carousel preset configuration accepts omitted registries and requires host functions', () => {
  assert.equal(snapshotCarouselRuntimePresets(undefined), undefined)
  for (const invalid of [null, [], { cards: { slidesPerView: 3 } }]) {
    assert.throws(() => snapshotCarouselRuntimePresets(invalid), TypeError)
  }
})
