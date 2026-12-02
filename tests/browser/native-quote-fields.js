import { quoteFieldsCases, runQuoteFieldsCase } from './quote-fields-fixture.js'
import { createQuotePlugin } from '../../plugins/quote/index.js'
import { waitForStyles } from './native-input-helpers.js'
import { test, assert, equal, make, blockElement, run } from './regressions/harness.js'
if (document.querySelector('meta[http-equiv="Content-Security-Policy"]')) test('Quote Trusted Types policy rejects untrusted HTML', () => {
  assert(window.trustedTypes)
  let blocked = false
  try { document.createElement('div').innerHTML = '<b>untrusted</b>' } catch (error) { blocked = error instanceof TypeError }
  assert(blocked, 'The Quote page did not enforce Trusted Types')
})
const nativeInput = (method, params) => {
  if (method === 'Input.dispatchMouseEvent') {
    assert(params.type === 'mouseMoved')
    return window.__testInput('Input.hover', { x: params.x, y: params.y })
  }
  return window.__testInput(method, params)
}
for (const spec of quoteFieldsCases) test(`Quote fields ${spec.id}`, async () => {
  const result = await runQuoteFieldsCase({ spec, nativeInput })
  ;(window.__quoteFieldsResults ??= []).push(result)
  assert(!result.error, result.error); equal(result.completedPhases, result.planned)
  equal(result.diagnostics, []); equal(result.unsupported, [])
  for (const observation of result.observations) equal(observation.actual, observation.expected, `${observation.phase}/${observation.property}`)
})

test('Quote hides its authoring placeholder during a read-only round trip', async () => {
  const editor = make([{ id: 'a', type: 'quote', dataVersion: 1, data: { text: 'Quoted text', caption: '' } }], {
    plugins: [createQuotePlugin()], injectStyles: true,
  })
  await waitForStyles(document)
  const caption = blockElement(editor, 'a').querySelector('.oe-quote__caption')
  const content = () => getComputedStyle(caption, '::before').content
  const before = editor.save().blocks
  equal(content(), '"Caption"')
  editor.setReadOnly(true)
  assert(['none', 'normal'].includes(content()), 'Read-only Quote renders a placeholder as an attribution')
  editor.setReadOnly(false)
  equal(content(), '"Caption"')
  equal(editor.save().blocks, before)
  equal(editor.canUndo, false)
})

await run()
