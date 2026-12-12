import assert from 'node:assert/strict'
import test from 'node:test'
import { runStaticFixture } from './static-fixture.mjs'

test('the default editor uses Graphite for the canvas and mobile settings backdrop', async t => {
  const result = await runStaticFixture(t, new URL('./graphite-theme-fixture.js', import.meta.url))
  assert.equal(result.error, undefined)
  assert.equal(result.graphite.canvas, 'rgb(25, 25, 25)')
  assert.deepEqual(result.graphite.backdrop, result.paletteBackdrop)
  assert.deepEqual(result.graphite.controls, { standard: '44px', compact: '36px', radius: '9px' })
  assert.equal(result.previewBackground, 'rgba(0, 0, 0, 0)')
  assert.notEqual(result.light.canvas, result.graphite.canvas)
  assert.notDeepEqual(result.light.backdrop, result.graphite.backdrop)
})
