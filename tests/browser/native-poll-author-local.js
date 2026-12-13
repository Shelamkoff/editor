import {pollAuthorLocalCases,runPollAuthorLocalCase} from './poll-author-local-fixture.js'
import { createMentionPlugin } from '../../inline-plugins/mention/index.js'
import { createPollPlugin } from '../../plugins/poll/index.js'
import { clickNative, dispatchKey, printable, waitForStyles } from './native-input-helpers.js'
import {test,assert,equal,make,blockElement,editorRoot,run} from './regressions/harness.js'
if(document.querySelector('meta[http-equiv="Content-Security-Policy"]'))test('Poll author/local rejects untrusted HTML',()=>{let denied=false;try{document.createElement('div').innerHTML='<b>untrusted</b>'}catch(e){denied=e instanceof TypeError}assert(denied)})
const nativeInput=(method,params)=>method==='Input.dispatchMouseEvent'?window.__testInput('Input.hover',{x:params.x,y:params.y}):window.__testInput(method,params)
for(const spec of pollAuthorLocalCases)test('Poll author/local/'+spec.id,async()=>{const r=await runPollAuthorLocalCase({spec,nativeInput});(window.__pollAuthorLocalResults??=[]).push(r);assert(!r.error,r.error);equal(r.completedPhases,r.planned);equal(r.diagnostics,[]);equal(r.unsupported,[]);for(const o of r.observations)equal(o.actual,o.expected,o.phase+'/'+o.property)})

for (const route of ['block', 'tunes']) test(`Poll Sort orders visible option labels through ${route}`, async () => {
  const definition = createPollPlugin({ allowVoting: true })
  let actionRead
  const settings = definition.capabilities.settings
  const plugin = route === 'block' ? definition : {
    ...definition,
    capabilities: { ...definition.capabilities, settings: { ...settings, apply(data, action, context) {
      actionRead = context.getFieldText
      return settings.apply(data, action, context)
    } } },
  }
  const editor = make([{
    id: 'a', type: 'poll', dataVersion: 1,
    data: {
      ...definition.schema.createDefault(), question: 'Choose a name',
      options: [
        { id: 'zulu', text: '<b>Zulu</b>' },
        { id: 'zoe', text: 'Member {{person}}' },
        { id: 'beta', text: 'Member @Beta' },
        { id: 'apple', text: '<i>Apple</i>' },
      ],
    },
    inline: { person: { type: 'mention', dataVersion: 1, data: { id: 'zoe', name: 'Zoe' } } },
  }], {
    plugins: [plugin], defaultBlock: 'poll', injectStyles: true,
    inlinePlugins: [createMentionPlugin({ searchFunction: async () => [] })],
  })
  const before = editor.save().blocks
  const expectedOptions = [3, 2, 1, 0].map(index => before[0].data.options[index])
  const expected = [{ ...before[0], data: { ...before[0].data, options: expectedOptions } }]
  editor.blocks.focus('a', { fieldKey: 'question' })
  if (route === 'block') {
    await clickNative(blockElement(editor, 'a').querySelector('[data-poll-action="sort"]'))
  } else {
    const root = editorRoot(editor)
    await clickNative(root.querySelector('.oe-toolbar__drag'))
    await clickNative(root.querySelector('.oe-settings-menu [data-action-id="sort"]'))
  }

  equal(editor.save().blocks, expected, 'Sort changed visible label order, mark markup, or the widget sidecar')
  if (route === 'tunes') {
    let revoked = false
    try { actionRead('option:zoe') } catch (error) { revoked = /settings action context/i.test(error.message) }
    assert(revoked, 'The settings action retained its canonical field read after returning')
  }
  await dispatchKey('z', 'KeyZ', 90, 2)
  equal(editor.save().blocks, before)
  equal(editor.canUndo, false)
  await dispatchKey('z', 'KeyZ', 90, 10)
  equal(editor.save().blocks, expected)
})

test('Poll option markers name their visible labels and blank editor fields show placeholders', async () => {
  const definition = createPollPlugin({ allowVoting: true })
  const editor = make([{
    id: 'a', type: 'poll', dataVersion: 1,
    data: { ...definition.schema.createDefault(), question: 'Choose one', options: [
      { id: 'apple', text: '<b>Apple &amp; pear</b>' }, { id: 'blank', text: '' },
    ] },
  }], { plugins: [definition], defaultBlock: 'poll', injectStyles: true })
  await waitForStyles(document)
  const root = () => blockElement(editor, 'a')
  const names = () => [...root().querySelectorAll('.oe-poll__option-marker')].map(button => button.getAttribute('aria-label'))
  const placeholder = () => getComputedStyle(root().querySelector('.oe-poll__option-text[data-option-id="blank"]'), '::before').content

  equal(placeholder(), '"Option 2"')
  equal(names(), ['Select option: Apple & pear', 'Select option: Option 2'])
  editor.setReadOnly(true)
  assert(['none', 'normal'].includes(placeholder()), 'Read-only Poll draws a placeholder as an answer')
  editor.setReadOnly(false)
  equal(placeholder(), '"Option 2"')
  equal(editor.canUndo, false)
  editor.blocks.focus('a', { fieldKey: 'option:blank', offset: 'start' })
  await printable('B')
  equal(names(), ['Select option: Apple & pear', 'Select option: B'])
  await dispatchKey('z', 'KeyZ', 90, 2)
  equal(names(), ['Select option: Apple & pear', 'Select option: Option 2'])
})

await run()
