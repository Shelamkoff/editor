import test from 'node:test'
import assert from 'node:assert/strict'
import { createCarouselPlugin } from '@shelamkoff/rector-plugin-carousel'
import { createAttachesPlugin } from '@shelamkoff/rector-plugin-attaches'
import { InstanceScope } from '../../../core/InstanceScope.js'

// Exercise actual BlockInstance root drop handlers. No browser, network,
// image decoder or object-URL implementation is needed to test URL ownership.
class Element {
  constructor(tag, ownerDocument) {
    this.tagName = tag.toUpperCase()
    this.ownerDocument = ownerDocument
    this.parentNode = null
    this.children = []
    this.className = ''
    this.style = {}
    this.dataset = {}
    this.attributes = {}
    this.listeners = new Map()
    this.classList = {
      add() {}, remove() {}, toggle() { return false }, contains() { return false },
    }
  }
  append(...children) {
    for (let child of children) {
      if (typeof child === 'string') child = this.ownerDocument.createTextNode(child)
      child.remove()
      child.parentNode = this
      this.children.push(child)
    }
  }
  appendChild(child) { this.append(child); return child }
  insertBefore(child, reference) {
    if (reference == null) return this.appendChild(child)
    assert.equal(reference.parentNode, this, 'The reference must belong to the receiving element')
    if (child === reference) return child
    child.remove()
    this.children.splice(this.children.indexOf(reference), 0, child)
    child.parentNode = this
    return child
  }
  insertAdjacentHTML(position, fragment) {
    assert.ok(position === 'afterbegin' || position === 'beforeend')
    const markup = this.ownerDocument.createTextNode(fragment)
    const reference = position === 'afterbegin' ? this.children[0] : null
    this.insertBefore(markup, reference)
  }
  replaceChildren(...children) {
    for (const child of this.children) child.parentNode = null
    this.children = []
    this.append(...children)
  }
  remove() {
    if (!this.parentNode) return
    const items = this.parentNode.children
    const index = items.indexOf(this)
    if (index >= 0) items.splice(index, 1)
    this.parentNode = null
  }
  addEventListener(type, callback, options = {}) {
    if (options.signal?.aborted) return
    const handlers = this.listeners.get(type) ?? []
    handlers.push(callback)
    this.listeners.set(type, handlers)
    options.signal?.addEventListener('abort', () => {
      const current = this.listeners.get(type) ?? []
      const index = current.indexOf(callback)
      if (index >= 0) current.splice(index, 1)
    }, { once: true })
  }
  dispatch(type, extra = {}) {
    const event = {
      type, target: this, defaultPrevented: false,
      preventDefault() { this.defaultPrevented = true },
      stopPropagation() {},
      ...extra,
    }
    for (const callback of [...(this.listeners.get(type) ?? [])]) callback(event)
    return event
  }
  setAttribute(key, value) { this.attributes[key] = String(value) }
  getAttribute(key) { return this.attributes[key] ?? null }
  querySelectorAll(selector) {
    const selectors = selector.split(',').map(value => value.trim())
    const result = []
    const visit = root => {
      for (const child of root.children) {
        if (selectors.some(name =>
          name[0] === '.' ? child.className.split(' ').includes(name.slice(1))
            : child.tagName === name.toUpperCase())) result.push(child)
        visit(child)
      }
    }
    visit(this)
    return result
  }
  querySelector(selector) { return this.querySelectorAll(selector)[0] ?? null }
}

function fixture(factory, file, { onCreate, onRevoke, commitSuccess = false, adoptObjectURL } = {}) {
  const created = []
  const revoked = []
  const failures = []
  const URLCtor = {
    createObjectURL() {
      const url = 'blob:local-' + (created.length + 1)
      created.push(url)
      onCreate?.(url)
      return url
    },
    revokeObjectURL(url) { revoked.push(url); onRevoke?.(url) },
  }
  const doc = {
    defaultView: Object.assign(new EventTarget(), { URL: URLCtor, AbortController }),
    createElement(tag) { return new Element(tag, doc) },
    createTextNode(value) {
      const node = new Element('#text', doc)
      node.textContent = String(value)
      return node
    },
    addEventListener() {},
  }
  const owner = new AbortController()
  let started = 0
  let cancelled = 0
  const failure = new Error('Simulated canonical transaction failure')
  const definition = factory({ injectStyles: false })
  const defaults = definition.schema.createDefault()
  const runtime = definition.setup({ t: (_key, fallback) => fallback, adoptObjectURL })
  const instance = runtime.create(defaults, {
    ownerDocument: doc,
    signal: owner.signal,
    isReadOnly: () => false,
    getData: () => defaults,
    createId: kind => kind + '-1',
    updateData() { throw failure },
    beginTask() {
      started++
      const controller = new AbortController()
      return {
        signal: controller.signal,
        cancel() { cancelled++; controller.abort() },
        commit() { failures.push('commit'); if (commitSuccess) return true; throw failure },
      }
    },
  })
  return {
    instance, runtime, owner, created, revoked, failures, failure, file,
    get started() { return started },
    get cancelled() { return cancelled },
    dispose() { instance.destroy(); owner.abort(); runtime.destroy() },
  }
}

test('Carousel does not read a late remote drop after the block is destroyed', async () => {
  const file = new File(['video'], 'clip.mp4', { type: 'video/mp4' })
  const reads = []
  let request
  const h = fixture(options => createCarouselPlugin({
    ...options,
    async uploadFile(_file, { signal }) {
      request = signal
      return {
        get url() { reads.push('url'); return '/clip.mp4' },
        get poster() { reads.push('poster'); return '/cover.png' },
      }
    },
  }), file)
  h.instance.element.dispatch('drop', { dataTransfer: { types: ['Files'], files: [file] } })
  h.dispose()
  assert.equal(request.aborted, true)
  await Promise.resolve()
  assert.deepEqual(reads, [])
  assert.deepEqual(h.failures, [])
})

test('Carousel blocks browser navigation on a non-media file drop without uploading it', () => {
  const file = { name: 'notes.txt', type: 'text/plain', size: 12 }
  const h = fixture(createCarouselPlugin, file)
  try {
    const event = h.instance.element.dispatch('drop', { dataTransfer: { types: ['Files'], files: [file] } })
    assert.equal(event.defaultPrevented, true)
    assert.equal(h.started, 0)
    assert.deepEqual(h.instance.read().slides, [])
  } finally { h.dispose() }
})

for (const [name, factory, file] of [
  ['Carousel', createCarouselPlugin, { name: 'movie.mp4', type: 'video/mp4', size: 10 }],
  ['Attaches', createAttachesPlugin, { name: 'document.pdf', type: 'application/pdf', size: 10 }],
]) {
  test(`${name}: allows a native file drop while dragover still hides the files`, () => {
    const h = fixture(factory, file)
    try {
      const over = types => h.instance.element.dispatch('dragover', { dataTransfer: { types, files: [], dropEffect: 'none' } })
      const event = over(['Files'])
      assert.equal(event.defaultPrevented, true, 'the browser requires an accepted dragover before delivering drop')
      assert.equal(event.dataTransfer.dropEffect, 'copy')
      assert.equal(over(['text/plain']).defaultPrevented, false)
      assert.equal(h.started, 0)
      h.instance.setReadOnly(true)
      assert.equal(over(['Files']).defaultPrevented, false)
    } finally { h.dispose() }
  })

  test(`${name}: releases an entire failed multi-file batch, including the final object URL`, async () => {
    const h = fixture(factory, file)
    try {
      const files = Array.from({ length: 8 }, (_, index) => ({
        ...file, name: 'item-' + index + (name === 'Carousel' ? '.mp4' : '.pdf'),
      }))
      h.instance.element.dispatch('drop', { dataTransfer: { types: ['Files'], files } })
      await Promise.resolve()
      const expected = files.map((_, index) => 'blob:local-' + (index + 1))
      assert.deepEqual(h.created, expected, 'batch did not allocate its expected URL ownership')
      assert.deepEqual(h.revoked, expected, 'failed batch left one or more video/file URLs retained')
      assert.equal(h.started, 1)
      assert.equal(h.cancelled, 1)
    } finally { h.dispose() }
  })

  test(`${name}: failing URL revocation cannot strand a failed upload batch or its task`, async () => {
    const h = fixture(factory, file, { onRevoke: url => {
      if (url === 'blob:local-1') throw new Error('host revoke failed')
    } })
    try {
      h.instance.element.dispatch('drop', { dataTransfer: { types: ['Files'], files: [file, file, file] } })
      await Promise.resolve()
      assert.deepEqual(h.revoked, h.created)
      assert.equal(h.created.length, 3)
      assert.equal(h.cancelled, 1)
    } finally { h.dispose() }
    assert.equal(h.revoked.length, 3)
  })

  test(`${name}: committed URLs release exactly once despite a failing reentrant runtime teardown`, async () => {
    let h
    h = fixture(factory, file, { commitSuccess: true, onRevoke: url => {
      if (url === 'blob:local-1') {
        h.runtime.destroy()
        throw new Error('host revoke failed')
      }
    } })
    try {
      h.instance.element.dispatch('drop', { dataTransfer: { types: ['Files'], files: [file, file, file] } })
      await Promise.resolve()
      assert.equal(h.created.length, 3)
      assert.deepEqual(h.revoked, [], 'committed URLs must survive for Undo/Redo')
      h.runtime.destroy()
      assert.deepEqual(h.revoked, h.created)
    } finally { h.dispose() }
    assert.equal(h.revoked.length, 3)
  })

  test(`${name}: object URL returned after runtime retirement is not committed or retained`, async () => {
    let h
    h = fixture(factory, file, { onCreate: () => h.runtime.destroy() })
    try {
      h.instance.element.dispatch('drop', { dataTransfer: { types: ['Files'], files: [file, file] } })
      await Promise.resolve()
      assert.deepEqual(h.created, ['blob:local-1'])
      assert.deepEqual(h.revoked, h.created)
      assert.deepEqual(h.failures, [])
      assert.equal(h.cancelled, 1)
    } finally { h.dispose() }
    assert.equal(h.revoked.length, 1)
  })

  test(`${name}: accepted local media hands ownership to the editor, not the block runtime`, async () => {
    const adopted = new Map()
    const h = fixture(factory, file, { commitSuccess: true, adoptObjectURL: (url, owner) => adopted.set(url, owner) })
    try {
      h.instance.element.dispatch('drop', { dataTransfer: { types: ['Files'], files: [file, file] } })
      await Promise.resolve()
      assert.deepEqual([...adopted.keys()], h.created)
      assert.equal(adopted.size, 2)
      h.runtime.destroy()
      assert.deepEqual(h.revoked, [], 'block runtime no longer owns accepted resources')
      for (const [url, owner] of adopted) owner.revokeObjectURL(url)
      assert.deepEqual(h.revoked, h.created)
    } finally { h.dispose() }
    assert.equal(h.revoked.length, 2)
  })

  test(`${name}: failed canonical batch commit releases all created blob URLs`, async () => {
    const h = fixture(factory, file)
    try {
      const event = h.instance.element.dispatch('drop', {
        dataTransfer: { types: ['Files'], files: [file] },
      })
      assert.equal(event.defaultPrevented, true, 'file drop was not owned by its plugin')
      await Promise.resolve()
      assert.equal(h.started, 1)
      assert.deepEqual(h.failures, ['commit'])
      assert.deepEqual(h.created, ['blob:local-1'])
      assert.deepEqual(h.revoked, ['blob:local-1'],
        'a failed canonical commit leaked the unowned blob resource')
      assert.equal(h.cancelled, 1, 'failed task was not settled exactly once')
    } finally { h.dispose() }
  })
}

function remoteAttachesFixture(t, uploadFile, actions = []) {
  const document = {
    defaultView: Object.assign(new EventTarget(), { AbortController }),
    createElement(tag) {
      const element = new Element(tag, document)
      element.contains = function (node) {
        return node === this || this.children.some(child => child.contains(node))
      }
      return element
    },
    createTextNode(value) {
      const node = document.createElement('#text')
      node.textContent = String(value)
      return node
    },
    addEventListener() {},
  }
  const owner = new AbortController()
  const scope = new InstanceScope({ generation: 1 })
  scope.configure({ signal: owner.signal })
  const definition = createAttachesPlugin({ injectStyles: false, uploadFile, actions })
  let model = definition.schema.createDefault()
  const updates = [], ids = [], requests = []
  let instance
  const authority = scope.createAuthority({
    prepareValue: operation => operation(),
    readData: () => model,
    updateData(producer, _options, assertCurrent) {
      const previous = model
      const next = definition.schema.encode(producer(model)).data
      assertCurrent?.()
      model = next
      updates.push(next)
      instance.update(next, previous)
    },
    createId(prefix) {
      const id = prefix + '-' + (ids.length + 1)
      ids.push(id)
      return id
    },
  })
  const runtime = definition.setup({ t: (_key, fallback) => fallback })
  instance = runtime.create(model, {
    ...authority,
    ownerDocument: document,
    signal: owner.signal,
    beginTask() {
      const task = authority.beginTask()
      requests.push(task)
      return task
    },
  })
  t.after(() => { scope.revoke(); instance.destroy(); owner.abort(); runtime.destroy() })
  const drop = files => {
    const event = instance.element.dispatch('drop', { dataTransfer: { types: ['Files'], files } })
    assert.equal(event.defaultPrevented, true, 'the attachment drop must reach its owning plugin')
  }
  return {
    instance, drop, updates, requests, ids, model: () => model,
    selectSource() {
      const button = instance.element.querySelector('.oe-attaches__select-action')
        ?? instance.element.querySelectorAll('button').find(node => node.textContent === 'Library')
      assert.ok(button, 'the custom attachment source must be available')
      button.dispatch('click')
    },
    mode(value) { scope.setReadOnly(value); instance.setReadOnly(value) },
    destroy() { scope.revoke(); instance.destroy(); owner.abort(); runtime.destroy() },
  }
}

test('Attaches leaves Enter to the IME while the user is composing a filename', async t => {
  const h = remoteAttachesFixture(t, async () => ({ url: '/file.pdf' }))
  h.drop([new File(['a'], 'file.pdf')])
  await new Promise(resolve => setImmediate(resolve))
  const field = h.instance.editableFields()[0].element
  const root = h.instance.element
  const document = field.ownerDocument
  field.blur = () => { document.activeElement = null }
  root.focus = () => { document.activeElement = root }
  document.activeElement = field
  for (const composition of [{ isComposing: true }, { keyCode: 229 }]) {
    const event = field.dispatch('keydown', { key: 'Enter', ...composition })
    assert.equal(event.defaultPrevented, false)
    assert.ok(document.activeElement === field)
  }
  assert.equal(field.dispatch('keydown', { key: 'Enter' }).defaultPrevented, true)
  assert.ok(document.activeElement === root)
})

function deferredAttachment() {
  let resolve
  const promise = new Promise(yes => { resolve = yes })
  return { promise, resolve }
}

test('Attaches remote batch captures the provider size once and appends the successful files in input order', async t => {
  const selected = [new File(['first'], 'first.pdf'), new File(['missing'], 'missing.pdf'), new File(['last'], 'last.txt')]
  const calls = [], pending = deferredAttachment()
  let reads = 0
  const h = remoteAttachesFixture(t, (file, { signal }) => {
    calls.push([file, signal])
    if (file === selected[0]) return pending.promise
    if (file === selected[1]) return Promise.resolve({ url: '' })
    return Promise.resolve({ url: '/last.txt' })
  })
  h.drop(selected)
  assert.deepEqual(calls.map(call => call[0]), [selected[0]])
  assert.deepEqual(h.updates, [])
  pending.resolve({
    url: '/first.pdf',
    get size() { return ++reads === 1 ? 512 : 999 },
  })
  await new Promise(resolve => setImmediate(resolve))
  assert.equal(reads, 1)
  assert.deepEqual(calls.map(call => call[0]), selected)
  assert.ok(calls.every(call => call[1] === h.requests[0].signal))
  const expected = { variant: 'f', files: [
    { id: 'file-1', url: '/first.pdf', name: 'first.pdf', size: 512, extension: 'pdf' },
    { id: 'file-2', url: '/last.txt', name: 'last.txt', size: 4, extension: 'txt' },
  ] }
  assert.deepEqual(h.updates, [expected])
  assert.deepEqual(h.model(), expected)
  assert.deepEqual(h.ids, ['file-1', 'file-2'])
})

test('Attaches does not inspect a late remote result after a read-only round trip and admits a new batch', async t => {
  const first = new File(['old'], 'old.pdf'), next = new File(['new'], 'new.pdf')
  const calls = [], pending = deferredAttachment()
  let reads = 0
  const h = remoteAttachesFixture(t, (file, { signal }) => {
    calls.push([file, signal])
    return file === first ? pending.promise : Promise.resolve({ url: '/new.pdf', size: 8 })
  })
  h.drop([first, next])
  assert.equal(calls.length, 1)
  h.mode(true)
  h.mode(false)
  assert.equal(calls[0][1].aborted, true)
  pending.resolve({
    get url() { reads++; return '/old.pdf' },
    get size() { reads++; return 7 },
  })
  await new Promise(resolve => setImmediate(resolve))
  assert.equal(reads, 0)
  assert.deepEqual(calls.map(call => call[0]), [first])
  assert.deepEqual(h.updates, [])
  assert.deepEqual(h.ids, [])
  h.drop([next])
  await new Promise(resolve => setImmediate(resolve))
  const expected = { variant: 'f', files: [
    { id: 'file-1', url: '/new.pdf', name: 'new.pdf', size: 8, extension: 'pdf' },
  ] }
  assert.deepEqual(calls.map(call => call[0]), [first, next])
  assert.equal(calls[1][1].aborted, false)
  assert.deepEqual(h.updates, [expected])
  assert.deepEqual(h.model(), expected)
})

for (const during of ['url', 'size']) {
  test('Attaches discards a partially resolved batch when provider ' + during + ' capture retires its instance', async t => {
    const selected = ['first', 'retired', 'never'].map(name => new File([name], name + '.pdf'))
    const calls = []
    let urls = 0, sizes = 0
    const h = remoteAttachesFixture(t, async (file, { signal }) => {
      calls.push([file, signal])
      if (file === selected[0]) return { url: '/first.pdf', size: 12 }
      return {
        get url() { urls++; if (during === 'url') h.destroy(); return '/retired.pdf' },
        get size() { sizes++; if (during === 'size') h.destroy(); return 17 },
      }
    })
    h.drop(selected)
    await new Promise(resolve => setImmediate(resolve))
    assert.deepEqual(calls.map(call => call[0]), selected.slice(0, 2))
    assert.ok(calls.every(call => call[1] === h.requests[0].signal))
    assert.equal(h.requests[0].signal.aborted, true)
    assert.equal(urls, 1)
    assert.equal(sizes, during === 'url' ? 0 : 1)
    assert.deepEqual(h.model(), { variant: 'f', files: [] })
    assert.deepEqual(h.updates, [])
    assert.deepEqual(h.ids, [])
  })
}

for (const during of ['entry', 'url', 'name', 'size', 'extension']) {
  test('Attaches custom source stops capturing a batch when ' + during + ' retires the task', async t => {
    const calls = [], reads = []
    const fields = ['url', 'name', 'size', 'extension']
    const values = { url: '/retired.pdf', name: 'Retired.pdf', size: 15, extension: 'pdf' }
    let h
    h = remoteAttachesFixture(t, undefined, [{ label: 'Library', handler({ signal }) {
      calls.push(signal)
      if (calls.length > 1) return Promise.resolve([
        { url: '/successor.pdf', name: 'Successor.pdf', size: 22, extension: 'pdf' },
      ])
      const entry = Object.fromEntries([])
      for (const field of fields) Object.defineProperty(entry, field, {
        get() {
          reads.push(field)
          if (during === field) { h.mode(true); h.mode(false) }
          return values[field]
        },
      })
      const result = [
        { url: '/first.txt', name: 'First.txt', size: 3 },
        entry,
        { get url() { reads.push('later file'); return '/later.pdf' }, name: 'Later.pdf' },
      ]
      if (during === 'entry') Object.defineProperty(result, 1, {
        get() { reads.push('entry'); h.mode(true); h.mode(false); return entry },
      })
      return Promise.resolve(result)
    } }])
    h.selectSource()
    assert.equal(calls.length, 1)
    assert.equal(calls[0], h.requests[0].signal)
    await new Promise(resolve => setImmediate(resolve))
    assert.equal(calls[0].aborted, true)
    assert.deepEqual(reads, during === 'entry' ? ['entry'] : fields.slice(0, fields.indexOf(during) + 1),
      'a retired source must not read further metadata or later files')
    assert.deepEqual(h.updates, [])
    assert.deepEqual(h.model(), { variant: 'f', files: [] })
    assert.deepEqual(h.ids, [])
    h.selectSource()
    await new Promise(resolve => setImmediate(resolve))
    const expected = { variant: 'f', files: [
      { id: 'file-1', url: '/successor.pdf', name: 'Successor.pdf', size: 22, extension: 'pdf' },
    ] }
    assert.equal(calls.length, 2)
    assert.equal(calls[1], h.requests[1].signal)
    assert.equal(calls[1].aborted, false)
    assert.deepEqual(h.updates, [expected])
    assert.deepEqual(h.model(), expected)
    assert.deepEqual(h.ids, ['file-1'])
  })
}

test('Attaches custom source applies a complete accepted batch once and remains usable after a capture failure', async t => {
  const calls = []
  const h = remoteAttachesFixture(t, undefined, [{ label: 'Library', handler({ signal }) {
    calls.push(signal)
    if (calls.length === 1) return Promise.resolve([
      { url: '/not-applied.pdf', name: 'Not applied.pdf', size: 5 },
      { get name() { throw new Error('Provider metadata failed') }, url: '/failed.pdf' },
    ])
    if (calls.length === 2) return Promise.resolve([
      { url: '/first.pdf', name: 'First.pdf', size: 7 },
      , // An omitted array member has no attachment.
      { url: '', name: 'Invalid' },
      { url: '/last.txt', name: 'Last.txt', size: 0, extension: 'txt' },
    ])
    return Promise.resolve([{ url: '/extra.txt', name: 'Extra.txt', size: 9 }])
  } }])
  h.selectSource()
  await new Promise(resolve => setImmediate(resolve))
  assert.equal(calls[0].aborted, true)
  assert.deepEqual(h.updates, [])
  assert.deepEqual(h.ids, [])
  h.selectSource()
  await new Promise(resolve => setImmediate(resolve))
  const first = { variant: 'f', files: [
    { id: 'file-1', url: '/first.pdf', name: 'First.pdf', size: 7, extension: 'pdf' },
    { id: 'file-2', url: '/last.txt', name: 'Last.txt', size: 0, extension: 'txt' },
  ] }
  assert.deepEqual(h.updates, [first])
  assert.deepEqual(h.model(), first)
  h.selectSource()
  await new Promise(resolve => setImmediate(resolve))
  const second = { variant: 'f', files: [...first.files,
    { id: 'file-3', url: '/extra.txt', name: 'Extra.txt', size: 9, extension: 'txt' },
  ] }
  assert.equal(calls.length, 3)
  assert.equal(calls[1].aborted, false)
  assert.equal(calls[2].aborted, false)
  assert.deepEqual(h.updates, [first, second])
  assert.deepEqual(h.model(), second)
  assert.deepEqual(h.ids, ['file-1', 'file-2', 'file-3'])
})
