// @ts-nocheck
import assert from 'node:assert/strict'
import test from 'node:test'

import { EditorRenderer } from './index.js'

const base = { injectStyles: false, blockTypes: [] }

test('renderer accepts an explicit Graphite theme and exposes its automatic style', () => {
  const renderer = new EditorRenderer({ ...base, theme: 'graphite' })
  assert.ok(renderer.getStyleUrls().some(url => new URL(url).pathname.endsWith('/themes/graphite.css')))
  assert.ok(new EditorRenderer(base).getStyleUrls().every(url => !new URL(url).pathname.endsWith('/themes/graphite.css')))
})

test('renderer rejects runtime config values outside its public type contract', () => {
  const invalid = [
    [{ classPrefix: 42 }, /classPrefix must be a string/],
    [{ throwOnUnknown: 'false' }, /throwOnUnknown must be a boolean/],
    [{ theme: 'drak' }, /theme must be "dark", "light", or "graphite"/],
    [{ onValidationError: 'ignore' }, /onValidationError must be a function/],
    [{ locale: [] }, /locale must be an object/],
    [{ blockTypes: 'paragraph' }, /blockTypes must be an array/],
    [{ blockConfigs: [] }, /blockConfigs must be an object/],
    [{ inlineRenderers: {} }, /inlineRenderers must be an array/],
    [{ validationMode: undefined }, /validationMode is no longer supported/],
  ]

  for (const [config, pattern] of invalid) {
    assert.throws(() => new EditorRenderer({ ...base, ...config }), pattern)
  }

  assert.doesNotThrow(() => new EditorRenderer({
    ...base,
    classPrefix: 'article',
    throwOnUnknown: false,
    theme: 'light',
    onValidationError() {},
    locale: {},
    blockConfigs: {},
    inlineRenderers: [],
  }))
})
