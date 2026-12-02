import { warningFieldsCases, runWarningFieldsCase } from './warning-fields-fixture.js'
import { createWarningPlugin } from '../../plugins/warning/index.js'
import { waitForStyles } from './native-input-helpers.js'
import { test, assert, equal, make, blockElement, run } from './regressions/harness.js'
if (document.querySelector('meta[http-equiv="Content-Security-Policy"]')) test('Warning Trusted Types policy rejects untrusted HTML', () => {
  assert(window.trustedTypes)
  let blocked = false
  try { document.createElement('div').innerHTML = '<b>untrusted</b>' } catch (error) { blocked = error instanceof TypeError }
  assert(blocked, 'The Warning page did not enforce Trusted Types')
})
const nativeInput = (method, params) => {
  if (method === 'Input.dispatchMouseEvent') {
    assert(params.type === 'mouseMoved')
    return window.__testInput('Input.hover', { x: params.x, y: params.y })
  }
  return window.__testInput(method, params)
}
for (const spec of warningFieldsCases) test(`Warning fields ${spec.id}`, async () => {
  const result = await runWarningFieldsCase({ spec, nativeInput })
  ;(window.__warningFieldsResults ??= []).push(result)
  assert(!result.error, result.error); equal(result.completedPhases, result.planned)
  equal(result.diagnostics, []); equal(result.unsupported, [])
  for (const observation of result.observations) equal(observation.actual, observation.expected, `${observation.phase}/${observation.property}`)
})

test('Warning hides both authoring placeholders during a read-only round trip', async () => {
  const editor = make([
    { id: 'message', type: 'warning', dataVersion: 1, data: { title: '', message: 'A warning' } },
    { id: 'title', type: 'warning', dataVersion: 1, data: { title: 'Caution', message: '' } },
  ], { plugins: [createWarningPlugin()], injectStyles: true })
  await waitForStyles(document)
  const fields = [
    blockElement(editor, 'message').querySelector('.oe-warning__title'),
    blockElement(editor, 'title').querySelector('.oe-warning__message'),
  ]
  const placeholders = () => fields.map(field => getComputedStyle(field, '::before').content)
  const before = editor.save().blocks
  equal(placeholders(), ['"Title"', '"Message"'])
  editor.setReadOnly(true)
  assert(placeholders().every(text => ['none', 'normal'].includes(text)), 'Read-only Warning renders authoring placeholders')
  editor.setReadOnly(false)
  equal(placeholders(), ['"Title"', '"Message"'])
  equal(editor.save().blocks, before)
  equal(editor.canUndo, false)
})

await run()
