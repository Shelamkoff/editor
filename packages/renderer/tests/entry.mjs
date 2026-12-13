import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import test from 'node:test'
import { EditorRenderer, createParagraphRenderer } from '@shelamkoff/rector-renderer'

test('the standalone renderer supports paragraphs and its public stylesheet', async () => {
  const renderer = new EditorRenderer({ injectStyles: false })
  assert.equal(createParagraphRenderer('editor', {}).type, 'paragraph')
  assert.throws(() => new EditorRenderer({ blockTypes: [] }), /registerRenderer/)
  const css = await readFile(new URL(import.meta.resolve('@shelamkoff/rector-renderer/styles.css')), 'utf8')
  assert.ok(css.length > 0)
  renderer.destroy()
})
