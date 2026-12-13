import assert from 'node:assert/strict'
import test from 'node:test'
import * as rendererModule from '@shelamkoff/rector-renderer'

test('renderer construction has one public spelling without a forwarding factory', () => {
  assert.equal(typeof rendererModule.EditorRenderer, 'function')
  assert.equal(Object.hasOwn(rendererModule, 'createEditorRenderer'), false)
})

test('the public renderer class retains construction, overrides and reusable disposal', () => {
  class ArticleRenderer extends rendererModule.EditorRenderer {
    constructor() {
      super({ injectStyles: false, classPrefix: 'article' })
    }

    getClassPrefix() {
      return `${super.getClassPrefix()}-custom`
    }
  }

  const renderer = new ArticleRenderer()
  assert.ok(renderer instanceof rendererModule.EditorRenderer)
  assert.equal(renderer.getClassPrefix(), 'article-custom')
  assert.deepEqual(renderer.getRegisteredTypes(), ['paragraph'])
  renderer.destroy()
  assert.equal(renderer.getClassPrefix(), 'article-custom')
  assert.deepEqual(renderer.getRegisteredTypes(), ['paragraph'])
})
