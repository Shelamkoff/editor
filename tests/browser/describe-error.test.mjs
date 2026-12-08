import test from 'node:test'
import assert from 'node:assert/strict'
import { describeBrowserError } from './describe-error.mjs'

test('browser diagnostics retain messages with stack-only Firefox and WebKit formatting', () => {
  const error = new Error('expected two cells, got one')
  error.stack = 'equal@http://localhost/test.js:22:43\nrun@http://localhost/test.js:85:7'
  assert.equal(describeBrowserError(error), String(error) + '\n' + error.stack)
})

test('browser diagnostics do not duplicate a Chromium stack header', () => {
  const error = new TypeError('missing field')
  error.stack = 'TypeError: missing field\n    at run (test.js:4:2)'
  assert.equal(describeBrowserError(error), error.stack)
})

test('browser diagnostics retain thrown strings, null and nonstandard stack values', () => {
  assert.equal(describeBrowserError('failed assertion'), 'failed assertion')
  assert.equal(describeBrowserError(null), 'null')
  const error = new Error('missing stack')
  error.stack = undefined
  assert.equal(describeBrowserError(error), String(error))
})
