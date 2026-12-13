import { createDelimiterRenderer } from '@shelamkoff/rector-renderer-delimiter'
import { createTableRenderer } from '@shelamkoff/rector-renderer-table'

import test from 'node:test'
import assert from 'node:assert/strict'
import { runInNewContext } from 'node:vm'
import { isPlainObjectPrototype } from '@shelamkoff/rector-model/shared/jsonData.js'

class FakeElement {
  constructor(tagName) {
    this.tagName = tagName.toUpperCase()
    this.className = ''
    this.dataset = {}
    this.style = {}
    this.childNodes = []
    this.parentNode = null
    this.textContent = ''
  }

  get children() {
    return this.childNodes
  }

  get firstChild() { return this.childNodes[0] ?? null }
  get nextSibling() {
    const siblings = this.parentNode?.childNodes ?? []
    return siblings[siblings.indexOf(this) + 1] ?? null
  }
  remove() { this.#detach(this) }
  insertBefore(child, anchor) {
    if (anchor !== null && !this.childNodes.includes(anchor)) throw new Error('NotFoundError')
    if (child === anchor) return child
    this.#detach(child)
    const index = anchor === null ? this.childNodes.length : this.childNodes.indexOf(anchor)
    this.childNodes.splice(index, 0, child)
    child.parentNode = this
    return child
  }

  appendChild(child) {
    this.#detach(child)
    this.childNodes.push(child)
    child.parentNode = this
    return child
  }

  replaceChildren(...children) {
    for (const child of this.childNodes) child.parentNode = null
    this.childNodes = []
    for (const child of children) this.appendChild(child)
  }

  querySelectorAll() {
    return []
  }

  #detach(child) {
    if (!child.parentNode) return
    const siblings = child.parentNode.childNodes
    const index = siblings.indexOf(child)
    if (index >= 0) siblings.splice(index, 1)
    child.parentNode = null
  }
}

globalThis.document = {
  createElement(tagName) {
    return new FakeElement(tagName)
  },
  createDocumentFragment() {
    return new FakeElement('fragment')
  },
}
globalThis.HTMLElement = FakeElement

const passthroughSchema = Object.freeze({
  currentVersion: 1,
  createDefault: () => ({}),
  decode({ dataVersion, data }) {
    if (dataVersion !== 1) throw new RangeError('unsupported data version')
    if (!data || typeof data !== 'object' || Array.isArray(data)) throw new TypeError('data must be an object')
    return { dataVersion: 1, data: { ...data } }
  },
  encode(data) {
    if (!data || typeof data !== 'object' || Array.isArray(data)) throw new TypeError('data must be an object')
    return { dataVersion: 1, data: { ...data } }
  },
})

const CURRENT_DATA_VERSION=Object.freeze({
  paragraph:2,heading:2,list:2,checklist:2,table:2,columns:2,gallery:2,attaches:2,person:2,
})
let currentFixtureId=0
function currentBlock(value){
  if(!value||typeof value!=='object'||Array.isArray(value))return value
  if(!isPlainObjectPrototype(Object.getPrototypeOf(value)))return value
  if(Object.hasOwn(value,'id')&&Object.hasOwn(value,'dataVersion'))return value
  const block={...value}
  if(!Object.hasOwn(block,'id'))block.id=`fixture-${++currentFixtureId}`
  if(!Object.hasOwn(block,'dataVersion'))block.dataVersion=CURRENT_DATA_VERSION[block.type]??1
  return block
}
function currentDocument(value){
  if(!value||typeof value!=='object'||Array.isArray(value))return value
  if(!isPlainObjectPrototype(Object.getPrototypeOf(value)))return value
  if(Object.hasOwn(value,'version')&&Array.isArray(value.blocks)
    && value.blocks.every(block=>currentBlock(block)===block))return value
  const document={...value}
  if(!Object.hasOwn(document,'version'))document.version='2.0.0'
  if(Array.isArray(document.blocks)){
    const blocks=[]
    for(let index=0;index<document.blocks.length;index++){
      if(!Object.hasOwn(document.blocks,index)){
        blocks.length=document.blocks.length
        continue
      }
      blocks[index]=currentBlock(document.blocks[index])
    }
    document.blocks=blocks
  }
  return document
}
function CurrentFixtureRenderer(Base){
  return class extends Base{
    renderBlock(block){return super.renderBlock(currentBlock(block))}
    render(data){return super.render(currentDocument(data))}
    renderTo(data,container){return super.renderTo(currentDocument(data),container)}
  }
}

test('strict renderer validation rejects lossy built-in data with a content-free issue', async () => {
  const { EditorRenderer: BaseEditorRenderer } = await import('@shelamkoff/rector-renderer')
  const EditorRenderer=CurrentFixtureRenderer(BaseEditorRenderer)
  const issues = []
  const renderer = new EditorRenderer({
    onValidationError: issue => issues.push(issue),
  })
  renderer.registerRenderer(createTableRenderer(renderer.getClassPrefix(), {}))

  assert.throws(() => renderer.renderBlock({
    id: 'table-1',
    type: 'table',
    dataVersion: 2,
    data: { content: [['kept', 'lost'], ['ragged']] },
  }), { name: 'InvalidBlockDataError' })
  assert.deepEqual(issues.map(({blockId,type})=>({blockId,type})), [{ blockId: 'table-1', type: 'table' }])
  assert.equal(JSON.stringify(issues).includes('kept'), false)
})

test('custom renderer registration requires a canonical schema', async () => {
  const { EditorRenderer: BaseEditorRenderer } = await import('@shelamkoff/rector-renderer')
  const EditorRenderer=CurrentFixtureRenderer(BaseEditorRenderer)
  const renderer = new EditorRenderer({ })
  assert.throws(() => renderer.registerRenderer({
    type: 'missing-schema',
    render() { return document.createElement('article') },
  }), /must provide a block data schema/)
})

test('render observes the blocks collection once', async () => {
  const { EditorRenderer: BaseEditorRenderer } = await import('@shelamkoff/rector-renderer')
  const EditorRenderer=CurrentFixtureRenderer(BaseEditorRenderer)
  let reads = 0
  const renderer = new EditorRenderer({ })
  renderer.registerRenderer({
    schema: passthroughSchema,
    type: 'single-read',
    render(block) {
      const element = document.createElement('article')
      element.textContent = block.data.text
      return element
    },
  })
  const first = [{ id: 'a', type: 'single-read', data: { text: 'first' } }]
  const second = [{ id: 'b', type: 'single-read', data: { text: 'second' } }]
  const input = {
    get blocks() {
      reads++
      return reads === 1 ? first : second
    },
  }

  const wrapper = renderer.render(input)
  assert.equal(reads, 1)
  assert.equal(wrapper.children[0].dataset.blockId, 'a')
  assert.equal(wrapper.children[0].textContent, 'first')
  renderer.destroy(wrapper)
})

test('renderTo reuses, reorders, replaces and disposes keyed blocks', async () => {
  const { EditorRenderer: BaseEditorRenderer } = await import('@shelamkoff/rector-renderer')
  const EditorRenderer=CurrentFixtureRenderer(BaseEditorRenderer)
  let renderCalls = 0
  const destroyed = []

  const renderer = new EditorRenderer({ })
  renderer.registerRenderer({
    schema: passthroughSchema,
    type: 'test',
    render(block) {
      renderCalls++
      const element = document.createElement('article')
      element.textContent = block.data.text
      return element
    },
    destroy(element) {
      destroyed.push(element)
    },
  })

  const container = document.createElement('main')
  const initial = {
    blocks: [
      { id: 'a', type: 'test', data: { text: 'A' } },
      { id: 'b', type: 'test', data: { text: 'B' } },
    ],
  }

  renderer.renderTo(initial, container)
  const wrapper = container.children[0]
  const firstA = wrapper.children[0]
  const firstB = wrapper.children[1]

  renderer.renderTo(initial, container)
  assert.equal(renderCalls, 2)
  assert.equal(wrapper.children[0], firstA)
  assert.equal(wrapper.children[1], firstB)

  renderer.renderTo({
    blocks: [
      { id: 'a', type: 'test', data: { text: 'A' } },
      { id: 'b', type: 'test', data: { text: 'B2' } },
    ],
  }, container)
  const secondB = wrapper.children[1]
  assert.equal(renderCalls, 3)
  assert.equal(wrapper.children[0], firstA)
  assert.notEqual(secondB, firstB)
  assert.deepEqual(destroyed, [firstB])

  renderer.renderTo({
    blocks: [
      { id: 'b', type: 'test', data: { text: 'B2' } },
      { id: 'a', type: 'test', data: { text: 'A' } },
    ],
  }, container)
  assert.equal(renderCalls, 3)
  assert.equal(wrapper.children[0], secondB)
  assert.equal(wrapper.children[1], firstA)

  renderer.renderTo({
    blocks: [
      { id: 'b', type: 'test', data: { text: 'B2' } },
    ],
  }, container)
  assert.deepEqual(destroyed, [firstB, firstA])

  renderer.destroy(container)
  assert.deepEqual(destroyed, [firstB, firstA, secondB])
  assert.equal(container.children.length, 0)
})

test('repeated render and destroy cycles release every renderer-owned resource', async () => {
  const { EditorRenderer: BaseEditorRenderer } = await import('@shelamkoff/rector-renderer')
  const EditorRenderer=CurrentFixtureRenderer(BaseEditorRenderer)
  const live = new Set()
  let created = 0
  let destroyed = 0
  const renderer = new EditorRenderer({ })
  renderer.registerRenderer({
    schema: passthroughSchema,
    type: 'leak-contract',
    render(block) {
      const element = document.createElement('article')
      element.textContent = block.data.text
      live.add(element)
      created++
      return element
    },
    destroy(element) {
      assert.ok(live.delete(element), 'destroy must receive a currently live element')
      destroyed++
    },
  })

  const container = document.createElement('main')
  for (let cycle = 0; cycle < 100; cycle++) {
    renderer.renderTo({
      blocks: Array.from({ length: 5 }, (_, index) => ({
        id: `block-${index}`,
        type: 'leak-contract',
        data: { text: `${cycle}:${index}` },
      })),
    }, container)
    assert.equal(live.size, 5)
    renderer.destroy(container)
    assert.equal(live.size, 0)
    assert.equal(container.children.length, 0)
  }

  assert.equal(created, 500)
  assert.equal(destroyed, created)
})

test('render and renderBlock results retain explicit resource ownership', async () => {
  const { EditorRenderer: BaseEditorRenderer } = await import('@shelamkoff/rector-renderer')
  const EditorRenderer=CurrentFixtureRenderer(BaseEditorRenderer)
  const destroyed = []
  const renderer = new EditorRenderer({ })
  renderer.registerRenderer({
    schema: passthroughSchema,
    type: 'owned',
    render(block) {
      const element = document.createElement('article')
      element.textContent = block.data.text
      return element
    },
    destroy(element) { destroyed.push(element) },
  })

  const single = renderer.renderBlock({ id: 'single', type: 'owned', data: { text: 'single' } })
  const documentWrapper = renderer.render({
    blocks: [
      { id: 'a', type: 'owned', data: { text: 'A' } },
      { id: 'b', type: 'owned', data: { text: 'B' } },
    ],
  })
  const documentElements = [...documentWrapper.children]

  renderer.destroy(single)
  assert.deepEqual(destroyed, [single])
  assert.equal(single.children.length, 0)

  renderer.destroy(documentWrapper)
  assert.deepEqual(destroyed, [single, ...documentElements])
  assert.equal(documentWrapper.children.length, 0)
})

test('failed detached document rendering disposes blocks created before the failure', async () => {
  const { EditorRenderer: BaseEditorRenderer } = await import('@shelamkoff/rector-renderer')
  const EditorRenderer=CurrentFixtureRenderer(BaseEditorRenderer)
  const destroyed = []
  const renderer = new EditorRenderer({ })
  renderer.registerRenderer({
    schema: passthroughSchema,
    type: 'transactional',
    render(block) {
      if (block.data.fail) throw new Error('intentional render failure')
      return document.createElement('article')
    },
    destroy(element) { destroyed.push(element) },
  })

  assert.throws(() => renderer.render({
    blocks: [
      { id: 'valid', type: 'transactional', data: {} },
      { id: 'broken', type: 'transactional', data: { fail: true } },
    ],
  }), /intentional render failure/)
  assert.equal(destroyed.length, 1)
})

test('renderer replacement and unregister invalidate mounted blocks and keep the owning disposer', async () => {
  const { EditorRenderer: BaseEditorRenderer } = await import('@shelamkoff/rector-renderer')
  const EditorRenderer=CurrentFixtureRenderer(BaseEditorRenderer)
  const disposedByOld = []
  const disposedByNew = []
  const renderer = new EditorRenderer({ throwOnUnknown: false })

  renderer.registerRenderer({
    schema: passthroughSchema,
    type: 'dynamic',
    render() {
      const element = document.createElement('article')
      element.textContent = 'old'
      return element
    },
    destroy(element) { disposedByOld.push(element) },
  })

  const container = document.createElement('main')
  const data = { blocks: [{ id: 'stable', type: 'dynamic', data: { value: 1 } }] }
  renderer.renderTo(data, container)
  const oldElement = container.children[0].children[0]

  renderer.registerRenderer({
    schema: passthroughSchema,
    type: 'dynamic',
    render() {
      const element = document.createElement('section')
      element.textContent = 'new'
      return element
    },
    destroy(element) { disposedByNew.push(element) },
  })
  renderer.renderTo(data, container)
  const newElement = container.children[0].children[0]
  assert.notEqual(newElement, oldElement)
  assert.deepEqual(disposedByOld, [oldElement])
  assert.deepEqual(disposedByNew, [])

  renderer.unregisterRenderer('dynamic')
  renderer.renderTo(data, container)
  assert.equal(container.children[0].children[0].className, 'editor-unknown')
  assert.deepEqual(disposedByNew, [newElement])

  renderer.destroy(container)
  assert.deepEqual(disposedByOld, [oldElement])
  assert.deepEqual(disposedByNew, [newElement])
})

test('unrevisioned renderTo preserves DOM identity when only JSON object keys reorder', async () => {
  const { EditorRenderer } = await import('@shelamkoff/rector-renderer')
  let renders = 0
  const disposed = []
  const renderer = new EditorRenderer({ injectStyles: false })
  renderer.registerRenderer({
    type: 'semantic-json',
    schema: passthroughSchema,
    render(block) {
      renders++
      const element = document.createElement('article')
      element.textContent = block.data.nested.left
      return element
    },
    destroy(element) { disposed.push(element) },
  })
  const container = document.createElement('main')
  const makeBlock = (data, tunes, inline) => ({
    id: 'a', type: 'semantic-json', dataVersion: 1, data, tunes, inline,
  })
  const initial = makeBlock({
    nested: { left: 'L', right: 'R' },
    slides: [{ id: 'one', label: 'A' }, { id: 'two', label: 'B' }],
  }, { align: 'center', padding: 2 }, {
    one: { type: 'future-inline', dataVersion: 1, data: { name: 'Ada', id: 1 } },
  })
  const reordered = makeBlock({
    slides: [{ label: 'A', id: 'one' }, { label: 'B', id: 'two' }],
    nested: { right: 'R', left: 'L' },
  }, { padding: 2, align: 'center' }, {
    one: { data: { id: 1, name: 'Ada' }, dataVersion: 1, type: 'future-inline' },
  })

  try {
    renderer.renderTo({ version: '2.0.0', blocks: [initial] }, container)
    const firstElement = container.children[0].children[0]
    renderer.renderTo({ version: '2.0.0', blocks: [reordered] }, container)

    assert.equal(renders, 1, 'equivalent object key order repainted an unchanged block')
    assert.equal(container.children[0].children[0], firstElement,
      'unrevisioned renderer needlessly replaced live DOM and lost its state')
    assert.deepEqual(disposed, [])

    const changed = makeBlock({
      ...reordered.data,
      slides: [...reordered.data.slides].reverse(),
    }, reordered.tunes, reordered.inline)
    renderer.renderTo({ version: '2.0.0', blocks: [changed] }, container)
    assert.equal(renders, 2, 'actual array reordering should invalidate DOM reuse')
    assert.notEqual(container.children[0].children[0], firstElement)
    assert.deepEqual(disposed, [firstElement])
  } finally {
    renderer.destroy(container)
  }
})

test('producer revisions skip deep signatures while JSON input keeps compatibility fallback', async () => {
  const { EditorRenderer: BaseEditorRenderer } = await import('@shelamkoff/rector-renderer')
  const EditorRenderer=CurrentFixtureRenderer(BaseEditorRenderer)
  let renderCalls = 0
  const renderer = new EditorRenderer({ })
  renderer.registerRenderer({
    schema: passthroughSchema,
    type: 'revisioned',
    render(block) {
      renderCalls++
      const element = document.createElement('article')
      element.textContent = block.data.text
      return element
    },
  })

  const container = document.createElement('main')
  renderer.renderTo({
    blocks: [{ id: 'stable', type: 'revisioned', revision: 'hash-1', data: { text: 'first' } }],
  }, container)
  const first = container.children[0].children[0]

  const opaqueData = new Proxy({}, {
    ownKeys() { throw new Error('deep signature was evaluated') },
    getOwnPropertyDescriptor() { throw new Error('deep signature was evaluated') },
  })
  renderer.renderTo({
    blocks: [{ id: 'stable', type: 'revisioned', revision: 'hash-1', data: opaqueData }],
  }, container)
  assert.equal(renderCalls, 1)
  assert.equal(container.children[0].children[0], first)

  renderer.renderTo({
    blocks: [{ id: 'stable', type: 'revisioned', revision: 'hash-2', data: { text: 'second' } }],
  }, container)
  assert.equal(renderCalls, 2)
  assert.notEqual(container.children[0].children[0], first)
})

test('deep-signature renderTo observes caller accessors exactly once', async () => {
  const { EditorRenderer: BaseEditorRenderer } = await import('@shelamkoff/rector-renderer')
  const EditorRenderer=CurrentFixtureRenderer(BaseEditorRenderer)
  let reads = 0
  const block = {
    id: 'accessor',
    type: 'accessor',
    get data() {
      reads++
      return { text: reads === 1 ? 'first' : 'second' }
    },
  }
  const renderer = new EditorRenderer({ })
  renderer.registerRenderer({
    schema: passthroughSchema,
    type: 'accessor',
    render(input) {
      const element = document.createElement('article')
      element.textContent = input.data.text
      return element
    },
  })

  const container = document.createElement('main')
  renderer.renderTo({ blocks: [block] }, container)

  assert.equal(reads, 1)
  assert.equal(container.children[0].children[0].textContent, 'first')
  renderer.destroy(container)
})

test('block tunes participate in incremental rendering and apply safe text alignment', async () => {
  const { EditorRenderer: BaseEditorRenderer } = await import('@shelamkoff/rector-renderer')
  const EditorRenderer=CurrentFixtureRenderer(BaseEditorRenderer)
  let renderCalls = 0
  const renderer = new EditorRenderer({ })
  renderer.registerRenderer({
    schema: passthroughSchema,
    type: 'tuned',
    render() {
      renderCalls++
      return document.createElement('article')
    },
  })

  const container = document.createElement('main')
  renderer.renderTo({
    blocks: [{ id: 'stable', type: 'tuned', data: {}, tunes: { textAlign: 'center' } }],
  }, container)
  const centered = container.children[0].children[0]
  assert.equal(centered.style.textAlign, 'center')

  renderer.renderTo({
    blocks: [{ id: 'stable', type: 'tuned', data: {}, tunes: { textAlign: 'right' } }],
  }, container)
  const right = container.children[0].children[0]
  assert.equal(renderCalls, 2)
  assert.notEqual(right, centered)
  assert.equal(right.style.textAlign, 'right')

  const unsafe = renderer.renderBlock({
    id: 'unsafe',
    type: 'tuned',
    data: {},
    tunes: { textAlign: 'expression(alert(1))' },
  })
  assert.equal(unsafe.style.textAlign, undefined)
})

test('custom classPrefix keeps consumer classes while retaining bundled style aliases', async () => {
  const { EditorRenderer: BaseEditorRenderer } = await import('@shelamkoff/rector-renderer')
  const EditorRenderer=CurrentFixtureRenderer(BaseEditorRenderer)
  const renderer = new EditorRenderer({ classPrefix: 'article', injectStyles: false })
  renderer.registerRenderer(createDelimiterRenderer('article', {}))
  const wrapper = renderer.render({
    blocks: [{ id: 'd', type: 'delimiter', data: {} }],
  })

  assert.equal(wrapper.className, 'article-content editor-content')
  assert.equal(wrapper.children[0].className, 'article-delimiter editor-delimiter')

  const custom = new EditorRenderer({ classPrefix: 'article', injectStyles: false })
  custom.registerRenderer({
    schema: passthroughSchema,
    type: 'custom',
    render() {
      const element = document.createElement('article')
      element.className = 'article-warning'
      return element
    },
  })
  assert.equal(custom.renderBlock({ type: 'custom', data: {} }).className, 'article-warning')
})

test('renderer contains rejected validation observer promises', async () => {
  const { EditorRenderer: BaseEditorRenderer } = await import('@shelamkoff/rector-renderer')
  const EditorRenderer=CurrentFixtureRenderer(BaseEditorRenderer)
  let calls = 0
  const renderer = new EditorRenderer({
    async onValidationError() {
      calls++
      throw new Error('async renderer validation failure')
    },
  })
  renderer.registerRenderer(createTableRenderer(renderer.getClassPrefix(), {}))

  assert.throws(() => renderer.renderBlock({
    id: 'table-async',
    type: 'table',
    dataVersion: 2,
    data: { content: 'invalid-table-content' },
  }), /current schema/)
  await Promise.resolve()
  await Promise.resolve()
  assert.equal(calls, 1)
})

test('renderer validation observer cannot synchronously recurse on the same invalid block', async () => {
  const { EditorRenderer: BaseEditorRenderer } = await import('@shelamkoff/rector-renderer')
  const EditorRenderer=CurrentFixtureRenderer(BaseEditorRenderer)
  let calls = 0
  let renderer, nestedFailure
  const block = {
    id: 'table-reentrant',
    type: 'table',
    dataVersion: 2,
    data: { content: 'invalid-table-content' },
  }
  renderer = new EditorRenderer({
    onValidationError() {
      calls++
      try { renderer.renderBlock(block) }
      catch (error) { nestedFailure = error }
    },
  })
  renderer.registerRenderer(createTableRenderer(renderer.getClassPrefix(), {}))

  assert.throws(() => renderer.renderBlock(block), /current schema/)
  assert.equal(calls, 1)
  // The renderer deliberately contains exceptions from observers. Assert the
  // nested operation's real result outside that isolation boundary.
  assert.equal(nestedFailure?.name, 'InvalidBlockDataError')
  assert.match(nestedFailure.message, /current schema/)
  renderer.destroy()
})

test('renderer validation guard survives an async observer until settlement', async () => {
  const { EditorRenderer: BaseEditorRenderer } = await import('@shelamkoff/rector-renderer')
  const EditorRenderer=CurrentFixtureRenderer(BaseEditorRenderer)
  let calls = 0
  let renderer, nestedFailure, observed
  const block = {
    id: 'table-async-reentrant',
    type: 'table',
    dataVersion: 2,
    data: { content: 'invalid-table-content' },
  }
  renderer = new EditorRenderer({
    onValidationError() {
      calls++
      observed = (async () => {
        await Promise.resolve()
        try { renderer.renderBlock(block) }
        catch (error) { nestedFailure = error }
      })()
      return observed
    },
  })
  renderer.registerRenderer(createTableRenderer(renderer.getClassPrefix(), {}))

  assert.throws(() => renderer.renderBlock(block), /current schema/)
  assert.equal(calls, 1)
  assert.ok(observed, 'validation observer did not start')
  await observed
  assert.equal(calls, 1)
  assert.equal(nestedFailure?.name, 'InvalidBlockDataError')
  assert.match(nestedFailure.message, /current schema/)
  renderer.destroy()
})

test('renderer validation contains hostile thenable accessors and releases its guard', async () => {
  const { EditorRenderer: BaseEditorRenderer } = await import('@shelamkoff/rector-renderer')
  const EditorRenderer=CurrentFixtureRenderer(BaseEditorRenderer)
  let calls = 0
  const block = {
    id: 'table-hostile-thenable',
    type: 'table',
    dataVersion: 2,
    data: { content: 'invalid-table-content' },
  }
  const renderer = new EditorRenderer({
    onValidationError() {
      calls++
      return Object.defineProperty({}, 'then', {
        get() { throw new Error('hostile then getter') },
      })
    },
  })
  renderer.registerRenderer(createTableRenderer(renderer.getClassPrefix(), {}))

  assert.throws(() => renderer.renderBlock(block), /current schema/)
  assert.throws(() => renderer.renderBlock(block), /current schema/)
  await Promise.resolve()
  await Promise.resolve()
  assert.equal(calls, 2)
  renderer.destroy()
})

test('async validation guard does not suppress independent invalid blocks', async () => {
  const { EditorRenderer: BaseEditorRenderer } = await import('@shelamkoff/rector-renderer')
  const EditorRenderer=CurrentFixtureRenderer(BaseEditorRenderer)
  const seen = []
  let releaseFirst
  const firstPending = new Promise(resolve => { releaseFirst = resolve })
  const renderer = new EditorRenderer({
    async onValidationError(issue) {
      seen.push(issue.blockId)
      if (issue.blockId === 'table-a') await firstPending
    },
  })
  renderer.registerRenderer(createTableRenderer(renderer.getClassPrefix(), {}))

  assert.throws(() => renderer.renderBlock({
    id: 'table-a',
    type: 'table',
    dataVersion: 2,
    data: { content: 'invalid-a' },
  }), /current schema/)
  assert.throws(() => renderer.renderBlock({
    id: 'table-b',
    type: 'table',
    dataVersion: 2,
    data: { content: 'invalid-b' },
  }), /current schema/)

  assert.deepEqual(seen, ['table-a', 'table-b'])
  releaseFirst()
  for (let index = 0; index < 4; index++) await Promise.resolve()
  renderer.destroy()
})

test('renderer rejects non-finite numeric block revisions', async () => {
  const { EditorRenderer: BaseEditorRenderer } = await import('@shelamkoff/rector-renderer')
  const EditorRenderer=CurrentFixtureRenderer(BaseEditorRenderer)
  const renderer = new EditorRenderer({ })
  renderer.registerRenderer({
    schema: passthroughSchema,
    type: 'revision-check',
    render() { return document.createElement('article') },
  })

  for (const revision of [Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY]) {
    assert.throws(
      () => renderer.renderBlock({ type: 'revision-check', revision, data: {} }),
      TypeError,
    )
  }
})

test('renderTo rejects reentry for the same container before ownership can be overwritten', async () => {
  const { EditorRenderer: BaseEditorRenderer } = await import('@shelamkoff/rector-renderer')
  const EditorRenderer=CurrentFixtureRenderer(BaseEditorRenderer)
  const renderer = new EditorRenderer({ })
  const container = document.createElement('main')
  let nestedAttempts = 0

  renderer.registerRenderer({
    schema: passthroughSchema,
    type: 'reentrant-container',
    render(block) {
      nestedAttempts++
      renderer.renderTo({
        blocks: [{ id: 'nested', type: 'reentrant-container-leaf', data: {} }],
      }, container)
      return document.createElement('article')
    },
  })
  renderer.registerRenderer({
    schema: passthroughSchema,
    type: 'reentrant-container-leaf',
    render() { return document.createElement('span') },
  })

  assert.throws(
    () => renderer.renderTo({
      blocks: [{ id: 'outer', type: 'reentrant-container', data: {} }],
    }, container),
    /Cannot reenter renderTo\(\) for the same container/,
  )
  assert.equal(nestedAttempts, 1)
  assert.equal(container.children.length, 0, 'failed outer render must not leave staged nested output mounted')
})

test('renderTo prevents destroy from double-disposing the previous mounted owner', async () => {
  const { EditorRenderer: BaseEditorRenderer } = await import('@shelamkoff/rector-renderer')
  const EditorRenderer=CurrentFixtureRenderer(BaseEditorRenderer)
  const renderer = new EditorRenderer({ })
  const container = document.createElement('main')
  let oldDestroyCalls = 0

  renderer.registerRenderer({
    schema: passthroughSchema,
    type: 'owned-before-reentry',
    render() { return document.createElement('article') },
    destroy() { oldDestroyCalls++ },
  })
  renderer.renderTo({
    blocks: [{ id: 'stable', type: 'owned-before-reentry', data: {} }],
  }, container)

  renderer.registerRenderer({
    schema: passthroughSchema,
    type: 'destroy-during-render',
    render() {
      renderer.destroy(container)
      return document.createElement('section')
    },
  })

  assert.throws(
    () => renderer.renderTo({
      blocks: [{ id: 'next', type: 'destroy-during-render', data: {} }],
    }, container),
    /Cannot destroy renderer output during an active renderTo()/,
  )
  assert.equal(oldDestroyCalls, 0, 'previous mounted owner must remain live after rejected reentrant destroy')

  renderer.destroy(container)
  assert.equal(oldDestroyCalls, 1, 'previous mounted owner must be disposed exactly once')
})

for (const operation of ['renderBlock', 'render', 'renderTo']) {
  for (const revisioned of [false, true]) {
    test(`${operation} accepts a foreign-realm JSON envelope (${revisioned ? 'revision' : 'deep signature'})`, async () => {
      const { EditorRenderer: BaseEditorRenderer } = await import('@shelamkoff/rector-renderer')
  const EditorRenderer=CurrentFixtureRenderer(BaseEditorRenderer)
      const source = runInNewContext('JSON.parse(input)', { input: JSON.stringify({
        version: '2.0.0',
        blocks: [{ id: 'foreign', type: 'realm-probe', dataVersion: 1, data: { text: 'foreign', nested: { value: 1 } },
          ...(revisioned ? { revision: 'r1' } : {}) }],
      }) })
      assert.notStrictEqual(Object.getPrototypeOf(source.blocks[0]), Object.prototype)
      const renderer = new EditorRenderer({ injectStyles: false })
      const container = document.createElement('main')
      let calls = 0
      renderer.registerRenderer({
        schema: passthroughSchema,
        type: 'realm-probe',
        render(block) {
          calls++
          assert.strictEqual(Object.getPrototypeOf(block), Object.prototype)
          assert.strictEqual(Object.getPrototypeOf(block.data), Object.prototype)
          block.data.nested.value = 2
          const element = document.createElement('article')
          element.textContent = block.data.text
          return element
        },
      })
      try {
        let element
        if (operation === 'renderBlock') element = renderer.renderBlock(source.blocks[0])
        else if (operation === 'render') element = renderer.render(source).children[0]
        else {
          renderer.renderTo(source, container)
          element = container.children[0].children[0]
          if (revisioned) {
            Object.defineProperty(source.blocks[0].data, 'text', {
              enumerable: true,
              get() { throw new Error('unchanged foreign revision must not traverse payload') },
            })
          }
          renderer.renderTo(source, container)
          assert.strictEqual(container.children[0].children[0], element)
        }
        assert.equal(element.textContent, 'foreign')
        assert.equal(calls, 1)
        assert.equal(source.blocks[0].data.nested.value, 1, 'renderer cannot mutate caller-owned foreign JSON')
      } finally {
        renderer.destroy()
      }
    })
  }
}

for (const operation of ['renderBlock', 'render', 'renderTo']) {
  test(`${operation} still rejects foreign class envelopes before invoking own accessors`, async () => {
    const { EditorRenderer: BaseEditorRenderer } = await import('@shelamkoff/rector-renderer')
  const EditorRenderer=CurrentFixtureRenderer(BaseEditorRenderer)
    const foreign = runInNewContext(`(() => {
      let reads = 0
      const block = new (class Envelope {})()
      Object.defineProperty(block, 'type', { enumerable: true, get() { reads++; return 'paragraph' } })
      block.data = { text: 'not plain JSON' }
      return { block, reads: () => reads }
    })()`)
    const renderer = new EditorRenderer({ injectStyles: false })
    const container = document.createElement('main')
    try {
      assert.throws(() => {
        if (operation === 'renderBlock') renderer.renderBlock(foreign.block)
        else if (operation === 'render') renderer.render({ version: '2.0.0', blocks: [foreign.block] })
        else renderer.renderTo({ version: '2.0.0', blocks: [foreign.block] }, container)
      }, /block must be a JSON object/)
      assert.equal(foreign.reads(), 0)
    } finally {
      renderer.destroy()
    }
  })
}

test('renderer rejects a non-current dataVersion even when producer revision is unchanged', async () => {
  const { EditorRenderer: BaseEditorRenderer } = await import('@shelamkoff/rector-renderer')
  const EditorRenderer=CurrentFixtureRenderer(BaseEditorRenderer)
  let renderCalls = 0
  const renderer = new EditorRenderer({ })
  renderer.registerRenderer({
    schema: passthroughSchema,
    type: 'versioned',
    render(block) {
      renderCalls++
      const element = document.createElement('article')
      element.textContent = String(block.dataVersion)
      return element
    },
  })

  const container = document.createElement('main')
  renderer.renderTo({
    blocks: [{
      id: 'stable',
      type: 'versioned',
      dataVersion: 1,
      revision: 'same-revision',
      data: { text: 'same-data' },
    }],
  }, container)
  const first = container.children[0].children[0]

  assert.throws(() => renderer.renderTo({
    blocks: [{
      id: 'stable',
      type: 'versioned',
      dataVersion: 2,
      revision: 'same-revision',
      data: { text: 'same-data' },
    }],
  }, container), /current schema/)

  assert.equal(renderCalls, 1)
  assert.equal(container.children[0].children[0], first)
  renderer.destroy(container)
})

test('renderer rejects legacy Paragraph dataVersion through the shared schema', async () => {
  const { EditorRenderer: BaseEditorRenderer } = await import('@shelamkoff/rector-renderer')
  const EditorRenderer=CurrentFixtureRenderer(BaseEditorRenderer)
  const renderer = new EditorRenderer({
    injectStyles: false,
  })

  assert.throws(() => renderer.renderBlock({
    id: 'legacy-paragraph',
    type: 'paragraph',
    dataVersion: 1,
    data: { text: '', align: 'center' },
  }), /current schema/)
  renderer.destroy()
})
test('renderer validation error remains canonical when the warning sink itself fails', async () => {
  const { EditorRenderer } = await import('@shelamkoff/rector-renderer')
  const renderer = new EditorRenderer({
    injectStyles: false,
    onValidationError() { throw new Error('application validation callback failed') },
  })
  renderer.registerRenderer({
    type: 'validation-observer-failure',
    schema: passthroughSchema,
    render() { return document.createElement('article') },
  })
  const previousWarn = console.warn
  try {
    console.warn = () => { throw new Error('logging infrastructure failed') }
    assert.throws(
      () => renderer.renderBlock({
        id: 'current-a',
        type: 'validation-observer-failure',
        dataVersion: 2,
        data: {},
      }),
      error => error?.name === 'InvalidBlockDataError'
        && error.cause?.name === 'RangeError',
      'application diagnostics replaced the primary rejected-format error',
    )
  } finally {
    console.warn = previousWarn
    renderer.destroy()
  }
})
