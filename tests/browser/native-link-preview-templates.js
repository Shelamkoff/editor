import { createLinkPreviewPlugin } from '../../plugins/link-preview/index.js'
import { EditorRenderer } from '../../renderer/index.js'
import { linkPreviewTemplateCases,runLinkPreviewTemplateCase } from './link-preview-templates-fixture.js'
import { test,assert,equal,run,make,editorHolder } from './regressions/harness.js'
if(document.querySelector('meta[http-equiv="Content-Security-Policy"]'))test('LinkPreview Trusted Types policy rejects untrusted HTML',()=>{
 assert(window.trustedTypes,'Trusted Types API is unavailable')
 let blocked=false
 try{document.createElement('div').innerHTML='<b>untrusted control</b>'}catch(error){blocked=error instanceof TypeError}
 assert(blocked,'The link-preview fixture did not enforce its Trusted Types policy')
})
for(const spec of linkPreviewTemplateCases)test(`LinkPreview templates ${spec.id}`,async()=>{
 const result=await runLinkPreviewTemplateCase({spec,nativeInput:(method,params)=>window.__testInput(method,params)})
 ;(window.__linkPreviewTemplateResults??=[]).push(result)
 assert(!result.error,result.error);equal(result.completedPhases,result.planned,'LinkPreview phases did not complete')
 equal(result.diagnostics,[],'Unexpected link-preview diagnostic');equal(result.unsupported,[],'Current link-preview contract must be supported')
 equal(result.observations.filter(o=>o.status!=='PASS'),[],'LinkPreview contract failed')
 for(const o of result.observations)equal(o.actual,o.expected,`${o.phase}/${o.property}`)
})

test('LinkPreview derives the article domain in editor and preview without replacing an explicit domain', () => {
  const url = 'https://docs.example.com/guides/getting-started?mode=demo'
  const blocks = ['', 'Documentation website'].map((domain, index) => ({
    id: 'article-' + index, type: 'linkPreview', dataVersion: 1,
    data: { url, title: 'Guide', domain, template: 'compact' },
  }))
  const editor = make(blocks, { plugins: [createLinkPreviewPlugin()], defaultBlock: 'linkPreview' })
  const renderer = new EditorRenderer({ blockTypes: ['linkPreview'], injectStyles: false })
  try {
    const saved = editor.save()
    const preview = renderer.render(saved)
    const labels = (root, selector) => [...root.querySelectorAll(selector)].map(element => element.textContent)
    const expected = ['docs.example.com', 'Documentation website']
    equal(labels(editorHolder(editor), '.oe-lp__domain > span:first-of-type'), expected)
    equal(labels(preview, '.editor-link-preview__domain > span:first-of-type'), expected)
    equal([...preview.querySelectorAll('a')].map(link => link.getAttribute('href')), [url, url])
    equal(editor.save().blocks.map(block => block.data.domain), ['', 'Documentation website'])
    assert(!editor.canUndo, 'A derived label must stay outside the document history')
  } finally { renderer.destroy() }
})

await run()
