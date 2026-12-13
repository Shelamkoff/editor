import test from 'node:test'
import assert from 'node:assert/strict'
import { setImmediate as settle } from 'node:timers/promises'
import { InlinePopupHost } from '../../../core/InlinePopupHost.js'
import { createMentionPlugin } from '@shelamkoff/rector-plugin-mention'

class Text {
  constructor(value,ownerDocument){this.data=String(value);this.ownerDocument=ownerDocument;this.nodeType=3;this.parentNode=null}
  get textContent(){return this.data}
  get parentElement(){return this.parentNode}
  remove(){
    if(!this.parentNode)return
    const children=this.parentNode.childNodes
    children.splice(children.indexOf(this),1)
    this.parentNode=null
  }
}

class Element {
  constructor(ownerDocument,tag='div') {
    this.ownerDocument = ownerDocument
    this.nodeType=1
    this.tagName=tag.toUpperCase()
    this.parentNode = null
    this.childNodes = []
    this.style = { removeProperty() {}, setProperty() {} }
    this.classList = { add() {}, remove() {}, toggle() {} }
    this.attributes = new Map()
    this.dataset={}
    this.scrollHeight = 24
    this.scrollWidth = 24
    this.isRoot = false
    this.textContent = ''
  }
  get isConnected() { return this.isRoot || Boolean(this.parentNode?.isConnected) }
  get children() { return this.childNodes }
  get firstChild(){return this.childNodes[0]??null}
  get parentElement(){return this.parentNode}
  get textContent(){return this.childNodes.map(child=>child.textContent).join('')}
  set textContent(value){
    this.replaceChildren(...(String(value)?[new Text(value,this.ownerDocument)]:[]))
  }
  contains(node) {
    for (let current = node; current; current = current.parentNode) {
      if (current === this) return true
    }
    return false
  }
  appendChild(child) {
    child.remove()
    this.childNodes.push(child)
    child.parentNode = this
    return child
  }
  replaceChildren(...children) {
    for (const child of [...this.childNodes]) child.remove()
    for (const child of children) this.appendChild(child)
  }
  remove() {
    if (!this.parentNode) return
    const children = this.parentNode.childNodes
    children.splice(children.indexOf(this), 1)
    this.parentNode = null
  }
  setAttribute(key, value) { this.attributes.set(key, String(value)) }
  getAttribute(key) { return this.attributes.get(key) ?? null }
  removeAttribute(key) { this.attributes.delete(key) }
  closest(selector){
    for(let element=this;element;element=element.parentElement){
      if(selector==='[data-inline-plugin="mention"]'&&element.getAttribute('data-inline-plugin')==='mention')return element
      if(selector==='[contenteditable="true"]'&&element.getAttribute('contenteditable')==='true')return element
    }
    return null
  }
  focus(){
    this.ownerDocument.activeElement=this
    this.ownerDocument.dispatch('focusin',{target:this})
  }
  addEventListener() {}
  querySelector() { return null }
  getBoundingClientRect() {
    return { left: 10, top: 20, bottom: 40, width: 24, height: 20 }
  }
}

function fixture(options = {}) {
  const pendingTimers = new Map()
  const listeners=new Map()
  const native={
    anchorNode:null,focusNode:null,anchorOffset:0,focusOffset:0,
    get isCollapsed(){return this.anchorNode===this.focusNode&&this.anchorOffset===this.focusOffset},
    get rangeCount(){return this.anchorNode?1:0},
    setBaseAndExtent(anchorNode,anchorOffset,focusNode,focusOffset){Object.assign(this,{anchorNode,anchorOffset,focusNode,focusOffset})},
    removeAllRanges(){this.anchorNode=null;this.focusNode=null},
    addRange(range){this.setBaseAndExtent(range.startContainer,range.startOffset,range.endContainer,range.endOffset)},
  }
  let timerId = 0
  const ownerDocument = {
    defaultView: {
      HTMLElement: Element,
      Node: Element,
      AbortController,
      getSelection:()=>native,
      innerWidth: 1000,
      innerHeight: 800,
      addEventListener() {},
      setTimeout(callback) {
        const id = ++timerId
        pendingTimers.set(id, callback)
        return id
      },
      clearTimeout(id) { pendingTimers.delete(id) },
    },
    documentElement: { clientWidth: 1000 },
    createElement(tag) { return new Element(ownerDocument,tag) },
    createRange(){
      return {
        selectNodeContents(element){this.startContainer=element;this.startOffset=0;this.endContainer=element;this.endOffset=element.childNodes.length},
        setStart(node,offset){this.startContainer=node;this.startOffset=offset},
        setEnd(node,offset){this.endContainer=node;this.endOffset=offset},
        collapse(){this.endContainer=this.startContainer;this.endOffset=this.startOffset},
        toString(){return this.endContainer.textContent.slice(0,this.endOffset)},
      }
    },
    addEventListener(type,handler,options={}){
      const list=listeners.get(type)??[]
      list.push(handler);listeners.set(type,list)
      options.signal?.addEventListener('abort',()=>ownerDocument.removeEventListener(type,handler),{once:true})
    },
    removeEventListener(type,handler){listeners.set(type,(listeners.get(type)??[]).filter(value=>value!==handler))},
    dispatch(type,event){for(const handler of [...(listeners.get(type)??[])])handler(event)},
  }
  const root = ownerDocument.createElement('div')
  root.isRoot = true
  const anchor = ownerDocument.createElement('p')
  anchor.setAttribute('contenteditable','true')
  root.appendChild(anchor)
  const host = new InlinePopupHost({ root })
  const controller = new AbortController()
  const runtime = createMentionPlugin({ debounceDelay: 20, ...options }).setup({
    ownerDocument,
    signal: controller.signal,
    t: (_key, fallback) => fallback,
    showPopup: (field, content, cleanup) => host.showPopup('mention', field, content, cleanup),
  })
  return { root, anchor, host, controller, runtime, pendingTimers,ownerDocument,native,
    listenerCount:type=>(listeners.get(type)??[]).length }
}

test('builtin Mention refreshes search without handing a connected popup back to the host', () => {
  const { root, anchor, host, controller, runtime, pendingTimers } = fixture()
  try {
    for (const query of ['', 'a', 'ab', 'a']) {
      runtime.onTriggerQuery({ anchor, query })
      assert.equal(root.children.length, 2, 'exactly one popup belongs to Mention')
      assert.equal(anchor.getAttribute('aria-expanded'), 'true')
      assert.equal(pendingTimers.size, 1, 'the previous debounced search is retired')
    }
    runtime.onTriggerCancel()
    assert.equal(root.children.length, 1)
    assert.equal(anchor.getAttribute('aria-expanded'), null)
    assert.equal(pendingTimers.size, 0)
  } finally {
    runtime.destroy()
    host.destroy()
    controller.abort()
  }
})

test('Mention replacement does not retain a stale presentation during teardown', () => {
  const { root, anchor, host, controller, runtime } = fixture()
  try {
    runtime.onTriggerQuery({ anchor, query: '' })
    const former = root.children[1]
    runtime.onTriggerQuery({ anchor, query: 'second' })
    assert.notEqual(root.children[1], former, 'the successor owns a fresh surface')
    assert.equal(former.isConnected, false)
    assert.equal(root.children.length, 2)
  } finally {
    runtime.destroy()
    host.destroy()
    controller.abort()
  }
  assert.equal(root.children.length, 1)
})

test('Mention shows an empty result only after the first page resolves', async () => {
  let resolveSearch
  let emptyRenders = 0
  let loadingRow
  const search = new Promise(resolve => { resolveSearch = resolve })
  const h = fixture({
    searchFunction: () => search,
    renderLoading() {
      loadingRow = h.ownerDocument.createElement('span')
      loadingRow.textContent = 'Loading...'
      return loadingRow
    },
    renderNoResults() { emptyRenders++ },
  })
  try {
    h.runtime.onTriggerQuery({ anchor: h.anchor, query: 'Ada' })
    const popup = h.root.children[1]
    assert.equal(popup.textContent, 'Loading...')
    assert.equal(loadingRow.getAttribute('role'), 'status')
    const [timer, runSearch] = h.pendingTimers.entries().next().value
    h.pendingTimers.delete(timer)
    runSearch()
    assert.equal(popup.textContent, 'Loading...')
    assert.equal(emptyRenders, 0)

    resolveSearch([])
    await search
    assert.equal(popup.textContent, 'No results')
    assert.equal(emptyRenders, 1)
  } finally {
    h.runtime.destroy()
    h.host.destroy()
    h.controller.abort()
  }
})

test('Mention cannot insert an old candidate when search metadata opens a new query', async t => {
  const commits = []
  const h = fixture({
    async searchFunction(query) {
      if (query === 'new') return [{ id: 'new', name: 'New' }]
      return {
        items: [{ id: 'old', name: 'Old' }],
        get nextPageUrl() {
          h.runtime.onTriggerQuery(next)
          return null
        },
      }
    },
    renderItem(item) {
      const row = h.ownerDocument.createElement('span')
      row.textContent = item.name
      return row
    },
  })
  t.after(() => { h.runtime.destroy(); h.host.destroy(); h.controller.abort() })
  const next = { anchor: h.anchor, query: 'new', commit(data) { commits.push(data); return true } }
  const search = async () => {
    const [timer, runSearch] = h.pendingTimers.entries().next().value
    h.pendingTimers.delete(timer)
    runSearch()
    await Promise.resolve()
  }
  h.runtime.onTriggerQuery({ anchor: h.anchor, query: 'old' })
  await search()
  assert.equal(h.root.children[1].textContent, 'Loading...')
  assert.equal(h.runtime.onTriggerKeydown({ key: 'Enter' }, next), 'pass')
  await search()
  assert.equal(h.root.children[1].textContent, 'New')
  assert.equal(h.runtime.onTriggerKeydown({ key: 'Enter' }, next), 'handled')
  assert.deepEqual(commits, [{ id: 'new', name: 'New' }])
})

test('Mention preserves visible candidates when a later page fails', async () => {
  const requests = []
  const commits = []
  const candidate = { id: 'ada', name: 'Ada' }
  const h = fixture({
    async searchFunction(query, cursor) {
      requests.push([query, cursor])
      if (cursor) throw new Error('Second page is unavailable')
      return { items: [candidate], nextPageUrl: 'page-2' }
    },
    renderItem(item) {
      const row = h.ownerDocument.createElement('span')
      row.textContent = item.name
      return row
    },
  })
  const session = {
    anchor: h.anchor,
    query: 'Ada',
    commit(data) { commits.push(data); return true },
  }
  try {
    h.runtime.onTriggerQuery(session)
    const [timer, runSearch] = h.pendingTimers.entries().next().value
    h.pendingTimers.delete(timer)
    runSearch()
    await Promise.resolve()

    const popup = h.root.children[1]
    assert.equal(popup.textContent, 'Ada')
    assert.equal(h.runtime.onTriggerKeydown({ key: 'ArrowDown' }, session), 'handled')
    assert.equal(popup.textContent, 'AdaLoading...')
    await Promise.resolve()

    assert.equal(popup.textContent, 'Ada')
    assert.deepEqual(requests, [['Ada', null], ['Ada', 'page-2']])
    assert.equal(h.runtime.onTriggerKeydown({ key: 'Enter' }, session), 'handled')
    assert.deepEqual(commits, [candidate])
  } finally {
    h.runtime.destroy()
    h.host.destroy()
    h.controller.abort()
  }
})

for (const action of ['destroy', 'replace']) {
  test(`Mention loading renderer can ${action} its own search`, () => {
    let replaced = false
    const h = fixture({
      renderLoading() {
        const loader = h.ownerDocument.createElement('span')
        loader.textContent = replaced ? 'Successor loading' : 'Original loading'
        if (!replaced) {
          replaced = true
          if (action === 'replace') h.runtime.onTriggerQuery({ anchor: h.anchor, query: 'new' })
          else h.runtime.destroy()
        }
        return loader
      },
    })
    try {
      h.runtime.onTriggerQuery({ anchor: h.anchor, query: 'old' })
      if (action === 'replace') {
        assert.equal(h.root.children.length, 2)
        assert.equal(h.root.children[1].textContent, 'Successor loading')
        assert.equal(h.pendingTimers.size, 1)
        assert.equal(h.anchor.getAttribute('aria-expanded'), 'true')
      } else {
        assert.equal(h.root.children.length, 1)
        assert.equal(h.pendingTimers.size, 0)
        assert.equal(h.anchor.getAttribute('aria-expanded'), null)
      }
    } finally {
      h.runtime.destroy()
      h.host.destroy()
      h.controller.abort()
    }
  })
}

for (const results of [[], [{ id: 'ada', name: 'Ada' }]]) {
  test(`Mention ${results.length ? 'candidate' : 'empty'} renderer cannot populate a successor search`, async () => {
    const replaceSearch = () => {
      h.runtime.onTriggerQuery({ anchor: h.anchor, query: 'second' })
      const staleRow = h.ownerDocument.createElement('span')
      staleRow.textContent = 'Previous query'
      return staleRow
    }
    const h = fixture({
      async searchFunction() { return results },
      renderItem: replaceSearch,
      renderNoResults: replaceSearch,
    })
    try {
      h.runtime.onTriggerQuery({ anchor: h.anchor, query: 'first' })
      const [timer, runSearch] = h.pendingTimers.entries().next().value
      h.pendingTimers.delete(timer)
      runSearch()
      await Promise.resolve()

      assert.equal(h.root.children.length, 2)
      assert.equal(h.root.children[1].textContent, 'Loading...')
      assert.equal(h.pendingTimers.size, 1)
      assert.equal(h.anchor.getAttribute('aria-expanded'), 'true')
    } finally {
      h.runtime.destroy()
      h.host.destroy()
      h.controller.abort()
    }
  })
}

for(const action of ['backspace','paste','composition','backspace after interrupted composition']){
  for(const transfer of action==='composition'?['none','outside','field','queued-field']:['none','outside','field']){
    test(`Mention ${action} preserves ${transfer} native caret after label commit`,async()=>{
      const h=fixture(),doc=h.ownerDocument,native=h.native
      const keep=doc.createElement('p'),outside=doc.createElement('input')
      keep.textContent='charlie'
      keep.setAttribute('contenteditable','true')
      outside.selectionStart=1;outside.selectionEnd=3
      h.root.appendChild(keep);h.root.appendChild(outside)
      let data={id:'ada',name:'Ada'},widget,observed=null
      const commits=[]
      const position=()=>({anchorNode:native.anchorNode,anchorOffset:native.anchorOffset,
        focusNode:native.focusNode,focusOffset:native.focusOffset})
      const assertPosition=(expected,message)=>{
        assert.equal(native.anchorNode===expected.anchorNode&&native.focusNode===expected.focusNode,true,message)
        assert.deepEqual([native.anchorOffset,native.focusOffset],[expected.anchorOffset,expected.focusOffset],message)
      }
      const context={
        id:'m',blockId:'a',fieldKey:'text',signal:h.controller.signal,
        isReadOnly:()=>false,getData:()=>({...data}),
        updateData(producer){
          data=producer({...data})
          widget.update(data)
          commits.push({...data})
          if(transfer==='outside')outside.focus()
          if(transfer==='field'){
            keep.focus()
            native.setBaseAndExtent(keep.firstChild,2,keep.firstChild,2)
          }
          observed=position()
        },
        beginTask(){
          const controller=new AbortController()
          return {signal:controller.signal,cancel:()=>controller.abort(),
            commit(producer){context.updateData(producer);return true}}
        },
      }
      widget=h.runtime.create('m',data,context)
      const span=widget.element
      span.setAttribute('data-inline-plugin','mention')
      h.anchor.appendChild(span)
      h.anchor.focus()
      native.setBaseAndExtent(span.firstChild,action==='paste'?2:3,span.firstChild,3)
      const event={target:h.anchor,cancelable:true,defaultPrevented:false,
        preventDefault(){this.defaultPrevented=true},getTargetRanges:()=>[]}
      try{
        if(action==='backspace after interrupted composition'){
          doc.dispatch('compositionstart',event)
          span.textContent='@Aにda'
          widget.setReadOnly(true)
          widget.setReadOnly(false)
          native.setBaseAndExtent(span.firstChild,3,span.firstChild,3)
        }
        if(action.startsWith('backspace'))doc.dispatch('beforeinput',{...event,inputType:'deleteContentBackward'})
        if(action==='paste')doc.dispatch('paste',{...event,type:'paste',clipboardData:{types:['text/plain'],getData:()=> 'L'}})
        if(action==='composition'){
          doc.dispatch('compositionstart',event)
          span.textContent='@Aña'
          native.setBaseAndExtent(span.firstChild,3,span.firstChild,3)
          doc.dispatch('compositionend',{...event,data:'ñ'})
          if(transfer==='queued-field'){
            keep.focus()
            native.setBaseAndExtent(keep.firstChild,2,keep.firstChild,2)
          }
          await Promise.resolve()
        }
        const name=action.startsWith('backspace')?'Aa':action==='paste'?'ALa':'Aña'
        assert.deepEqual(commits,[{id:'ada',name}],'the label edit must commit once')
        assert.equal(span.textContent,'@'+name)
        if(transfer==='none'){
          const offset=action.startsWith('backspace')?2:3
          assertPosition({anchorNode:span.firstChild,anchorOffset:offset,focusNode:span.firstChild,focusOffset:offset},
            'an uninterrupted label edit lost its planned native caret')
        }else{
          assertPosition(observed,'the old Mention completion overwrote a newer caret owner')
          assert.equal(doc.activeElement,transfer.endsWith('field')?keep:outside)
          if(transfer==='outside')assert.deepEqual([outside.selectionStart,outside.selectionEnd],[1,3])
        }
      }finally{
        widget.destroy();h.runtime.destroy();h.host.destroy();h.controller.abort()
      }
    })
  }
}

test('Mention runtime teardown releases document focus observation before its enclosing scope aborts',()=>{
  const h=fixture()
  assert.equal(h.listenerCount('focusin'),1)
  h.runtime.destroy()
  assert.equal(h.controller.signal.aborted,false)
  assert.equal(h.listenerCount('focusin'),0,'the document retained the disposed Mention focus owner')
  h.host.destroy()
  h.controller.abort()
})

function startPendingSearch(h) {
  assert.equal(h.pendingTimers.size, 1, 'one search must be scheduled for the active query')
  const [id, start] = h.pendingTimers.entries().next().value
  h.pendingTimers.delete(id)
  start()
}

// Search providers, keyboard handling and committed widget data are public
// extension seams. The owning DOM double does not emulate provider success.
test('Mention paginates with the returned cursor and commits only the chosen entity identity and name', async () => {
  const requests = [], commits = [], observed = []
  const h = fixture({
    searchFunction(query, cursor, { signal }) {
      return new Promise((resolve, reject) => requests.push({ query, cursor, signal, resolve, reject }))
    },
    renderItem(item) {
      const row = h.ownerDocument.createElement('span')
      row.textContent = item.name
      return row
    },
    onMentionSelect(value) { observed.push(value) },
  })
  const session = { anchor: h.anchor, query: 'Al', commit(data, options) { commits.push({ data, options }); return true } }
  try {
    h.runtime.onTriggerQuery(session)
    startPendingSearch(h)
    assert.equal(requests.length, 1)
    assert.deepEqual([requests[0].query, requests[0].cursor], ['Al', null])
    assert.ok(requests[0].signal instanceof AbortSignal && !requests[0].signal.aborted)
    requests[0].resolve({ items: [{ id: 'alice', name: 'Alice', details: 'First page' }], nextPageUrl: 'opaque:second?cursor=abc' })
    await settle()
    const popup = h.root.children[1]
    assert.equal(popup.textContent, 'Alice')
    assert.equal(h.runtime.onTriggerKeydown({ key: 'ArrowDown' }, session), 'handled')
    assert.equal(requests.length, 2)
    assert.deepEqual([requests[1].query, requests[1].cursor], ['Al', 'opaque:second?cursor=abc'])
    assert.ok(requests[1].signal instanceof AbortSignal && !requests[1].signal.aborted)
    assert.notEqual(requests[0].signal, requests[1].signal)
    h.runtime.onTriggerKeydown({ key: 'ArrowDown' }, session)
    assert.equal(requests.length, 2, 'pagination already in flight must not be duplicated')
    requests[1].resolve({ items: [null, { id: {}, name: 'Invalid ID' }, { id: 'invalid' },
      { id: 42, name: 'Alfred', details: 'Not persisted', avatar: '/avatar.png' }], nextPageUrl: null })
    await settle()
    assert.equal(popup.textContent, 'AliceAlfred', 'page two must append only valid candidates')
    assert.equal(h.runtime.onTriggerKeydown({ key: 'ArrowDown' }, session), 'handled')
    const listbox = popup.children.find(child => child.getAttribute('role') === 'listbox')
    assert.ok(listbox)
    assert.deepEqual(listbox.children.map(row => row.getAttribute('aria-selected')), ['false', 'true'])
    assert.equal(h.runtime.onTriggerKeydown({ key: 'Enter' }, session), 'handled')
    assert.deepEqual(commits, [{ data: { id: '42', name: 'Alfred' }, options: { trailingText: '\u00a0' } }])
    assert.deepEqual(observed, [{ id: 42, name: 'Alfred' }])
    assert.equal(h.root.children.length, 1)
    assert.equal(h.anchor.getAttribute('aria-expanded'), null)
  } finally { h.runtime.destroy(); h.host.destroy(); h.controller.abort() }
})

for (const outcome of ['fulfilled', 'rejected']) {
  test(`Mention replaces a pending query and ignores its late ${outcome} result`, async () => {
    const requests = [], commits = []
    const h = fixture({
      searchFunction(query, cursor, { signal }) {
        return new Promise((resolve, reject) => requests.push({ query, cursor, signal, resolve, reject }))
      },
      renderItem(item) {
        const row = h.ownerDocument.createElement('span')
        row.textContent = item.name
        return row
      },
    })
    const session = query => ({ anchor: h.anchor, query, commit(data) { commits.push([query, data]); return true } })
    const older = session('Old'), newer = session('New')
    try {
      h.runtime.onTriggerQuery(older)
      startPendingSearch(h)
      assert.equal(requests.length, 1)
      const retired = h.root.children[1]
      h.runtime.onTriggerQuery(newer)
      assert.equal(requests[0].signal.aborted, true)
      assert.equal(retired.isConnected, false)
      startPendingSearch(h)
      assert.deepEqual(requests.map(request => [request.query, request.cursor]), [['Old', null], ['New', null]])
      assert.notEqual(requests[0].signal, requests[1].signal)
      assert.equal(requests[1].signal.aborted, false)
      requests[1].resolve([{ id: 'new', name: 'New entity' }])
      await settle()
      const active = h.root.children[1]
      assert.equal(active.textContent, 'New entity')
      if (outcome === 'fulfilled') requests[0].resolve([{ id: 'old', name: 'Retired entity' }])
      else requests[0].reject(new Error('Retired search failed'))
      await settle()
      assert.equal(h.root.children[1], active)
      assert.equal(active.textContent, 'New entity')
      assert.equal(h.runtime.onTriggerKeydown({ key: 'Enter' }, older), 'pass')
      assert.deepEqual(commits, [])
      assert.equal(h.runtime.onTriggerKeydown({ key: 'Enter' }, newer), 'handled')
      assert.deepEqual(commits, [['New', { id: 'new', name: 'New entity' }]])
    } finally { h.runtime.destroy(); h.host.destroy(); h.controller.abort() }
  })
}

for (const retirement of ['Escape', 'destroy']) {
  test(`Mention ${retirement} cancels pending search before a late provider result`, async () => {
    let finish, signal, cancellations = 0
    const commits = []
    const h = fixture({ searchFunction(_query, _cursor, context) {
      signal = context.signal
      return new Promise(resolve => { finish = resolve })
    } })
    const session = { anchor: h.anchor, query: 'Pending', commit(data) { commits.push(data); return true }, cancel() { cancellations++ } }
    try {
      h.runtime.onTriggerQuery(session)
      startPendingSearch(h)
      assert.ok(signal instanceof AbortSignal && !signal.aborted)
      if (retirement === 'Escape') assert.equal(h.runtime.onTriggerKeydown({ key: 'Escape' }, session), 'handled')
      else h.runtime.destroy()
      assert.equal(signal.aborted, true)
      assert.equal(cancellations, retirement === 'Escape' ? 1 : 0)
      finish([{ id: 'late', name: 'Retired candidate' }])
      await settle()
      assert.equal(h.root.children.length, 1)
      assert.equal(h.anchor.getAttribute('aria-expanded'), null)
      assert.equal(h.runtime.onTriggerKeydown({ key: 'Enter' }, session), 'pass')
      assert.deepEqual(commits, [])
    } finally { h.runtime.destroy(); h.host.destroy(); h.controller.abort() }
  })
}

for (const retirement of ['cancel', 'replacement', 'Escape']) test(
  'Mention keeps a new query started by the previous search abort handler during ' + retirement, async () => {
  const commits = []
  const h = fixture({
    searchFunction(query, cursor, { signal }) {
      if (query === 'old') return new Promise(resolve => {
        signal.addEventListener('abort', () => {
          h.runtime.onTriggerQuery(next)
          resolve([{ id: 'old', name: 'Obsolete' }])
        }, { once: true })
      })
      return Promise.resolve([{ id: 'new', name: 'Current' }])
    },
  })
  const next = { anchor: h.anchor, query: 'new', commit(data) { commits.push(data); return true } }
  try {
    const old = { anchor: h.anchor, query: 'old', cancel() { h.runtime.onTriggerCancel() } }
    h.runtime.onTriggerQuery(old)
    startPendingSearch(h)
    if (retirement === 'cancel') h.runtime.onTriggerCancel()
    else if (retirement === 'Escape') h.runtime.onTriggerKeydown({ key: 'Escape' }, old)
    else h.runtime.onTriggerQuery({ anchor: h.anchor, query: 'superseded' })
    await settle()
    assert.equal(h.anchor.getAttribute('aria-expanded'), 'true')
    startPendingSearch(h)
    await settle()
    assert.equal(h.runtime.onTriggerKeydown({ key: 'Enter' }, next), 'handled')
    assert.deepEqual(commits, [{ id: 'new', name: 'Current' }])
    assert.equal(h.root.children.length, 1)
  } finally { h.runtime.destroy(); h.host.destroy(); h.controller.abort() }
})

test('Mention accepts composition confirmation only from the field where it started', async () => {
  const h = fixture()
  const outside = h.ownerDocument.createElement('input')
  h.root.appendChild(outside)
  const commits = []
  const initial = { id: 'ada', name: 'Ada' }
  const widget = h.runtime.create('m', initial, {
    id: 'm', blockId: 'a', fieldKey: 'text', signal: h.controller.signal,
    getData: () => commits.at(-1) ?? initial, isReadOnly: () => false,
    beginTask() {
      const controller = new AbortController()
      return { signal: controller.signal, cancel: () => controller.abort(),
        commit(producer) { commits.push(producer(initial)); return true } }
    },
  })
  try {
    const span = widget.element
    span.setAttribute('data-inline-plugin', 'mention')
    h.anchor.appendChild(span)
    h.anchor.focus()
    h.native.setBaseAndExtent(span.firstChild, 2, span.firstChild, 2)
    h.ownerDocument.dispatch('compositionstart', { target: h.anchor })
    span.textContent = '@Aにda'
    h.ownerDocument.dispatch('compositionend', { target: outside, data: 'other' })
    await settle()
    assert.deepEqual(commits, [])
    span.textContent = '@A日本da'
    h.ownerDocument.dispatch('compositionend', { target: h.anchor, data: '日本' })
    await settle()
    assert.deepEqual(commits, [{ id: 'ada', name: 'A日本da' }])
  } finally { widget.destroy(); h.runtime.destroy(); h.host.destroy(); h.controller.abort() }
})
