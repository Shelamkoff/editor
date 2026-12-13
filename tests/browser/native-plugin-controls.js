import './native-poll-derived.js'
import './regressions/poll-native-owner-blur.js'
import './native-link-preview-derived.js'
import { test, make, para, editorHolder, editorRoot, blockElement, pause, assert, equal, run } from './regressions/harness.js'
import { clickNative, dispatchKey, printable, waitForStyles } from './native-input-helpers.js'
import { waitForCarouselSettings } from './carousel-settings-helpers.js'
import { waitForGallerySettings } from './gallery-settings-helpers.js'
import { pluginParityFixtures, pixel } from './plugin-parity-fixtures.js'
import { createParagraphPlugin, createGalleryPlugin, createAttachesPlugin, createImagePlugin, createLinkPreviewPlugin, createPollPlugin, createPersonPlugin } from '../../plugins/index.js'
import { createMentionPlugin } from '../../inline-plugins/mention/index.js'
import { createColorSwatchPlugin } from '../../inline-plugins/color.js'

function pluginEditor(name, data, { injectStyles = false, config } = {}) {
  const fixture = pluginParityFixtures.find(entry => entry.name === name)
  const definition = fixture.factory(config)
  return make([{ id: 'a', type: definition.type, dataVersion: definition.schema.currentVersion,
    data: { ...definition.schema.createDefault(), ...(data ?? fixture.data) } }], { plugins: [createParagraphPlugin(), definition], injectStyles })
}
async function history(editor, before, after) {
  const focusBefore=document.activeElement?.outerHTML.slice(0,250)
  await dispatchKey('z', 'KeyZ', 90, 2)
  equal(editor.save().blocks, before,`Undo focus ${focusBefore} → ${document.activeElement?.outerHTML.slice(0,250)}, canUndo ${editor.canUndo}`)
  equal(editor.canUndo, false)
  await dispatchKey('z', 'KeyZ', 90, 2 | 8)
  equal(editor.save().blocks, after)
}
async function historyFromButton(editor, before, after) {
  assert(document.activeElement?.matches('button') && blockElement(editor, 'a').contains(document.activeElement),
    'The auxiliary block button must retain focus')
  await dispatchKey('z', 'KeyZ', 90, 2)
  equal(editor.save().blocks, after, 'An auxiliary block button intercepted document Undo')
  const root = editorRoot(editor)
  root.focus({ preventScroll: true })
  assert(document.activeElement === root, 'Editor chrome did not receive history focus')
  await history(editor, before, after)
}

for (const operation of ['sibling edit', 'reorder']) test(`Person derived native preedit survives ${operation} with its current rich field and backward range`, async () => {
  const definition = createPersonPlugin(), updates = [], completions = []
  const observed = { ...definition, setup(runtimeContext) {
    const runtime = definition.setup(runtimeContext)
    return { ...runtime, create(...args) {
      const instance = runtime.create(...args), update = instance.update, afterProjection = instance.afterProjection
      instance.update = function (next, previous) {
        updates.push({ next, previous })
        return update.call(this, next, previous)
      }
      instance.afterProjection = function (field) {
        completions.push(field.key)
        return afterProjection?.call(this, field)
      }
      return instance
    } }
  } }
  const name = '<b>Alpha</b> {{mention}} {{swatch}} tail'
  const editor = make([{ id: 'a', type: 'person', dataVersion: 2, data: { persons: [
    { id: 'first', avatar: '', name, role: '', bio: '', links: [] },
    { id: 'second', avatar: '', name: 'Grace', role: '', bio: '', links: [] },
  ] }, inline: {
    mention: { type: 'mention', dataVersion: 1, data: { id: 'ada', name: 'Ada' } },
    swatch: { type: 'color', dataVersion: 1, data: { value: '#123456' } },
  } }], { plugins: [observed], defaultBlock: 'person', inlineTools: [],
    inlinePlugins: [createMentionPlugin({ searchFunction: async () => [] }), createColorSwatchPlugin()] })
  const first = editor.save().blocks
  assert(editor.blocks.focus('a', { fieldKey: 'person:first:name', offset: 'end' }))
  const field = document.activeElement, selection = getSelection(), inputEvents = []
  field.addEventListener('input', event => inputEvents.push({ trusted: event.isTrusted, type: event.inputType }))
  await printable('X')
  const native = structuredClone(first); native[0].data.persons[0].name += 'X'
  equal(editor.save().blocks, native, 'Real native preedit was not committed before the public sibling action')
  equal(updates.length, 0, 'The native preedit must preserve source projection instead of updating the plugin data snapshot')
  assert(inputEvents.length > 0 && inputEvents.every(event => event.trusted && event.type === 'insertText'))
  const tail = field.lastChild, widgets = [...field.querySelectorAll('[data-inline-plugin]')]
  assert(tail?.nodeType === Node.TEXT_NODE && tail.data === ' tailX')
  selection.setBaseAndExtent(tail, 4, tail, 1)
  completions.length = 0
  const after = structuredClone(native)
  if (operation === 'sibling edit') after[0].data.persons[1].role = 'Reviewer'
  else after[0].data.persons.reverse()
  editor.blocks.update('a', () => ({ data: after[0].data }))
  equal(editor.save().blocks, after)
  equal(updates.map(update => update.previous), [native[0].data], 'The update contract must supply the accepted native predecessor')
  equal({ sameField: blockElement(editor, 'a').querySelector('.oe-person__name') === field,
    sameTail: field.lastChild === tail, active: document.activeElement === field,
    anchor: selection.anchorNode === tail, anchorOffset: selection.anchorOffset,
    focus: selection.focusNode === tail, focusOffset: selection.focusOffset,
    label: blockElement(editor, 'a').querySelector('[data-person-id="first"] .oe-person__tab-label').textContent,
    widgets: widgets.map(widget => widget.parentNode && field.contains(widget)), completions,
  }, { sameField: true, sameTail: true, active: true, anchor: true, anchorOffset: 4, focus: true, focusOffset: 1,
    label: 'Alpha @Ada #123456 tailX', widgets: [true, true], completions: [] })
  assert(editor.undo()); equal(editor.save().blocks, native); assert(editor.canUndo)
  assert(editor.undo()); equal(editor.save().blocks, first); assert(!editor.canUndo)
  assert(editor.redo()); equal(editor.save().blocks, native)
  assert(editor.redo()); equal(editor.save().blocks, after); assert(!editor.canRedo)
})

for (const template of ['horizontal','compact','large-top','minimal','twitter','notion','split']) {
  test(`LinkPreview template ${template} changes its actual styled card`, async () => {
    const editor = pluginEditor('LinkPreview', { url: 'https://example.com', title: 'Alpha', description: 'Bravo', image: pixel, favicon: pixel, template })
    const card = blockElement(editor, 'a').querySelector('.oe-lp__card')
    assert(card.classList.contains('oe-lp__card--' + template), 'LinkPreview has a template only in JSON')
    assert(card.querySelector('.oe-lp__content'), 'LinkPreview body is not connected to its stylesheet')
    equal(!!card.querySelector('.oe-lp__image:not([hidden])'), !['minimal','notion'].includes(template))
    if (template === 'notion') assert(card.querySelector('.oe-lp__favicon-large'), 'Notion favicon is missing')
    if (['large-top','twitter'].includes(template)) equal(getComputedStyle(card).flexDirection, 'column')
  })
}
for (const [name, field, menu, data] of [
  ['Image', '.oe-image__caption', '.oe-image__dropdown', { styles: { height: '140px' } }],
  ['LinkPreview', '.oe-lp__url-input', '.oe-lp__dropdown'],
]) {
  test(`${name} Settings can be dismissed immediately after a pointer opens it from an author field`, async () => {
    const fixture = pluginParityFixtures.find(entry => entry.name === name)
    const editor = pluginEditor(name, { ...fixture.data, ...data }, { injectStyles: true })
    const block = blockElement(editor, 'a')
    const trigger = block.querySelector(`${menu} > button`)
    const before = editor.save().blocks
    const source = block.querySelector(field)
    await clickNative(source)
    assert(document.activeElement === source)

    await clickNative(trigger)
    equal(trigger.getAttribute('aria-expanded'), 'true')
    await dispatchKey('Escape', 'Escape', 27)
    equal(trigger.getAttribute('aria-expanded'), 'false', 'Pointer-opened Settings ignored native Escape')
    assert(document.activeElement === trigger, 'Settings did not return focus to its trigger')
    assert(!block.hasAttribute('data-oe-layer-open'), 'A closed Settings panel still raises its block')
    equal(editor.save().blocks, before)
    assert(!editor.canUndo)
  })
}

test('LinkPreview Settings fits the lower edge and stays usable after a viewport resize', async () => {
  await window.__testInput('Viewport.set', { width: 320, height: 420 })
  try {
    const editor = pluginEditor('LinkPreview')
    const before = editor.save().blocks
    const block = blockElement(editor, 'a')
    const trigger = block.querySelector('.oe-lp__dropdown > button')
    const panel = block.querySelector('.oe-lp__dropdown-panel')
    const paint = () => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))
    await waitForStyles(document)
    editorHolder(editor).style.marginTop = `${388 - trigger.getBoundingClientRect().bottom}px`
    await paint()
    const edge = trigger.getBoundingClientRect().bottom
    assert(edge >= 365 && edge < 412, 'Fixture did not place the trigger near the lower viewport edge')
    await clickNative(trigger)
    for (const [width, height] of [[320, 420], [288, 400]]) {
      if (width !== innerWidth) await window.__testInput('Viewport.set', { width, height })
      await paint()
      const { left, right, top, bottom } = panel.getBoundingClientRect()
      assert(left >= 8 && right <= width - 8 && top >= 8 && bottom <= height - 8,
        `LinkPreview Settings escapes the viewport: ${JSON.stringify({ left, right, top, bottom, width, height })}`)
      assert(bottom - top >= 48, 'Settings collapsed instead of remaining usable')
    }
    equal(editor.save().blocks, before)
    assert(!editor.canUndo)
  } finally { await window.__testInput('Viewport.reset') }
})

test('LinkPreview Settings releases its layer if the host clears the source', async () => {
  const editor = pluginEditor('LinkPreview')
  const block = blockElement(editor, 'a')
  const trigger = block.querySelector('.oe-lp__dropdown > button')
  const panel = block.querySelector('.oe-lp__dropdown-panel')
  const before = editor.save().blocks
  await clickNative(trigger)
  assert(panel.checkVisibility() && block.hasAttribute('data-oe-layer-open'))

  editor.blocks.update('a', current => ({ data: { ...current.data, url: '' } }))
  equal(trigger.getAttribute('aria-expanded'), 'false')
  assert(!block.hasAttribute('data-oe-layer-open'), 'A cleared LinkPreview still raises its block')
  assert(editor.undo())
  equal(editor.save().blocks, before)
  assert(!panel.checkVisibility(), 'Undo brought back the retired panel')
})

for (const [name, labels] of [
  ['Image', ['Replace', 'URL']],
  ['Gallery', ['Add', 'URL']],
  ['Embed', ['Cover', 'URL']],
  ['Attaches', ['Insert a URL']],
]) {
  test(`${name} Source URL dialog closes on Escape and retires when entered read-only`, async () => {
    const editor = pluginEditor(name, undefined, { injectStyles: true })
    const before = editor.save().blocks
    const block = blockElement(editor, 'a')
    const visibleSource = '.oe-source-editor[aria-hidden="false"]'
    const openSource = async () => {
      for (const label of labels) {
        const button = [...block.querySelectorAll('button')]
          .find(element => element.textContent.trim() === label && element.checkVisibility())
        await clickNative(button)
      }
      const source = block.querySelector(visibleSource)
      assert(source?.checkVisibility() && source.contains(document.activeElement))
      assert(block.hasAttribute('data-oe-layer-open'))
      return source
    }

    await openSource()
    await dispatchKey('Escape', 'Escape', 27)
    assert(!block.querySelector(visibleSource) && !block.hasAttribute('data-oe-layer-open'))

    const source = await openSource()
    const retiredForm = source.querySelector('form')
    editor.setReadOnly(true)
    assert(!block.querySelector(visibleSource)?.checkVisibility(), 'Read-only block still exposes a source editor')
    assert(!source.contains(document.activeElement), 'Read-only block still focuses a retired source field')
    assert(!block.hasAttribute('data-oe-layer-open'), 'Read-only block keeps a retired source layer')

    editor.setReadOnly(false)
    retiredForm.querySelector('input').value = 'https://example.test/retired-source'
    retiredForm.dispatchEvent(new SubmitEvent('submit', { bubbles: true, cancelable: true }))
    equal(editor.save().blocks, before)
    assert(!block.querySelector(visibleSource), 'The retired source editor resurfaced when editing resumed')
    assert(!editor.canUndo)

    await openSource()
    await dispatchKey('Escape', 'Escape', 27)
    assert(!block.querySelector(visibleSource) && !block.hasAttribute('data-oe-layer-open'))
  })
}

test('LinkPreview filled Delete clears the card while keeping the block and one history action', async () => {
  const editor = pluginEditor('LinkPreview')
  const before = editor.save().blocks
  const button = blockElement(editor, 'a').querySelector('.oe-lp__action-btn--danger')
  assert(button, 'LinkPreview filled Delete from v1 is missing')
  await clickNative(button)
  const after = editor.save().blocks
  equal(after.map(block => [block.id, block.type, block.data.url]), [['a','linkPreview','']])
  await history(editor, before, after)
})

for (const action of ['template', 'delete']) {
  test(`LinkPreview ${action} respects focus handed to the host during its commit`, async () => {
    const editor = pluginEditor('LinkPreview')
    const wrapper = blockElement(editor, 'a')
    const before = editor.save().blocks
    const outside = document.createElement('input')
    outside.value = 'Host inspector'
    document.body.append(outside)
    const unsubscribe = editor.on('transaction:committed', () => {
      outside.focus()
      outside.setSelectionRange(2, 6, 'backward')
    })
    try {
      if (action === 'template') {
        await clickNative(wrapper.querySelector('.oe-lp__dropdown > button'))
        await clickNative(wrapper.querySelector('.oe-lp__tpl-btn[data-template="split"]'))
        equal(editor.save().blocks[0].data.template, 'split')
      } else {
        await clickNative(wrapper.querySelector('.oe-lp__action-btn--danger'))
        equal(editor.save().blocks[0].data.url, '')
      }

      assert(document.activeElement === outside, 'The previous LinkPreview control reclaimed host focus')
      equal([outside.selectionStart, outside.selectionEnd, outside.selectionDirection], [2, 6, 'backward'])
      assert(editor.undo())
      equal(editor.save().blocks, before)
      assert(!editor.canUndo)
    } finally {
      unsubscribe()
      outside.remove()
    }
  })
}

for (const [variant, selector] of [['a','.oe-attaches__card'],['b','.oe-attaches__pill'],['f','.oe-attaches__notion-row'],['g','.oe-attaches__material-card']]) {
  test(`Attaches variant ${variant} projects its v1 presentation`, async () => {
    const editor = pluginEditor('Attaches', { files: [{ id: 'first', url: '/alpha.txt', name: 'Alpha', size: 5, extension: 'txt' }], variant })
    assert(blockElement(editor, 'a').querySelector(selector), 'Attachment variant exists only in JSON')
    equal(blockElement(editor, 'a').querySelector('.oe-attaches__name').textContent, 'Alpha')
    editor.setReadOnly(true)
    assert(blockElement(editor, 'a').querySelector(selector), 'Read-only mode lost attachment presentation')
  })
}
test('Attaches multi-file Card group expands without creating a document action', async () => {
  const editor = pluginEditor('Attaches', { files: [{ id: 'first', url: '/alpha.txt', name: 'Alpha', size: 5, extension: 'txt' }, { id: 'second', url: '/bravo.pdf', name: 'Bravo', size: 7, extension: 'pdf' }], variant: 'a' })
  const before = editor.save().blocks
  const chevron = blockElement(editor, 'a').querySelector('.oe-attaches__chevron')
  assert(chevron, 'Attachment group chevron is missing')
  equal(chevron.getAttribute('aria-expanded'), 'false')
  await clickNative(chevron)
  equal(chevron.getAttribute('aria-expanded'), 'true')
  equal(blockElement(editor, 'a').querySelectorAll('.oe-attaches__group-body--open .oe-attaches__name').length, 2)
  equal(editor.save().blocks, before)
  equal(editor.canUndo, false)
})
test('Gallery native drag swaps image identities and captions as one action', async () => {
  const editor = pluginEditor('Gallery', { images: [{ id: 'first', url: pixel, caption: 'Alpha' }, { id: 'second', url: pixel, caption: 'Bravo' }, { id: 'third', url: pixel, caption: 'Charlie' }], layout: '3a' })
  const before = editor.save().blocks
  const slots = blockElement(editor, 'a').querySelectorAll('.oe-gallery__slot--filled')
  assert(slots[0].draggable, 'Gallery internal drag was not transferred')
  const from = slots[0].querySelector('img').getBoundingClientRect()
  const to = slots[2].querySelector('img').getBoundingClientRect()
  await window.__testInput('Input.drag', { from: { x: from.left + from.width / 2, y: from.top + from.height / 2 }, to: { x: to.left + to.width / 2, y: to.top + to.height / 2 } })
  await pause(40)
  const after = editor.save().blocks
  equal(after[0].data.images, [before[0].data.images[2], before[0].data.images[1], before[0].data.images[0]])
  editor.blocks.focus('a')
  await history(editor, before, after)
})

test('Person tab switch registers its new editing hosts for real clicks and input', async () => {
  const editor=pluginEditor('Person',{persons:[{id:'first',avatar:'',name:'Alpha',role:'',bio:'',links:[]},{id:'second',avatar:'',name:'Bravo',role:'',bio:'',links:[]}]})
  const before=editor.save().blocks
  await clickNative(blockElement(editor,'a').querySelector('[data-person-id="second"]'))
  const name=blockElement(editor,'a').querySelector('.oe-person__name')
  await clickNative(name)
  await dispatchKey('End','End',35)
  await printable('X')
  const after=editor.save().blocks
  equal(after[0].data.persons[0].name,'Alpha')
  equal(after[0].data.persons[1].name,'BravoX')
  equal(blockElement(editor,'a').querySelector('[data-person-id="second"] .oe-person__tab-label')?.textContent,'BravoX','Typing a name left the tab label stale')
  await history(editor,before,after)
})

test('Person tabs show the active card, rich-text names and avatars and remove an inactive person',async()=>{
  const editor=pluginEditor('Person',{persons:[{id:'first',avatar:pixel,name:'<strong>Alpha</strong>',role:'Bravo',bio:'Charlie',links:[]},{id:'second',avatar:'',name:'Delta',role:'',bio:'',links:[]}]})
  editor.blocks.focus('a',{fieldKey:'person:first:name',offset:2})
  const before=editor.save().blocks
  const tabs=()=>blockElement(editor,'a').querySelectorAll('.oe-person__tab[data-person-id]')
  assert(tabs()[0].classList.contains('oe-person__tab--active'),'Active person has no visual tab state')
  equal(tabs()[0].querySelector('.oe-person__tab-label')?.textContent,'Alpha','Tab renders authored HTML as literal text')
  assert(tabs()[0].querySelector('.oe-person__tab-avatar'),'Tab lost its avatar preview')
  assert(tabs()[0].querySelector('.oe-person__tab-grip'),'Tab lost its drag grip')
  await clickNative(tabs()[1].querySelector('.oe-person__tab-remove'))
  const after=editor.save().blocks
  equal(after[0].data.persons,[before[0].data.persons[0]])
  equal(blockElement(editor,'a').querySelector('.oe-person__name').textContent,'Alpha','Removing another tab switched the active card')
  equal(tabs()[0].querySelector('.oe-person__tab-remove'),null,'The last person can be removed')
  await history(editor,before,after)
  editor.setReadOnly(true)
  equal(blockElement(editor,'a').querySelector('.oe-person__tab-remove'),null,'Read-only tabs offer a document mutation')
})

test('Person nested IDs containing separators restore the correct link field through history',async()=>{
  const editor=pluginEditor('Person',{persons:[
    {id:'a',avatar:'',name:'First',role:'',bio:'',links:[{id:'b:link:c',type:'website',url:'https://first.example'}]},
    {id:'a:link:b',avatar:'',name:'Second',role:'',bio:'',links:[{id:'c',type:'website',url:'https://second.example'}]},
  ]})
  const before=editor.save().blocks
  await clickNative(blockElement(editor,'a').querySelector('[data-person-id="a:link:b"] .oe-person__tab-select'))
  await clickNative(blockElement(editor,'a').querySelector('.oe-person__link-url'))
  await dispatchKey('a','KeyA',65,2)
  await window.__testInput('Input.insertText',{text:'https://second.example/edited'})
  const after=editor.save().blocks
  equal(after[0].data.persons[0],before[0].data.persons[0])
  equal(after[0].data.persons[1].links[0].url,'https://second.example/edited')
  await clickNative(blockElement(editor,'a').querySelector('[data-person-id="a"] .oe-person__tab-select'))
  await dispatchKey('z','KeyZ',90,2)
  equal(editor.save().blocks,before)
  equal(blockElement(editor,'a').querySelector('.oe-person__name').textContent,'Second','Undo restored a different person with the same composite field key')
  equal(document.activeElement?.value,'https://second.example')
  await dispatchKey('z','KeyZ',90,2|8)
  equal(editor.save().blocks,after)
  equal(document.activeElement?.value,'https://second.example/edited')
})

test('Person keyboard tab removal is visible and preserves one Undo/Redo action',async()=>{
  const editor=pluginEditor('Person',{persons:[{id:'first',avatar:'',name:'Alpha',role:'',bio:'',links:[]},{id:'second',avatar:'',name:'Bravo',role:'',bio:'',links:[]}]})
  const before=editor.save().blocks
  const shell=blockElement(editor,'a'),select=shell.querySelector('.oe-person__tab-select'),remove=shell.querySelector('.oe-person__tab-remove')
  await clickNative(select)
  await window.__testInput('Input.hover',{x:0,y:0})
  await dispatchKey('Tab','Tab',9)
  equal(document.activeElement,remove)
  await pause(160)
  assert(remove.checkVisibility({checkOpacity:true,checkVisibilityCSS:true}),'Keyboard focus reached an invisible Remove button')
  await dispatchKey(' ','Space',32,0,' ')
  const after=editor.save().blocks
  equal(after[0].data.persons,[before[0].data.persons[1]])
  await history(editor,before,after)
})
test('Carousel navigation registers the next caption for real input and history', async () => {
  const editor=pluginEditor('Carousel',{slides:[{id:'first',type:'image',src:pixel,caption:'Alpha'},{id:'second',type:'image',src:pixel,caption:'Bravo'}],options:{autoplay:false}})
  const before=editor.save().blocks
  await clickNative(blockElement(editor,'a').querySelector('.oe-carousel-block__nav--next'))
  await clickNative(blockElement(editor,'a').querySelector('.oe-carousel-block__caption'))
  await dispatchKey('End','End',35)
  await printable('X')
  const after=editor.save().blocks
  equal(after[0].data.slides.map(slide=>slide.caption),['Alpha','BravoX'])
  await history(editor,before,after)
})
for(const [name,factory] of [['Gallery',createGalleryPlugin],['Attaches',createAttachesPlugin],['Image',createImagePlugin]]){
  test(`${name} external file drop reaches its upload service in empty and filled states`, async()=>{
    let calls=0
    const definition=factory({uploadFile:async file=>{calls++;equal(file.name,'alpha.png');return {url:pixel}}})
    const editor=make([{id:'a',type:definition.type,dataVersion:definition.schema.currentVersion,data:definition.schema.createDefault()}],{plugins:[createParagraphPlugin(),definition],injectStyles:true})
    const drop=()=>{
      const transfer=new DataTransfer()
      transfer.items.add(new File(['image'],'alpha.png',{type:'image/png'}))
      const target=blockElement(editor,'a').firstElementChild
      const event=new DragEvent('drop',{bubbles:true,cancelable:true,dataTransfer:transfer})
      target.dispatchEvent(event)
      assert(event.defaultPrevented,'Plugin did not accept its file drop')
    }
    drop()
    await pause(120)
    equal(calls,1)
    drop()
    await pause(120)
    equal(calls,2)
    editor.setReadOnly(true)
    const transfer=new DataTransfer()
    transfer.items.add(new File(['image'],'alpha.png',{type:'image/png'}))
    blockElement(editor,'a').firstElementChild.dispatchEvent(new DragEvent('drop',{bubbles:true,cancelable:true,dataTransfer:transfer}))
    await pause(30)
    equal(calls,2)
  })
}

async function chooseSetting(editor,label){
  editor.blocks.focus('a')
  await clickNative(editorRoot(editor).querySelector('.oe-toolbar__drag'))
  const menu=editorRoot(editor).querySelector('.oe-settings-menu')
  const item=[...menu.querySelectorAll('[role^="menuitem"]')].find(button=>button.querySelector('.oe-settings-menu__label')?.textContent===label)
  assert(item,'Missing setting '+label)
  await clickNative(item)
}
for(const [label,action] of [['Toggle header','header'],['Add row','row-add'],['Delete row','row-del'],['Add column','col-add'],['Delete column','col-del']]){
  test(`Table ${label} preserves unaffected cell IDs and one Undo/Redo`,async()=>{
    const rows=[{id:'first',cells:[{id:'one',text:'Alpha'},{id:'two',text:'Bravo'}]},{id:'second',cells:[{id:'three',text:'Charlie'},{id:'four',text:'Delta'}]}]
    const editor=pluginEditor('Table',{withHeadings:false,rows})
    const before=editor.save().blocks
    await chooseSetting(editor,label)
    const after=editor.save().blocks
    equal(after[0].data.rows[0].cells[0],rows[0].cells[0])
    if(action==='header')equal(after[0].data.withHeadings,true)
    if(action==='row-add')equal(after[0].data.rows.length,3)
    if(action==='row-del')equal(after[0].data.rows.length,1)
    if(action==='col-add')equal(after[0].data.rows.map(row=>row.cells.length),[3,3])
    if(action==='col-del')equal(after[0].data.rows.map(row=>row.cells.length),[1,1])
    await history(editor,before,after)
  })
}
test('Columns 3 to 2 via settings keeps excess content and retained column IDs',async()=>{
  const editor=pluginEditor('Columns',{layout:'1-1-1',columns:[{id:'left',content:'Alpha'},{id:'center',content:'Bravo'},{id:'right',content:'Charlie'}]})
  const before=editor.save().blocks
  const definition=pluginParityFixtures.find(entry=>entry.name==='Columns').factory()
  const label=definition.capabilities.settings.actions(before[0].data).find(action=>action.id==='1-1').label.fallback
  await chooseSetting(editor,label)
  const after=editor.save().blocks
  equal(after[0].data.columns,[{id:'left',content:'Alpha'},{id:'center',content:'Bravo<br>Charlie'}])
  await history(editor,before,after)
})

test('Columns inline layout selector changes the grid, retains text and supports native Undo/Redo',async()=>{
  const editor=pluginEditor('Columns',{layout:'1-1-1',columns:[{id:'left',content:'Alpha'},{id:'center',content:'Bravo'},{id:'right',content:'Charlie'}]})
  editor.blocks.focus('a',{fieldKey:'column:right',offset:3})
  const before=editor.save().blocks
  const buttons=()=>blockElement(editor,'a').querySelectorAll('.oe-columns__layout-btn')
  equal(buttons().length,4,'The v1 inline layout selector is missing')
  equal(blockElement(editor,'a').querySelector('.oe-columns__layout-btn--active')?.dataset.layout,'1-1-1')
  await clickNative(blockElement(editor,'a').querySelector('[data-layout="1-1"]'))
  const after=editor.save().blocks
  equal(after[0].data.columns,[{id:'left',content:'Alpha'},{id:'center',content:'Bravo<br>Charlie'}])
  equal(blockElement(editor,'a').querySelector('.oe-columns__layout-btn--active')?.dataset.layout,'1-1')
  await historyFromButton(editor,before,after)
  editor.setReadOnly(true)
  for(const button of buttons())assert(!button.checkVisibility(),'Read-only Columns show an authoring layout button')
})

test('Columns keyboard layout choice has visible focus and one Undo/Redo action',async()=>{
  const editor=pluginEditor('Columns'),before=editor.save().blocks
  const buttons=blockElement(editor,'a').querySelectorAll('.oe-columns__layout-btn')
  await clickNative(buttons[0])
  await window.__testInput('Input.hover',{x:0,y:0})
  await dispatchKey('Tab','Tab',9)
  equal(document.activeElement,buttons[1])
  const style=getComputedStyle(buttons[1])
  assert((style.outlineStyle!=='none'&&parseFloat(style.outlineWidth)>0)||style.boxShadow!=='none','Focused layout choice has no visible indicator')
  await dispatchKey(' ','Space',32,0,' ')
  const after=editor.save().blocks
  equal(after[0].data,{...before[0].data,layout:'1-2'})
  await historyFromButton(editor,before,after)
})
test('Checklist checkbox is one document action and preserves item identity',async()=>{
  const editor=pluginEditor('Checklist')
  const before=editor.save().blocks
  editor.blocks.focus('a')
  await clickNative(blockElement(editor,'a').querySelector('[role="checkbox"],.oe-checklist__checkbox'))
  const after=editor.save().blocks
  equal(after[0].data.items,before[0].data.items.map((item,index)=>index===0?{...item,checked:!item.checked}:item))
  await history(editor,before,after)
})

for(const name of ['Person','Carousel']){
  test(`${name} public field focus and history reveal the requested hidden item`,async()=>{
    const person=name==='Person'
    const data=person?{persons:[{id:'first',avatar:'',name:'Alpha',role:'',bio:'',links:[]},{id:'second',avatar:'',name:'Bravo',role:'',bio:'',links:[]}]}:
      {slides:[{id:'first',type:'image',src:pixel,caption:'Alpha'},{id:'second',type:'image',src:pixel,caption:'Bravo'}],options:{autoplay:false}}
    const editor=pluginEditor(name,data)
    const key=person?'person:second:name':'slide:second:caption'
    const selector=person?'.oe-person__name':'.oe-carousel-block__caption'
    const before=editor.save().blocks
    editor.blocks.focus('a',{fieldKey:key,offset:2})
    equal(document.activeElement?.textContent,'Bravo','Field focus stayed on a different item')
    await printable('X')
    const after=editor.save().blocks
    await clickNative(blockElement(editor,'a').querySelector(person?'[data-person-id="first"]':'.oe-carousel-block__nav--prev'))
    await dispatchKey('z','KeyZ',90,2)
    equal(editor.save().blocks,before)
    equal(document.activeElement,blockElement(editor,'a').querySelector(selector))
    equal(document.activeElement.textContent,'Bravo','Undo restored the caret into another item')
    await dispatchKey('z','KeyZ',90,2|8)
    equal(editor.save().blocks,after)
    equal(document.activeElement.textContent,'BrXavo')
  })
}
for (const successor of ['foreign button', 'sibling author field']) {
  test(`native history disclosure respects a newer ${successor} focus`, async () => {
    const definition = createPersonPlugin()
    const editor = make([
      { id: 'a', type: 'person', dataVersion: definition.schema.currentVersion, data: { persons: [
        { id: 'first', avatar: '', name: 'Alpha', role: '', bio: '', links: [] },
        { id: 'second', avatar: '', name: 'Bravo', role: '', bio: '', links: [] },
      ] } }, para('tail', 'Tail'),
    ], { plugins: [createParagraphPlugin(), definition] })
    const root = editorRoot(editor)
    const outside = document.createElement('button')
    outside.type = 'button'
    outside.textContent = 'Outside editor'
    document.body.append(outside)
    const target = successor === 'foreign button' ? outside
      : blockElement(editor, 'tail').querySelector('[contenteditable="true"]')
    const before = editor.save().blocks
    editor.blocks.focus('a', { fieldKey: 'person:second:name', offset: 2 })
    await printable('X')
    const after = editor.save().blocks
    await clickNative(blockElement(editor, 'a').querySelector('[data-person-id="first"] .oe-person__tab-select'))
    let redirects = 0
    const redirect = event => {
      if (!event.target.matches?.('.oe-person__name') || event.target.textContent !== 'Bravo') return
      redirects++
      target.focus({ preventScroll: true })
    }
    root.addEventListener('focus', redirect, true)
    try {
      await dispatchKey('z', 'KeyZ', 90, 2)
      equal(editor.save().blocks, before, 'Focus supersession changed the accepted Undo data')
      equal(redirects, 1, 'History did not try the requested disclosure exactly once')
      assert(document.activeElement === target, 'History stole the newer native focus')
      await pause()
      equal(redirects, 1, 'Rejected history disclosure was retried after the native focus decision')
      assert(document.activeElement === target, 'Deferred history completion stole the newer focus')
      equal(editor.canUndo, false)
      equal(editor.canRedo, true)

      root.removeEventListener('focus', redirect, true)
      root.focus({ preventScroll: true })
      await dispatchKey('z', 'KeyZ', 90, 2 | 8)
      equal(editor.save().blocks, after, 'A later explicit Redo stopped working after focus supersession')
      equal(document.activeElement.textContent, 'BrXavo')
    } finally {
      root.removeEventListener('focus', redirect, true)
      outside.remove()
    }
  })
}
test('LinkPreview changing its URL clears metadata belonging to the previous page',async()=>{
  let finish
  const definition=createLinkPreviewPlugin({fetchMeta:()=>new Promise(resolve=>{finish=resolve})})
  const editor=make([{id:'a',type:definition.type,dataVersion:definition.schema.currentVersion,data:{...definition.schema.createDefault(),url:'https://old.example',title:'Old',description:'Old description',image:pixel,favicon:pixel}}],{plugins:[createParagraphPlugin(),definition]})
  const input=blockElement(editor,'a').querySelector('input')
  await clickNative(input)
  await dispatchKey('a','KeyA',65,2)
  await window.__testInput('Input.insertText',{text:'https://new.example'})
  await pause(650)
  const draft=editor.save().blocks[0].data
  equal([draft.url,draft.title,draft.description,draft.image,draft.favicon],['https://new.example','','','',''],'Old page metadata was shown under a new URL')
  assert(finish,'New URL did not reach metadata resolution')
  finish({title:'New'})
  await pause(50)
  const resolved=editor.save().blocks[0].data
  equal([resolved.title,resolved.description,resolved.image,resolved.favicon],['New','','',''])
})
test('LinkPreview template menu retains its compact visual selectors and localized names',async()=>{
  const editor=pluginEditor('LinkPreview')
  const before=editor.save().blocks
  await clickNative(blockElement(editor,'a').querySelector('.oe-lp__dropdown > button'))
  const buttons=[...blockElement(editor,'a').querySelectorAll('.oe-lp__tpl-btn')]
  equal(buttons.length,7)
  for(const button of buttons){
    assert(button.querySelector('svg'),'Template menu rendered a long label in place of its visual selector')
    assert(button.getAttribute('aria-label')&&button.title,'Template selector has no accessible name')
  }
  await clickNative(buttons.find(button=>button.dataset.template==='split'))
  const after=editor.save().blocks
  equal(after[0].data.template,'split')
  await history(editor,before,after)
})
for(const variant of ['a','b','f','g']){
  test(`Attaches inline template menu switches to ${variant} and retains native history`,async()=>{
    const editor=pluginEditor('Attaches',{files:[{id:'first',url:'/alpha.txt',name:'Alpha',size:5,extension:'txt'}],variant:variant==='a'?'f':'a'})
    const before=editor.save().blocks
    const button=blockElement(editor,'a').querySelector('.oe-attaches__dropdown > button')
    assert(button,'Filled attachment lost its inline Settings menu')
    await clickNative(button)
    const option=blockElement(editor,'a').querySelector(`.oe-attaches__tpl-btn[data-variant="${variant}"]`)
    assert(option,'Attachment template selector is missing')
    await clickNative(option)
    const after=editor.save().blocks
    equal(after[0].data,{...before[0].data,variant})
    await history(editor,before,after)
  })
}
for(const action of ['add-person','remove-person','remove-link']){
  test(`Person ${action} through its button preserves IDs and one native Undo/Redo`,async()=>{
    const editor=pluginEditor('Person',{persons:[{id:'first',avatar:'',name:'Alpha',role:'Bravo',bio:'Charlie',links:[{id:'site',type:'website',url:'https://example.com'}]},{id:'second',avatar:'',name:'Delta',role:'',bio:'',links:[]}]})
    const before=editor.save().blocks
    editor.blocks.focus('a',{fieldKey:'person:first:name',offset:2})
    const selector=action==='add-person'?'button[aria-label="Add person"]':action==='remove-person'?'.oe-person__tab-remove':'.oe-person__link-remove'
    await clickNative(blockElement(editor,'a').querySelector(selector))
    const after=editor.save().blocks
    if(action==='add-person'){
      equal(after[0].data.persons.slice(0,2),before[0].data.persons)
      equal(after[0].data.persons.length,3)
      assert(after[0].data.persons[2].id)
    }else if(action==='remove-person')equal(after[0].data.persons,[before[0].data.persons[1]])
    else equal(after[0].data.persons,[{...before[0].data.persons[0],links:[]},before[0].data.persons[1]])
    await history(editor,before,after)
  })
}
for(const action of ['remove','forward','backward']){
  test(`Carousel ${action} control keeps slide identities and one native Undo/Redo`,async()=>{
    const editor=pluginEditor('Carousel',{slides:[{id:'first',type:'image',src:pixel,caption:'Alpha'},{id:'second',type:'image',src:pixel,caption:'Bravo'}],options:{autoplay:false}},{injectStyles:true})
    const before=editor.save().blocks
    if(action==='backward')await clickNative(blockElement(editor,'a').querySelector('.oe-carousel-block__nav--next'))
    editor.blocks.focus('a',{offset:2})
    const block=blockElement(editor,'a')
    if(action==='remove'){
      const remove=block.querySelector('[aria-label="Delete slide"]')
      assert(remove?.querySelector('svg path'),'Delete slide is missing its trash icon')
      await clickNative(remove)
    }else{
      await clickNative(block.querySelector('.oe-carousel-block__settings-toggle'))
      const panel=await waitForCarouselSettings(block)
      const position=panel.querySelector('select[name="slidePosition"]')
      const changes=[]
      position.addEventListener('change',event=>changes.push(event.isTrusted))
      await clickNative(position)
      if(action==='forward')await dispatchKey('ArrowDown','ArrowDown',40)
      else await dispatchKey('ArrowUp','ArrowUp',38)
      await dispatchKey('Enter','Enter',13)
      equal(changes,[true],'Slide position did not change through the native picker')
      assert(panel.isConnected,'Moving a slide closed the Settings drawer')
    }
    const after=editor.save().blocks
    equal(after[0].data.slides,action==='remove'?[before[0].data.slides[1]]:[before[0].data.slides[1],before[0].data.slides[0]])
    await history(editor,before,after)
  })
}
for(const action of ['add','remove']){
  test(`Poll ${action} option button keeps a valid minimum and native history`,async()=>{
    const editor=pluginEditor('Poll',{question:'Question',type:'single',resultsMode:'afterVote',options:[{id:'first',text:'Alpha'},{id:'second',text:'Bravo'},{id:'third',text:'Charlie'}]})
    const before=editor.save().blocks
    editor.blocks.focus('a',{fieldKey:'question',offset:2})
    await clickNative(blockElement(editor,'a').querySelector(action==='add'?'.oe-poll__add':'.oe-poll__remove'))
    const after=editor.save().blocks
    if(action==='add'){
      equal(after[0].data.options.slice(0,3),before[0].data.options)
      equal(after[0].data.options.length,4)
    }else equal(after[0].data.options,before[0].data.options.slice(1))
    await history(editor,before,after)
  })
}
for(const action of ['remove','forward']){
  test(`Gallery ${action} button keeps image identities and native history`,async()=>{
    const editor=pluginEditor('Gallery',{images:[{id:'first',url:pixel,caption:'Alpha'},{id:'second',url:pixel,caption:'Bravo'}],layout:'3a'})
    const before=editor.save().blocks
    editor.blocks.focus('a',{fieldKey:'image:first:caption',offset:2})
    const slot=blockElement(editor,'a').querySelector('[data-image-id="first"].oe-gallery__slot')
    const button=action==='remove'?slot.querySelector('.oe-gallery__slot-remove'):[...slot.querySelectorAll('button')].find(button=>button.textContent==='→')
    await clickNative(button)
    const after=editor.save().blocks
    equal(after[0].data.images,action==='remove'?[before[0].data.images[1]]:[before[0].data.images[1],before[0].data.images[0]])
    await history(editor,before,after)
  })
}
test('Image Delete keeps the block and provides one native Undo/Redo',async()=>{
  const editor=pluginEditor('Image')
  const before=editor.save().blocks
  editor.blocks.focus('a',{offset:2})
  const button=blockElement(editor,'a').querySelector('button[aria-label="Delete"]')
  await clickNative(button)
  const after=editor.save().blocks
  equal(after.map(block=>[block.id,block.type,block.data.file.url]),[['a','image','']])
  await history(editor,before,after)
})
test('Poll local vote changes results once and supports native history after choosing an option',async()=>{
  const editor=pluginEditor('Poll', undefined, { config: { allowVoting: true } })
  const before=editor.save().blocks
  editor.blocks.focus('a',{fieldKey:'question',offset:2})
  await clickNative(blockElement(editor,'a').querySelector('.oe-poll__choice'))
  equal(editor.save().blocks,before,'Selecting a vote mutated author data')
  equal(editor.canUndo,false)
  await clickNative(blockElement(editor,'a').querySelector('.oe-poll__submit'))
  const after=editor.save().blocks
  equal(after[0].data.initialResults.total,1)
  equal(after[0].data.initialResults.currentUserVote,['first'])
  equal(after[0].data.initialResults.options.find(option=>option.id==='first').votes,1)
  equal(blockElement(editor,'a').querySelector('.oe-poll__result-pct').textContent,'100%')
  await history(editor,before,after)
})
test('Gallery filled Settings exposes visual layout selectors and one native Undo/Redo', async () => {
  const editor=pluginEditor('Gallery')
  const before=editor.save().blocks
  editor.blocks.focus('a',{fieldKey:'image:first:caption',offset:2})
  const settings=blockElement(editor,'a').querySelector('.oe-gallery__settings-trigger')
  assert(settings,'Filled Gallery lost its Settings button')
  await clickNative(settings)
  equal(settings.getAttribute('aria-expanded'),'true')
  const panel=await waitForGallerySettings(blockElement(editor,'a'))
  const buttons=[...panel.querySelectorAll('.oe-gallery__layout-btn')]
  equal(buttons.length,21)
  for(const button of buttons){
    assert(button.querySelector('svg'),'Layout has no visual selector')
    assert(button.getAttribute('aria-label'),'Layout has no accessible label')
  }
  await clickNative(buttons.find(button=>button.dataset.layout==='3b'))
  const after=editor.save().blocks
  equal(after[0].data,{...before[0].data,layout:'3b'})
  assert(blockElement(editor,'a').querySelector('.oe-gallery__grid.eg--3b'),'Layout changed only in JSON')
  const drawer = panel.closest('[role="dialog"]')
  assert(drawer.checkVisibility(), 'The drawer disappeared after the layout change')
  await dispatchKey('Escape', 'Escape', 27)
  assert(!drawer.isConnected, 'Escape left the Gallery drawer mounted')
  equal(document.activeElement, settings, 'Escape lost the Gallery Settings button')
  assert(editor.blocks.focus('a', { fieldKey: 'image:first:caption', offset: 2 }))
  await history(editor,before,after)
})

test('Gallery settings retain focus and selection handed to the host during a commit', async () => {
  const editor = pluginEditor('Gallery', undefined, { injectStyles: true })
  const block = blockElement(editor, 'a')
  const outside = document.createElement('input')
  outside.value = 'Host inspector'
  document.body.append(outside)
  const unsubscribe = editor.on('transaction:committed', () => {
    outside.focus()
    outside.setSelectionRange(2, 6, 'backward')
  })
  try {
    await clickNative(block.querySelector('.oe-gallery__settings-trigger'))
    const form = await waitForGallerySettings(block)
    await clickNative(form.querySelector('[data-layout="3b"]'))
    equal(editor.save().blocks[0].data.layout, '3b')
    assert(document.activeElement === outside, 'The layout update reclaimed the host input')
    equal([outside.selectionStart, outside.selectionEnd, outside.selectionDirection], [2, 6, 'backward'])
  } finally { unsubscribe(); outside.remove() }
})

for (const state of ['empty', 'filled']) {
  test(`Gallery ${state} Settings opens in a drawer and generic block actions still work`, async () => {
    const plugin = createGalleryPlugin()
    const images = state === 'empty' ? [] : [{ id: 'image', url: pixel, caption: 'An image' }]
    const editor = make([para('before', 'Neighbor'), { id: 'a', type: 'gallery', dataVersion: 2,
      data: { ...plugin.schema.createDefault(), images } }],
    { plugins: [createParagraphPlugin(), plugin], injectStyles: true })
    editor.blocks.focus('a')
    const root = editorRoot(editor)
    const handle = root.querySelector('.oe-toolbar__drag')
    const menu = root.querySelector('.oe-settings-menu')
    const before = editor.save().blocks
    await clickNative(handle)
    assert(menu.checkVisibility())
    assert(!menu.querySelector('.oe-settings-menu__panel'), 'Gallery settings are duplicated in the block menu')
    const actions = [...menu.querySelectorAll('[role="menuitem"]')]
    for (const label of ['Move up', 'Move down', 'Delete']) {
      assert(actions.some(button => button.textContent.trim() === label), `Missing structural action ${label}`)
    }
    await clickNative(actions.find(button => button.textContent.trim() === 'Move up'))
    equal(editor.save().blocks.map(block => block.id), ['a', 'before'])
    assert(editor.undo())
    equal(editor.save().blocks, before)

    const block = blockElement(editor, 'a')
    await Promise.allSettled(block.getAnimations().map(animation => animation.finished))
    const trigger = block.querySelector('.oe-gallery__settings-trigger')
    await clickNative(trigger)
    const form = await waitForGallerySettings(block)
    assert(form.closest('.oe-gallery__settings-drawer .oe-settings-drawer__dialog').checkVisibility())
    equal(form.querySelectorAll('.oe-gallery__layout-btn').length, 21)
    await clickNative(form.querySelector('[data-layout="3b"]'))
    equal(editor.save().blocks[1].data, { ...before[1].data, layout: '3b' })
    assert(editor.undo())
    equal(editor.save().blocks, before)
    assert(!editor.canUndo)
  })
}

for(const action of ['type','results','sort','reset']){
  test(`Poll inline ${action} action matches v1 and retains one native Undo/Redo`,async()=>{
    const editor=pluginEditor('Poll',{question:'Question',type:'single',resultsMode:'always',options:[{id:'first',text:'Zulu'},{id:'second',text:'Alpha'}]})
    const before=editor.save().blocks
    editor.blocks.focus('a',{fieldKey:'question',offset:2})
    const button=blockElement(editor,'a').querySelector(`[data-poll-action="${action}"]`)
    assert(button,'Poll lost its inline '+action+' action')
    await clickNative(button)
    const after=editor.save().blocks
    if(action==='type')equal(after[0].data,{...before[0].data,type:'multiple'})
    if(action==='results')equal(after[0].data,{...before[0].data,resultsMode:'afterVote'})
    if(action==='sort')equal(after[0].data,{...before[0].data,options:[before[0].data.options[1],before[0].data.options[0]]})
    if(action==='reset'){
      equal(after[0].id,'a')
      equal(after[0].data,pluginParityFixtures.find(fixture=>fixture.name==='Poll').factory().schema.createDefault())
    }
    await history(editor,before,after)
  })
}
test('Poll runtime reset aborts a pending remote vote and rejects its late results',async()=>{
  let finish,signal
  const definition=createPollPlugin({allowVoting:true,dataSource:{
    load:async()=>({total:0,options:[{id:'first',votes:0},{id:'second',votes:0}]}),
    vote:context=>{signal=context.signal;return new Promise(resolve=>{finish=resolve})},
  }})
  const editor=make([{id:'a',type:definition.type,dataVersion:definition.schema.currentVersion,data:{...definition.schema.createDefault(),pollId:'remote',question:'Question',options:[{id:'first',text:'Alpha'},{id:'second',text:'Bravo'}]}}],{plugins:[createParagraphPlugin(),definition]})
  await pause(80)
  await clickNative(blockElement(editor,'a').querySelector('.oe-poll__choice'))
  await clickNative(blockElement(editor,'a').querySelector('.oe-poll__submit'))
  assert(finish,'Remote vote was not submitted')
  await clickNative(blockElement(editor,'a').querySelector('[data-poll-action="reset"]'))
  assert(signal.aborted,'Reset left the previous poll vote alive')
  finish({total:1,options:[{id:'first',votes:1},{id:'second',votes:0}],currentUserVote:['first']})
  await pause(60)
  equal(editor.save().blocks[0].data,definition.schema.createDefault())
  assert(!blockElement(editor,'a').querySelector('.oe-poll__status'),'Reset retained an old loading/submitting state')
  equal([...blockElement(editor,'a').querySelectorAll('.oe-poll__result-pct')].map(node=>node.textContent),['0%','0%'])
})
test('Poll runtime changing multiple choice to single corrects the previous local ballot',async()=>{
  const editor=pluginEditor('Poll',{question:'Question',type:'multiple',resultsMode:'always',options:[{id:'first',text:'Alpha'},{id:'second',text:'Bravo'}]}, { config: { allowVoting: true } })
  for(const id of ['first','second'])await clickNative(blockElement(editor,'a').querySelector(`.oe-poll__choice[data-option-id="${id}"]`))
  await clickNative(blockElement(editor,'a').querySelector('.oe-poll__submit'))
  const before=editor.save().blocks
  equal(before[0].data.initialResults.currentUserVote,['first','second'])
  await clickNative(blockElement(editor,'a').querySelector('[data-poll-action="type"]'))
  const after=editor.save().blocks
  equal(after[0].data.type,'single')
  equal(after[0].data.initialResults.currentUserVote,['first'])
  equal(after[0].data.initialResults.options.map(option=>option.votes),[1,0],'Old multiple-choice vote was still counted in the single-choice poll')
  equal(after[0].data.initialResults.total,1)
  await dispatchKey('z','KeyZ',90,2)
  equal(editor.save().blocks,before)
  await dispatchKey('z','KeyZ',90,2|8)
  equal(editor.save().blocks,after)
})
test('Carousel navigation and thumbnails use styled controls and preserve author data',async()=>{
  const editor=pluginEditor('Carousel',{slides:[{id:'first',type:'image',src:pixel,caption:'Alpha'},{id:'second',type:'image',src:pixel,caption:'Bravo'}],options:{loop:false,autoplay:false,navigation:true,pagination:true,thumbnails:true}})
  const before=editor.save().blocks
  const shell=blockElement(editor,'a')
  const previous=shell.querySelector('.oe-carousel-block__nav--prev'),next=shell.querySelector('.oe-carousel-block__nav--next')
  assert(previous.getBoundingClientRect().left<next.getBoundingClientRect().left,'Previous and Next controls lost their left/right placement')
  assert(previous.getBoundingClientRect().left-shell.querySelector('.oe-carousel-block__stage').getBoundingClientRect().left<24,'Previous control is not anchored to the left edge')
  equal(previous.disabled,true)
  equal(next.disabled,false)
  const thumbnails=[...shell.querySelectorAll('.oe-carousel-block__thumbnail')]
  equal(thumbnails.length,2,'Carousel displayed plain numbers instead of styled thumbnails')
  assert(thumbnails[0].querySelector('img'),'Image thumbnail is missing')
  equal(thumbnails[0].getAttribute('aria-current'),'true')
  await clickNative(thumbnails[1])
  equal(shell.querySelector('.oe-carousel-block__caption').textContent,'Bravo')
  equal(shell.querySelectorAll('.oe-carousel-block__thumbnail')[1].getAttribute('aria-current'),'true')
  equal(editor.save().blocks,before)
  equal(editor.canUndo,false)
  editor.setReadOnly(true)
  await clickNative(shell.querySelectorAll('.oe-carousel-block__thumbnail')[0])
  equal(shell.querySelector('.oe-carousel-block__caption').textContent,'Alpha')
  equal(editor.save().blocks,before)
})
test('Person native tab drag reorders cards with all fields and one keyboard Undo/Redo',async()=>{
  const persons=['Alpha','Bravo','Charlie'].map((name,index)=>({id:String(index),avatar:'',name,role:'Role '+name,bio:'Bio '+name,links:[]}))
  const editor=pluginEditor('Person',{persons})
  const before=editor.save().blocks
  editor.blocks.focus('a',{fieldKey:'person:0:name',offset:2})
  const tabs=blockElement(editor,'a').querySelectorAll('.oe-person__tab:not(.oe-person__tab--add)')
  let styledStart=false,styledTarget=false
  tabs[0].addEventListener('dragstart',()=>{styledStart=tabs[0].classList.contains('oe-person__tab--dragging')},{once:true})
  tabs[2].addEventListener('dragover',()=>{styledTarget=tabs[2].classList.contains('oe-person__tab--dragover')})
  const from=tabs[0].getBoundingClientRect(),to=tabs[2].getBoundingClientRect()
  await window.__testInput('Input.drag',{from:{x:from.left+from.width/2,y:from.top+from.height/2},to:{x:to.left+to.width/2,y:to.top+to.height/2}})
  await pause(40)
  const after=editor.save().blocks
  assert(styledStart&&styledTarget,'Person tab drag lost its visible source and target feedback')
  equal(after[0].data.persons,[persons[1],persons[2],persons[0]])
  await history(editor,before,after)
})
function comparisonData(value){
  if(Array.isArray(value))return value.map(comparisonData)
  if(value&&typeof value==='object')return Object.fromEntries(Object.entries(value).filter(([key])=>key!=='id').map(([key,item])=>[key,comparisonData(item)]))
  return value
}
for(const fixture of pluginParityFixtures){
  for(const action of ['Move up','Move down','Duplicate','Delete']){
    test(`${fixture.name} block menu ${action} keeps data, order and one native Undo/Redo`,async()=>{
      const definition=fixture.factory()
      const editor=make([para('lead','Before'),{id:'a',type:definition.type,dataVersion:definition.schema.currentVersion,data:{...definition.schema.createDefault(),...fixture.data}},para('trail','After')],{
        plugins:[createParagraphPlugin(),... (definition.type==='paragraph'?[]:[definition])],
      })
      const before=editor.save().blocks
      await chooseSetting(editor,action)
      const after=editor.save().blocks
      if(action==='Move up')equal(after,[before[1],before[0],before[2]])
      else if(action==='Move down')equal(after,[before[0],before[2],before[1]])
      else if(action==='Delete')equal(after,[before[0],before[2]])
      else{
        equal(after.length,4)
        equal([after[0],after[1],after[3]],before)
        equal(after[2].type,definition.type)
        equal(comparisonData(after[2].data),comparisonData(before[1].data),'Duplicate changed author content or plugin settings')
        assert(after[2].id!=='a','Duplicate reused the source block ID')
      }
      await history(editor,before,after)
    })
  }
}
for(const confirming of [false,true]){
  test(`Person avatar crop ${confirming?'Apply':'Cancel'} through real dialog controls preserves author data and history`,async()=>{
    let uploaded=null
    const definition=createPersonPlugin({uploadFile:async file=>{uploaded=file;return {url:pixel}}})
    const editor=make([{id:'a',type:definition.type,dataVersion:definition.schema.currentVersion,data:{persons:[{id:'first',avatar:'',name:'Alpha',role:'Bravo',bio:'Charlie',links:[]}]}}],{plugins:[createParagraphPlugin(),definition]})
    const before=editor.save().blocks
    editor.blocks.focus('a',{fieldKey:'person:first:name',offset:2})
    let picker
    const original=HTMLInputElement.prototype.click
    HTMLInputElement.prototype.click=function(){if(this.type==='file')picker=this;else original.call(this)}
    try{await clickNative(blockElement(editor,'a').querySelector('.oe-person__avatar-upload'))}
    finally{HTMLInputElement.prototype.click=original}
    assert(picker,'Avatar button did not open its file picker')
    const transfer=new DataTransfer()
    transfer.items.add(new File([await (await fetch(pixel)).blob()],'avatar.png',{type:'image/png'}))
    picker.files=transfer.files
    picker.dispatchEvent(new Event('change',{bubbles:true}))
    const deadline=performance.now()+2500
    while(!document.querySelector('.oe-cropper-btn--confirm')&&!document.querySelector('.oe-cropper-btn--cancel')&&performance.now()<deadline)await pause(20)
    const button=document.querySelector(confirming?'.oe-cropper-btn--confirm':'.oe-cropper-btn--cancel')
    assert(button,'Cropper dialog was not opened')
    await pause(150)
    await clickNative(button)
    while(confirming&&!uploaded&&performance.now()<deadline)await pause(20)
    equal(document.querySelectorAll('.oe-cropper-overlay').length,0,'Crop dialog remained open after its completed action')
    if(confirming){
      assert(uploaded&&uploaded.type==='image/webp'&&uploaded.size>0,'Crop did not produce an actual image for upload')
      const after=editor.save().blocks
      equal(after[0].data.persons,[{...before[0].data.persons[0],avatar:pixel}])
      await history(editor,before,after)
    }else{
      equal(uploaded,null)
      equal(editor.save().blocks,before)
      equal(editor.canUndo,false)
    }
  })
}
await run()
