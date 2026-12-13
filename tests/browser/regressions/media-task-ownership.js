import { createGalleryPlugin } from '../../../plugins/gallery/index.js'
import { createCarouselPlugin } from '../../../plugins/carousel/index.js'
import { createAttachesPlugin } from '../../../plugins/attaches/index.js'
import { createImagePlugin } from '../../../plugins/image/index.js'
import { createParagraphPlugin } from '../../../plugins/paragraph/index.js'
import { assert, equal, make, para, editorHolder, pause, test } from './harness.js'
import { clickNative, dispatchKey } from '../native-input-helpers.js'

const photo = 'data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7'
const other = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGPwKZz9HwAEvQJYppltbwAAAABJRU5ErkJggg=='
const cases = [
  { factory:createGalleryPlugin, selector:'.oe-gallery', key:'images', clear:'Delete all', sourceMenu:'Add', urlKey:'url',
    seed:{id:'old',url:photo,caption:'Old'}, next:{id:'new',url:other,caption:'New'} },
  { factory:createCarouselPlugin, selector:'.oe-carousel-block', key:'slides', clear:'Delete', sourceMenu:'Add', urlKey:'src',
    seed:{id:'old',type:'image',src:photo,alt:'Old',caption:'Old'}, next:{id:'new',type:'image',src:other,alt:'New',caption:'New'} },
  { factory:createAttachesPlugin, selector:'.oe-attaches', key:'files', clear:'Delete all', urlKey:'url',
    seed:{id:'old',url:'https://example.test/old.txt',name:'Old.txt',size:3,extension:'txt'},
    next:{id:'new',url:'https://example.test/new.txt',name:'New.txt',size:5,extension:'txt'} },
]

function mount(spec, onCancel) {
  const requests=[], transactions=[]
  const definition=spec.factory({actions:['First','Latest'].map(label=>({label,handler({signal}){
    if(label==='First'&&onCancel)signal.addEventListener('abort',()=>onCancel(fixture),{once:true})
    return new Promise(resolve=>requests.push({label,signal,resolve}))
  }}))})
  const seed = spec.data ?? { [spec.key]: [spec.seed] }
  const initial=[{id:'m',type:definition.type,dataVersion:definition.schema.currentVersion,
    data:definition.schema.encode({...definition.schema.createDefault(),...seed}).data},para('p','Other block')]
  const editor=make(initial,{plugins:[createParagraphPlugin(),definition],injectStyles:true})
  editor.on('transaction:committed',event=>transactions.push(event))
  const root=()=>editorHolder(editor).querySelector(spec.selector)
  const button=label=>[...root().querySelectorAll('button')].find(el=>el.checkVisibility()&&(el.getAttribute('aria-label')===label||el.textContent.trim()===label))
  const showSources=()=>{if(spec.sourceMenu)button(spec.sourceMenu).click()}
  const fixture={editor,initial,requests,transactions,root,button,showSources,
    fromSource(label){
      showSources()
      button(label).click()
    },
    items:()=>editor.save().blocks[0].data[spec.key],
  }
  return fixture
}

for(const spec of cases)test(`${spec.key} clear preserves a successor started during abort`,async()=>{
  let clearing=false
  const h=mount(spec,fixture=>{if(clearing)fixture.fromSource('Latest')})
  await pause()
  h.fromSource('First')
  await pause()
  assert(h.requests.length===1)
  const clear=h.button(spec.clear)
  clear.focus()
  assert(document.activeElement===clear,'Expected an active keyboard clear control')
  clearing=true
  try { await dispatchKey('Enter','Enter',13) }
  finally { clearing=false }
  equal(h.items(),[])
  equal(h.requests.map(r=>r.label),['First','Latest'])
  assert(h.requests[0].signal.aborted)
  assert(!h.requests[1].signal.aborted,'Clear also canceled a successor acquired from the prior task abort observer')
  h.requests[1].resolve([spec.next])
  h.requests[0].resolve([spec.seed])
  await pause()
  equal(h.items().map(item=>item[spec.urlKey]),[spec.next[spec.urlKey]])
  equal(h.transactions.length,2)
  assert(h.editor.undo())
  equal(h.items(),[])
  assert(h.editor.undo())
  equal(h.editor.save().blocks,h.initial)
})

for (const spec of cases.filter(spec => spec.clear === 'Delete all')) {
  test(`${spec.key} Delete all remains clickable while its source is pending`, async () => {
    const h = mount(spec)
    await pause()
    h.fromSource('First')
    const [request] = h.requests
    assert(request && !request.signal.aborted, 'Expected one active source before Delete all')

    await clickNative(h.button(spec.clear))
    assert(request.signal.aborted, 'Delete all did not cancel its pending source')
    equal(h.items(), [])
    const cleared = h.editor.save().blocks
    request.resolve([spec.next])
    await pause()
    equal(h.editor.save().blocks, cleared, 'A retired source restored deleted media')
    equal(h.transactions.length, 1)

    await dispatchKey('z', 'KeyZ', 90, 2)
    equal(h.editor.save().blocks, h.initial)
    assert(!h.editor.canUndo)
    await dispatchKey('z', 'KeyZ', 90, 2 | 8)
    equal(h.editor.save().blocks, cleared)
  })
}

test('Attaches variant action preserves focus acquired by a committed observer',async()=>{
  const h=mount(cases[2])
  const outside=document.createElement('input')
  document.body.append(outside)
  try {
    h.editor.on('transaction:committed',()=>outside.focus())
    await clickNative(h.button('Settings'))
    await clickNative(h.root().querySelector('[data-variant="b"]'))
    equal(h.editor.save().blocks[0].data.variant,'b')
    assert(document.activeElement===outside,'Attaches reclaimed the focus after its caller committed the change')
  } finally {outside.remove()}
})

const image = {
  factory: createImagePlugin, selector: '.oe-image', sourceMenu: 'Replace', key: 'file',
  data: { file: { url: photo }, caption: 'Keep' }, next: { url: other }, urlKey: 'url',
}
for (const spec of [image, ...cases]) {
  test(`${spec.key} keeps a removed source inert through abort, Undo, and retry`, async () => {
    let retiredButton, attempts = 0
    const h = mount(spec, () => { attempts++; retiredButton.click() })
    await pause()
    h.showSources()
    retiredButton = h.button('Latest')
    assert(retiredButton, 'Expected a live source control before removal')
    h.button('First').click()
    await pause()
    equal(h.requests.map(request => request.label), ['First'])

    const formerRoot = h.root()
    h.editor.blocks.remove('m')
    await pause()
    assert(h.requests[0].signal.aborted)
    equal(attempts, 1)
    equal(h.requests.map(request => request.label), ['First'])
    const result = spec === image ? spec.next : [spec.next]
    h.requests[0].resolve(result)
    await pause()
    equal(h.editor.save().blocks, h.initial.slice(1))

    assert(h.editor.undo())
    equal(h.editor.save().blocks, h.initial)
    assert(h.root() !== formerRoot, 'Undo must mount a new source owner')
    h.fromSource('Latest')
    equal(h.requests.map(request => request.label), ['First', 'Latest'])
    h.requests[1].resolve(result)
    await pause()
    const data = h.editor.save().blocks[0].data
    const actual = spec === image ? data.file : data[spec.key].at(-1)
    equal(actual[spec.urlKey], spec.next[spec.urlKey])
    assert(h.editor.undo())
    equal(h.editor.save().blocks, h.initial)
  })
}

test('Attaches discards a pending URL submit during destruction', async () => {
  let retiredForm, submittedWhileConnected = false
  const h = mount(cases[2], () => {
    submittedWhileConnected = retiredForm.isConnected
    retiredForm.requestSubmit()
  })
  const openUrl = url => {
    h.button('Insert a URL').click()
    const form = h.root().querySelector('.oe-source-editor[aria-hidden="false"] form')
    assert(form, 'Expected a live file URL editor')
    form.querySelector('input').value = url
    return form
  }

  const url = 'https://example.test/attachment.pdf'
  openUrl(url).requestSubmit()
  const [original, attached] = h.items()
  assert(attached.id && attached.id !== original.id, 'The live URL submit did not allocate a file id')
  equal({ ...attached, id: null }, { id: null, url, name: 'attachment.pdf', size: 0, extension: 'pdf' })
  assert(h.editor.undo())
  equal(h.editor.save().blocks, h.initial)

  h.fromSource('First')
  await pause()
  assert(h.requests.length === 1 && !h.requests[0].signal.aborted)
  retiredForm = openUrl(url)
  const transactionCount = h.transactions.length
  h.editor.destroy()
  h.requests[0].resolve([])
  await pause()
  assert(submittedWhileConnected && h.requests[0].signal.aborted, 'The abort callback did not reach the live form')
  equal(h.transactions.length, transactionCount)
})
