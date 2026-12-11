import assert from 'node:assert/strict'
import test from 'node:test'
import { runStaticFixture } from './static-fixture.mjs'

test('validation observers cannot start inline insertion before command admission', async t => {
  const result = await runStaticFixture(t, new URL('./validation-reentry-fixture.js', import.meta.url))
  const documentWithText = text => ({
    version: '2.0.0',
    blocks: [{ id: 'text', type: 'text', dataVersion: 1, data: { text } }],
  })
  assert.deepEqual(result, {
    withoutTarget: false,
    readOnly: false,
    renderRejected: true,
    validation: [{ reason: 'unsupported-document-version', denied: true }],
    afterReentry: { document: documentWithText('AB'), canUndo: false, factoryCalls: 0 },
    afterInsertion: { inserted: true, document: documentWithText('AXB'), canUndo: true, factoryCalls: 1 },
  })
})
