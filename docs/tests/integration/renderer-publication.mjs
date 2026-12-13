import assert from 'node:assert/strict'
import test from 'node:test'
import { runStaticFixture } from '../../../tests/browser/static-fixture.mjs'

test('the renderer preserves DOM ownership across publication and teardown', async t => {
  const cases = await runStaticFixture(t, new URL('./renderer-publication.js', import.meta.url))
  assert.ok(Array.isArray(cases) && cases.length > 0, JSON.stringify(cases))
  for (const entry of cases) {
    assert.deepEqual(entry.errors, [], entry.id)
    assert.deepEqual(entry.failures, [], entry.id)
    assert.equal(entry.complete, true, entry.id)
  }
})
