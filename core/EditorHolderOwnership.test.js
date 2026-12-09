// @ts-nocheck
import assert from 'node:assert/strict'
import test from 'node:test'
import { claimEditorHolder } from './EditorHolderOwnership.js'

test('a holder belongs to one live editor and becomes reusable after release', () => {
  const holder = {}
  const first = claimEditorHolder(holder)
  assert.throws(() => claimEditorHolder(holder), /already owns a live editor/)
  first.destroy()
  assert.doesNotThrow(() => claimEditorHolder(holder).destroy())
  assert.doesNotThrow(() => first.destroy())
})

test('holders admit independent live editors and a retired lease cannot release a successor', () => {
  const left = {}, right = {}
  const first = claimEditorHolder(left)
  const sibling = claimEditorHolder(right)
  let successor
  try {
    assert.throws(() => claimEditorHolder(left), /already owns a live editor/)
    assert.throws(() => claimEditorHolder(right), /already owns a live editor/)
    first.destroy()
    successor = claimEditorHolder(left)
    first.destroy()
    assert.throws(() => claimEditorHolder(left), /already owns a live editor/)
    assert.throws(() => claimEditorHolder(right), /already owns a live editor/)
    sibling.destroy()
    assert.doesNotThrow(() => claimEditorHolder(right).destroy())
    assert.throws(() => claimEditorHolder(left), /already owns a live editor/)
  } finally {
    first.destroy()
    sibling.destroy()
    successor?.destroy()
  }
  assert.doesNotThrow(() => claimEditorHolder(left).destroy())
})
