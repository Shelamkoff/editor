import {checklistEditCases,runChecklistEditCase} from './checklist-edit-fixture.js'
import {test,assert,equal,make,blockElement,run} from './regressions/harness.js'
import { dispatchKey } from './native-input-helpers.js'
import { createChecklistPlugin } from '../../plugins/checklist/index.js'
import { createMentionRenderer } from '../../inline-plugins/mention/index.js'
import { EditorRenderer } from '../../renderer/index.js'
import rendererLocaleRu from '../../renderer/locale/ru.js'
if(document.querySelector('meta[http-equiv="Content-Security-Policy"]'))test('Checklist edit Trusted Types policy rejects untrusted HTML',()=>{let denied=false;try{document.createElement('div').innerHTML='<b>untrusted</b>'}catch(e){denied=e instanceof TypeError}assert(denied)})
const nativeInput=(method,params)=>method==='Input.dispatchMouseEvent'?window.__testInput('Input.hover',{x:params.x,y:params.y}):window.__testInput(method,params)
for(const spec of checklistEditCases)test('Checklist edit/'+spec.id,async()=>{const r=await runChecklistEditCase({spec,nativeInput});(window.__checklistEditResults??=[]).push(r);assert(!r.error,r.error);equal(r.planned,r.completedPhases);equal(r.diagnostics,[]);equal(r.unsupported,[]);for(const o of r.observations)equal(o.actual,o.expected,o.phase+'/'+o.property)})

test('Checklist renderer labels the saved disabled checked states without mount-specific IDs', () => {
  const renderer = new EditorRenderer({ blockTypes: ['checklist'], injectStyles: false,
    locale: rendererLocaleRu, inlineRenderers: [createMentionRenderer()],
  })
  const data = { version: '2.0.0', blocks: [{
    id: 'checklist', type: 'checklist', dataVersion: 2,
    data: { items: [
      { id: 'release', text: '<b>Ship</b><br>Release &amp; notes {{mention}}', checked: true },
      { id: 'verify', text: 'Verify fresh install', checked: false },
      { id: 'placeholder', text: '<br>', checked: false },
    ] },
    inline: { mention: { type: 'mention', dataVersion: 1, data: { id: 'ada', name: 'Ada' } } },
  }] }
  const targets = [document.createElement('section'), document.createElement('section')]
  document.body.append(...targets)
  try {
    for (const target of targets) {
      renderer.renderTo(data, target)
      const indicators = [...target.querySelectorAll('.editor-checklist__checkbox')]
      equal(indicators.map(indicator => [
        indicator.getAttribute('role'), indicator.getAttribute('aria-checked'),
        indicator.getAttribute('aria-disabled'), indicator.getAttribute('aria-label'),
      ]), [
        ['checkbox', 'true', 'true', 'Ship Release & notes @Ada'],
        ['checkbox', 'false', 'true', 'Verify fresh install'],
        ['checkbox', 'false', 'true', 'Пункт контрольного списка'],
      ])
      assert(target.querySelector('.editor-checklist__text b'))
      assert(target.querySelector('.editor-checklist__text br'))
    }
    equal(targets[0].innerHTML, targets[1].innerHTML, 'Checklist HTML depends on a mount-specific ID')
  } finally {
    renderer.destroy()
    for (const target of targets) target.remove()
  }
})

test('Checklist Space toggle changes one item and Undo and Redo run from its text field', async () => {
  const editor = make([{ id: 'checklist', type: 'checklist', dataVersion: 2, data: { items: [
    { id: 'release', text: 'Ship release', checked: false },
    { id: 'verify', text: '<b>Verify</b> fresh install', checked: true },
  ] } }], { plugins: [createChecklistPlugin()], defaultBlock: 'checklist', injectStyles: true })
  const block = blockElement(editor, 'checklist')
  const button = block.querySelector('.oe-checklist__checkbox')
  const before = editor.save().blocks
  const after = structuredClone(before)
  after[0].data.items[0].checked = true
  button.focus()
  await dispatchKey(' ', 'Space', 32, 0, ' ')
  equal(editor.save().blocks, after)
  equal(button.getAttribute('aria-pressed'), 'true')
  await dispatchKey('z', 'KeyZ', 90, 2)
  equal(editor.save().blocks, after, 'The plugin button owns focus outside document keyboard history')
  await dispatchKey('Tab', 'Tab', 9)
  assert(document.activeElement === block.querySelector('.oe-checklist__text'))
  await dispatchKey('z', 'KeyZ', 90, 2)
  equal(editor.save().blocks, before)
  equal(button.getAttribute('aria-pressed'), 'false')
  equal(editor.canUndo, false)
  await dispatchKey('z', 'KeyZ', 90, 10)
  equal(editor.save().blocks, after)
  equal(button.getAttribute('aria-pressed'), 'true')
  editor.setReadOnly(true)
  equal(button.disabled, true)
  equal(editor.save().blocks, after)
})

await run()
