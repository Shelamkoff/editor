import test from 'node:test'
import assert from 'node:assert/strict'
import { createEmbedPlugin } from '@shelamkoff/rector-plugin-embed'
import { createEmbedRenderer } from '@shelamkoff/rector-renderer-embed'
import { InstanceScope } from '../../../core/InstanceScope.js'

// Deliberately small, owning-document DOM: this suite checks whether a
// focused native caption is detached, not HTML parsing or sanitization.
class FakeElement {
  constructor(tagName, ownerDocument) {
    this.tagName = tagName.toUpperCase()
    this.ownerDocument = ownerDocument
    this.parentNode = null
    this.children = []
    this.className = ''
    this.dataset = {}
    this.style = {}
    this.attributes = new Map()
    this._text = ''
    this._html = ''
    this.contentEditable = 'inherit'
    this.isConnected = true
    this.hidden = false
    this.listeners = new Map()
    const element = this
    this.classList = {
      contains: name => element.className.split(/\s+/).includes(name),
      add(name) {
        if (!this.contains(name)) element.className += ' ' + name
      },
      remove(name) {
        element.className = element.className.split(/\s+/).filter(part => part !== name).join(' ')
      },
      toggle(name, force) {
        const next = force ?? !this.contains(name)
        if (next) this.add(name)
        else this.remove(name)
        return next
      },
    }
  }
  get firstChild() { return this.children[0] ?? null }
  get textContent() { return this._text + this.children.map(child => child.textContent).join('') }
  set textContent(value) {
    this.replaceChildren()
    this._text = String(value)
    this._html = String(value)
  }
  get innerHTML() { return this._html || this.children.map(child => child.innerHTML).join('') }
  set innerHTML(value) {
    this.replaceChildren()
    this._html = String(value)
    this._text = String(value)
  }
  insertAdjacentHTML() { /* Trusted button icons do not change the accessible action text. */ }
  append(...children) { for (const child of children) this.appendChild(child) }
  appendChild(child) { return this.insertBefore(child, null) }
  insertBefore(child, reference) {
    if (typeof child === 'string') child = this.ownerDocument.createTextNode(child)
    child.remove()
    child.parentNode = this
    child.isConnected = this.isConnected
    const index = reference === null ? -1 : this.children.indexOf(reference)
    if (index < 0) this.children.push(child)
    else this.children.splice(index, 0, child)
    return child
  }
  replaceChildren(...children) {
    // Setting innerHTML on the focused element does not detach its editing
    // host. Replacing an ancestor's children does, and must lose focus.
    if (this.ownerDocument.activeElement !== this
      && this.contains(this.ownerDocument.activeElement)) this.ownerDocument.activeElement = null
    for (const child of this.children) {
      child.parentNode = null
      child.isConnected = false
    }
    this.children = []
    this._text = ''
    this._html = ''
    this.append(...children)
  }
  remove() {
    if (!this.parentNode) return
    if (this.contains(this.ownerDocument.activeElement)) this.ownerDocument.activeElement = null
    const siblings = this.parentNode.children
    const index = siblings.indexOf(this)
    if (index >= 0) siblings.splice(index, 1)
    this.parentNode = null
    this.isConnected = false
  }
  contains(target) {
    return target === this || this.children.some(child => child.contains(target))
  }
  querySelectorAll(selector) {
    const found = []
    const visit = parent => {
      for (const child of parent.children) {
        if (selector.startsWith('.')
          ? child.className.split(/\s+/).includes(selector.slice(1))
          : child.tagName === selector.toUpperCase()) found.push(child)
        visit(child)
      }
    }
    visit(this)
    return found
  }
  querySelector(selector) { return this.querySelectorAll(selector)[0] ?? null }
  addEventListener(name, handler, options = {}) {
    if (options.signal?.aborted) return
    const group = this.listeners.get(name) ?? []
    group.push(handler)
    this.listeners.set(name, group)
    options.signal?.addEventListener('abort', () => this.removeEventListener(name, handler), { once: true })
  }
  removeEventListener(name, handler) {
    const group = this.listeners.get(name)
    const index = group?.indexOf(handler) ?? -1
    if (index >= 0) group.splice(index, 1)
  }
  dispatch(type, details = {}) {
    for (const handler of [...(this.listeners.get(type) ?? [])]) {
      handler({
        type, target: this,
        preventDefault() { this.defaultPrevented = true },
        stopPropagation() {},
        ...details,
      })
    }
  }
  click() { this.dispatch('click') }
  focus() { this.ownerDocument.activeElement = this }
  setAttribute(name, value) { this.attributes.set(name, String(value)) }
  getAttribute(name) { return this.attributes.get(name) ?? null }
  removeAttribute(name) { this.attributes.delete(name) }
  closest() { return null }
  getClientRects() { return [] }
}

function mount({ config = {}, initial = {}, fetch, schedule, urlOwner, adoptObjectURL } = {}) {
  const timers = new Map()
  let nextTimer = 1
  let clock = 0
  let writes = 0
  const ownerDocument = {
    activeElement: null,
    defaultView: {
      AbortController,
      URL: urlOwner,
      fetch,
      addEventListener() {}, removeEventListener() {},
      setTimeout(callback, delay = 0) {
        if (schedule) return schedule(callback, delay)
        const id = nextTimer++
        timers.set(id, { callback, at: clock + Math.max(0, Number(delay) || 0) })
        return id
      },
      clearTimeout(id) { timers.delete(id) },
    },
    createElement(tag) { return new FakeElement(tag, ownerDocument) },
    createTextNode(value) {
      const node = new FakeElement('#text', ownerDocument)
      node.textContent = value
      return node
    },
    addEventListener() {},
  }
  ownerDocument.body = ownerDocument.createElement('body')
  const owner = new AbortController()
  const scope = new InstanceScope({ generation: 1 })
  scope.configure({ signal: owner.signal })
  const tasks = []
  let rejectNextCommit = false
  const definition = createEmbedPlugin({ injectStyles: false, resolvePreview: false, ...config })
  let canonical = {
    ...definition.schema.createDefault(),
    service: 'youtube',
    videoId: 'dQw4w9WgXcQ',
    ...initial,
  }
  let instance
  const authority = scope.createAuthority({
    prepareValue: operation => operation(),
    readData: () => canonical,
    updateData(producer, _options, assertCurrent) {
      const previous = canonical
      const next = definition.schema.encode(producer(canonical)).data
      if (rejectNextCommit) {
        rejectNextCommit = false
        throw new Error('Rejected canonical update')
      }
      assertCurrent?.()
      canonical = next
      writes++
      instance.update(canonical, previous)
    },
  })
  const runtime = definition.setup({ t: (_key, fallback) => fallback, adoptObjectURL })
  instance = runtime.create(canonical, {
    ...authority,
    ownerDocument,
    signal: owner.signal,
    beginTask() {
      const task = authority.beginTask()
      tasks.push(task)
      return task
    },
  })
  return {
    instance,
    ownerDocument,
    tasks,
    rejectNextCommit() { rejectNextCommit = true },
    model: () => canonical,
    writes: () => writes,
    pendingTimers: () => timers.size,
    pendingTimerIds: () => [...timers.keys()],
    flushTimers() {
      const queued = [...timers.values()]
      timers.clear()
      for (const { callback } of queued) callback()
    },
    advance(ms) {
      clock += ms
      for (const [id, timer] of [...timers]) {
        if (timer.at > clock || !timers.has(id)) continue
        timers.delete(id)
        timer.callback()
      }
    },
    nativeCommit(next) { canonical = structuredClone(next) },
    external(next) {
      canonical = structuredClone(next)
      instance.update(canonical)
    },
    retireRuntime() { runtime.destroy() },
    destroy() { instance.destroy(); owner.abort(); runtime.destroy() },
  }
}

test('Embed accepts a pending URL without stealing focus from the next field', () => {
  const h = mount()
  try {
    const input = h.instance.element.querySelector('.oe-embed__url-input')
    const next = h.ownerDocument.createElement('input')
    h.ownerDocument.body.append(next)
    input.focus()
    input.value = 'https://vimeo.com/123456'
    input.dispatch('input')
    next.focus()
    h.advance(500)
    assert.equal(h.model().videoId, '123456')
    assert.ok(h.ownerDocument.activeElement === next, 'the previous URL draft stole keyboard focus')
  } finally { h.destroy() }
})

test('Embed changes a saved video through the visible URL input without a separate Replace action', () => {
  const h = mount()
  try {
    const wrapper = h.instance.element
    const input = wrapper.querySelector('.oe-embed__url-input')
    assert.ok(input && !input.hidden && !input.disabled)
    assert.equal(input.value, 'https://youtu.be/dQw4w9WgXcQ')
    const buttons = wrapper.querySelectorAll('button')
    assert.ok(buttons.some(button => button.textContent === 'Cover'))
    assert.ok(!buttons.some(button => (button.getAttribute('aria-label') || button.textContent) === 'Replace'))
    input.focus()
    input.value = 'https://vimeo.com/'
    input.dispatch('input')
    h.advance(500)
    assert.equal(h.writes(), 0)
    input.value = 'https://vimeo.com/123456789'
    input.dispatch('input')
    input.dispatch('keydown', { key: 'Enter' })
    h.advance(500)
    assert.equal(h.writes(), 1)
    assert.equal(h.model().service, 'vimeo')
    assert.equal(h.model().videoId, '123456789')
    assert.equal(input.value, 'https://vimeo.com/123456789')
  } finally { h.destroy() }
})

function deferred() {
  let resolve, reject
  const promise = new Promise((resolvePromise, rejectPromise) => {
    resolve = resolvePromise
    reject = rejectPromise
  })
  return { promise, resolve, reject }
}

for (const outcome of ['throw', 'reject']) {
  test(`Embed contains a custom cover source ${outcome} and permits a later successful selection`, async () => {
    const calls = []
    const h = mount({ config: { actions: [{ label: 'Library', handler({ signal }) {
      calls.push(signal)
      if (calls.length === 1) {
        if (outcome === 'throw') throw new Error('Controlled cover source failure')
        return Promise.reject(false)
      }
      return Promise.resolve({ url: '/selected-cover.png' })
    } }] } })
    try {
      const before = structuredClone(h.model())
      const button = h.instance.element.querySelectorAll('button').find(node => node.textContent === 'Library')
      assert.ok(button)
      assert.doesNotThrow(() => button.dispatch('click'))
      await new Promise(resolve => setImmediate(resolve))
      assert.equal(calls.length, 1)
      assert.equal(calls[0].aborted, true, 'Failed source retained its task')
      assert.deepEqual(h.model(), before)
      assert.equal(h.writes(), 0)
      button.dispatch('click')
      await new Promise(resolve => setImmediate(resolve))
      assert.deepEqual(h.model(), { ...before, cover: '/selected-cover.png' })
      assert.equal(h.writes(), 1)
      assert.equal(calls.length, 2)
      assert.equal(calls[1].aborted, false, 'a successful task closes without abort')
      assert.equal(h.tasks[1].signal, calls[1])
      assert.equal(h.tasks[1].commit(() => { throw new Error('completed task ran a producer') }), false)
      assert.equal(h.writes(), 1)
    } finally { h.destroy() }
  })
}

test('Embed custom preview timeout aborts its resolver and ignores a late result', async () => {
  const pending = deferred()
  let request
  const h = mount({
    config: { previewTimeoutMs: 25, resolvePreview(value) { request = value; return pending.promise } },
    initial: { service: 'vimeo', videoId: '12345' },
  })
  try {
    const before = structuredClone(h.model())
    assert.equal(request.service, 'vimeo')
    assert.equal(request.videoId, '12345')
    assert.equal(request.url, 'https://vimeo.com/12345')
    assert.equal(request.signal.aborted, false)
    h.advance(24)
    assert.equal(request.signal.aborted, false, 'The resolver expired before its configured deadline')
    h.advance(1)
    assert.equal(request.signal.aborted, true, 'The custom resolver did not receive its configured timeout')
    pending.resolve({ thumbnailUrl: 'https://example.test/late.jpg', title: 'Late preview' })
    await pending.promise
    await Promise.resolve()
    assert.equal(h.instance.element.querySelector('.oe-embed__preview'), null)
    assert.deepEqual(h.model(), before)
    assert.equal(h.writes(), 0, 'Preview timeout or completion submitted an author edit')
    assert.equal(h.pendingTimers(), 0)
  } finally { h.destroy() }
})

test('Embed custom preview completes before its deadline without authoring or retaining a timer', async () => {
  const pending = deferred()
  let request
  const h = mount({
    config: { previewTimeoutMs: 25, resolvePreview(value) { request = value; return pending.promise } },
    initial: { service: 'vimeo', videoId: '12345' },
  })
  try {
    const before = structuredClone(h.model())
    h.advance(24)
    pending.resolve({ thumbnailUrl: 'https://example.test/current.jpg', title: 'Current preview' })
    await pending.promise
    await Promise.resolve()
    assert.equal(h.instance.element.querySelector('.oe-embed__preview')?.getAttribute('src'), 'https://example.test/current.jpg')
    assert.equal(h.instance.element.querySelector('.oe-embed__preview')?.alt, 'Current preview')
    assert.equal(request.signal.aborted, false)
    assert.equal(h.pendingTimers(), 0)
    h.advance(100)
    assert.equal(request.signal.aborted, false, 'A completed request retained an obsolete deadline')
    assert.deepEqual(h.model(), before)
    assert.equal(h.writes(), 0)
  } finally { h.destroy() }
})

test('Embed cancels the default preview deadline even when fetch ignores abort', async () => {
  const pending = deferred()
  let signal
  const h = mount({
    config: { resolvePreview: undefined, previewTimeoutMs: 25 },
    initial: { service: 'vimeo', videoId: '12345' },
    fetch(_url, options) { signal = options.signal; return pending.promise },
  })
  try {
    assert.equal(signal.aborted, false)
    assert.equal(h.pendingTimers(), 1)
    h.destroy()
    assert.equal(signal.aborted, true)
    assert.equal(h.pendingTimers(), 0, 'Cancellation retained a preview timer until its ignored request settles')
    assert.equal(h.writes(), 0)
  } finally { h.destroy(); pending.resolve({ ok: false }); await pending.promise }
})

test('Embed default preview timeout exposes TimeoutError and ignores a late response', async () => {
  const pending = deferred()
  let signal
  const h = mount({
    config: { resolvePreview: undefined, previewTimeoutMs: 25 },
    initial: { service: 'vimeo', videoId: '12345' },
    fetch(_url, options) { signal = options.signal; return pending.promise },
  })
  try {
    const before = structuredClone(h.model())
    h.advance(24)
    assert.equal(signal.aborted, false)
    h.advance(1)
    assert.equal(signal.aborted, true)
    assert.equal(signal.reason?.name, 'TimeoutError', 'Preview expiration must remain distinguishable from lifecycle cancellation')
    pending.resolve({ ok: true, async json() { return { thumbnail_url: 'https://example.test/late.jpg' } } })
    await pending.promise
    await Promise.resolve()
    assert.equal(h.instance.element.querySelector('.oe-embed__preview'), null)
    assert.deepEqual(h.model(), before)
    assert.equal(h.writes(), 0)
    assert.equal(h.pendingTimers(), 0)
  } finally { h.destroy() }
})

test('Embed contains a preview scheduler failure without an author edit or unhandled rejection', async () => {
  const failure = new Error('Controlled owner-document scheduler failure')
  const h = mount({
    config: { resolvePreview: undefined },
    initial: { service: 'vimeo', videoId: '12345' },
    schedule() { throw failure },
    async fetch() { return { ok: true, async json() { return { thumbnail_url: 'https://example.test/preview.jpg' } } } },
  })
  try {
    const before = structuredClone(h.model())
    // Let Node report an unhandled rejected void resolver promise if it escaped.
    await new Promise(resolve => setImmediate(resolve))
    assert.equal(h.instance.element.querySelector('.oe-embed__preview'), null)
    assert.deepEqual(h.model(), before)
    assert.equal(h.writes(), 0)
    assert.equal(h.pendingTimers(), 0)
  } finally { h.destroy() }
})

for (const [label, configured, deadline] of [
  ['omitted', undefined, 5000],
  ['non-finite', Infinity, 5000],
  ['negative', -25, 0],
]) test(`Embed custom preview uses the documented ${label} deadline`, () => {
  let signal
  const h = mount({
    config: { previewTimeoutMs: configured, resolvePreview(request) {
      signal = request.signal
      return new Promise(() => {})
    } },
    initial: { service: 'vimeo', videoId: '12345' },
  })
  try {
    if (deadline) h.advance(deadline - 1)
    assert.equal(signal.aborted, false)
    h.advance(deadline ? 1 : 0)
    assert.equal(signal.aborted, true)
    assert.equal(signal.reason?.name, 'TimeoutError')
    assert.equal(h.pendingTimers(), 0)
    assert.equal(h.writes(), 0)
  } finally { h.destroy() }
})

test('Embed disabled preview acquires neither a fetch request nor a deadline', () => {
  let fetches = 0
  const h = mount({
    config: { resolvePreview: false, previewTimeoutMs: 0 },
    initial: { service: 'vimeo', videoId: '12345' },
    async fetch() { fetches++; return { ok: false } },
  })
  try {
    h.advance(5000)
    assert.equal(fetches, 0)
    assert.equal(h.pendingTimers(), 0)
    assert.equal(h.writes(), 0)
    assert.equal(h.instance.element.querySelector('.oe-embed__preview'), null)
  } finally { h.destroy() }
})

test('Embed default preview completes before its deadline without retaining a timer', async () => {
  const pending = deferred()
  let signal
  const h = mount({
    config: { resolvePreview: undefined, previewTimeoutMs: 25 },
    initial: { service: 'vimeo', videoId: '12345' },
    fetch(_url, options) { signal = options.signal; return pending.promise },
  })
  try {
    const before = structuredClone(h.model())
    h.advance(24)
    pending.resolve({ ok: true, async json() { return { thumbnail_url: 'https://example.test/current.jpg', title: 'Current preview' } } })
    await pending.promise
    await Promise.resolve()
    const preview = h.instance.element.querySelector('.oe-embed__preview')
    assert.equal(preview?.getAttribute('src'), 'https://example.test/current.jpg')
    assert.equal(preview?.alt, 'Current preview')
    assert.equal(h.pendingTimers(), 0)
    h.advance(100)
    assert.equal(signal.aborted, false)
    assert.deepEqual(h.model(), before)
    assert.equal(h.writes(), 0)
  } finally { h.destroy() }
})

test('Embed preview settlement preserves an adopted placeholder', async () => {
  const pending = deferred()
  const h = mount({
    config: { resolvePreview: () => pending.promise },
    initial: { service: 'vimeo', videoId: '12345' },
  })
  try {
    const before = structuredClone(h.model())
    const placeholder = h.instance.element.querySelector('.oe-embed__placeholder')
    const foreign = h.ownerDocument.createElement('aside')
    foreign.append(placeholder)
    placeholder.textContent = 'Foreign preview sentinel'
    const html = foreign.innerHTML
    pending.resolve({ thumbnailUrl: 'https://example.test/current.jpg', title: 'Current preview' })
    await pending.promise
    await Promise.resolve()
    assert.equal(placeholder.parentNode, foreign, 'A captured preview was removed after another owner adopted it')
    assert.equal(foreign.innerHTML, html)
    assert.deepEqual(foreign.children, [placeholder])
    assert.deepEqual(h.model(), before)
    assert.equal(h.writes(), 0)
  } finally { h.destroy() }
})

function caption(instance) {
  return instance.editableFields().find(field => field.key === 'caption')?.element
}

test('Embed retains focused native caption when title and duration change', () => {
  const h = mount()
  try {
    const field = caption(h.instance)
    field.focus()
    field.innerHTML = 'AlXpha'
    // NativeInputController can commit the edit without reprojecting the
    // originating DOM; the plugin-local snapshot is therefore still empty.
    h.nativeCommit({ ...h.model(), caption: 'AlXpha' })
    h.external({ ...h.model(), title: 'New title', duration: '2:34' })

    assert.equal(caption(h.instance), field,
      'unrelated player metadata update detached a native contenteditable')
    assert.equal(h.ownerDocument.activeElement, field,
      'unrelated player metadata update lost native focus and caret owner')
    assert.equal(h.instance.read().caption, 'AlXpha')
    assert.equal(h.instance.element.querySelector('.oe-embed__title')?.textContent, 'New title')
    assert.equal(h.instance.element.querySelector('.oe-embed__duration')?.textContent, '2:34')
  } finally { h.destroy() }
})

test('Embed retains native caption while changing the video source', () => {
  const h = mount()
  try {
    const field = caption(h.instance)
    field.focus()
    field.innerHTML = 'AlXpha'
    h.nativeCommit({ ...h.model(), caption: 'AlXpha' })
    h.external({ ...h.model(), videoId: '9bZkp7q19f0' })

    assert.equal(caption(h.instance), field,
      'source replacement should change the player, not detach unchanged caption DOM')
    assert.equal(h.ownerDocument.activeElement, field)
    assert.equal(h.instance.read().videoId, '9bZkp7q19f0')
    assert.equal(h.instance.read().caption, 'AlXpha')
  } finally { h.destroy() }
})

test('Embed reprojects an externally changed caption instead of hiding it behind native DOM', () => {
  const h = mount()
  try {
    const field = caption(h.instance)
    field.focus()
    field.innerHTML = 'AlXpha'
    h.nativeCommit({ ...h.model(), caption: 'AlXpha' })
    h.external({ ...h.model(), title: 'First update' })
    assert.equal(caption(h.instance), field)

    h.external({ ...h.model(), caption: '' })
    assert.notEqual(caption(h.instance), field,
      'a genuinely remote caption edit must replace the old authoring host')
    assert.equal(h.instance.read().caption, '')
    assert.notEqual(h.ownerDocument.activeElement, field)
  } finally { h.destroy() }
})

test('Embed preserves an in-progress URL draft and its debounce across an unrelated update', () => {
  const h = mount()
  try {
    const input = h.instance.element.querySelector('.oe-embed__url-input')
    input.focus()
    input.value = 'https://vimeo.com/123456'
    input.dispatch('input')
    assert.equal(h.pendingTimers(), 1)
    const originalTimer = h.pendingTimerIds()[0]

    h.external({ ...h.model(), title: 'Metadata from another control' })
    assert.equal(h.ownerDocument.activeElement, input)
    assert.equal(input.value, 'https://vimeo.com/123456',
      'unrelated canonical update erased the unfinished video URL')
    assert.equal(h.pendingTimers(), 1,
      'unrelated canonical update silently canceled the URL debounce')
    assert.equal(h.pendingTimerIds()[0], originalTimer,
      'repeated host updates must not restart a pending URL parse indefinitely')

    h.flushTimers()
    assert.equal(h.model().service, 'vimeo')
    assert.equal(h.model().videoId, '123456')
    assert.equal(h.pendingTimers(), 0)
  } finally { h.destroy() }
})

test('Embed leaves Escape to the IME while the video title is being composed', () => {
  const h = mount()
  try {
    const root = h.instance.element
    const title = root.querySelectorAll('input').find(field => field.dataset.setting === 'title')
    const settings = root.querySelector('.oe-embed__dropdown')
    title.focus()
    for (const composition of [{ isComposing: true }, { keyCode: 229 }]) {
      settings.dispatch('keydown', { key: 'Escape', target: title, ...composition })
      assert.ok(h.ownerDocument.activeElement === title, 'Escape interrupted title input')
    }
    settings.dispatch('keydown', { key: 'Escape', target: title })
    assert.ok(h.ownerDocument.activeElement === root)
  } finally { h.destroy() }
})

test('Embed keeps a pending URL when the author changes the title before the debounce ends', () => {
  const h = mount()
  try {
    const root = h.instance.element
    const input = root.querySelector('.oe-embed__url-input')
    const title = root.querySelectorAll('input').find(field => field.dataset.setting === 'title')
    input.focus()
    input.value = 'https://vimeo.com/123456'
    input.dispatch('input')
    h.advance(300)
    title.focus()
    title.value = 'New video'
    title.dispatch('change')
    h.advance(200)
    assert.equal(h.model().videoId, '123456')
    assert.equal(h.model().title, 'New video')
    assert.ok(h.ownerDocument.activeElement === title)
  } finally { h.destroy() }
})

test('Embed drops a stale URL draft when the canonical video source is changed externally', () => {
  const h = mount()
  try {
    const input = h.instance.element.querySelector('.oe-embed__url-input')
    input.focus()
    input.value = 'https://vimeo.com/123456'
    input.dispatch('input')
    assert.equal(h.pendingTimers(), 1)

    h.external({ ...h.model(), videoId: '9bZkp7q19f0' })
    assert.equal(input.value, 'https://youtu.be/9bZkp7q19f0')
    assert.equal(h.pendingTimers(), 0,
      'obsolete URL draft could overwrite an external source replacement')
    h.flushTimers()
    assert.equal(h.model().videoId, '9bZkp7q19f0')
  } finally { h.destroy() }
})

test('Embed removes a now-irrelevant empty caption after its last video is cleared', () => {
  const h = mount()
  try {
    const previous = caption(h.instance)
    assert.equal(previous?.innerHTML, '')
    h.external({ ...h.model(), service: '', videoId: '', caption: '' })

    assert.equal(h.instance.element.querySelector('.oe-embed__caption'), null,
      'cleared video retained a caption editor that must not exist for an empty Embed')
    assert.equal(caption(h.instance), undefined,
      'empty Embed still advertised a stale editable caption')
    assert.equal(h.instance.read().caption, '')
  } finally { h.destroy() }
})

test('Embed does not parse a URL before IME composition ends', () => {
  const h = mount()
  try {
    const input = h.instance.element.querySelector('.oe-embed__url-input')
    input.focus()
    const original = structuredClone(h.model())
    input.dispatch('compositionstart')
    input.value = 'https://vimeo.com/123456'
    input.dispatch('input', { isComposing: true })
    input.dispatch('keydown', { key: 'Enter', isComposing: true })
    input.dispatch('paste', { isComposing: true })
    h.flushTimers()
    assert.deepEqual(h.model(), original,
      'IME preedit unexpectedly changed the canonical video provider')

    input.dispatch('compositionend')
    assert.equal(h.pendingTimers(), 1)
    h.flushTimers()
    assert.equal(h.model().service, 'vimeo')
    assert.equal(h.model().videoId, '123456')
    assert.equal(h.pendingTimers(), 0)
  } finally { h.destroy() }
})

test('Embed discards earlier URL timer when composition starts', () => {
  const h = mount()
  try {
    const input = h.instance.element.querySelector('.oe-embed__url-input')
    input.focus()
    input.value = 'https://vimeo.com/123456'
    input.dispatch('input')
    assert.equal(h.pendingTimers(), 1)
    input.dispatch('compositionstart')
    assert.equal(h.pendingTimers(), 0)
    input.value = 'https://vimeo.com/765432'
    input.dispatch('input', { isComposing: true })
    h.flushTimers()
    assert.equal(h.model().service, 'youtube')

    input.dispatch('compositionend')
    h.flushTimers()
    assert.equal(h.model().service, 'vimeo')
    assert.equal(h.model().videoId, '765432')
  } finally { h.destroy() }
})

test('Embed skips composing input without a preceding compositionstart', () => {
  const h = mount()
  try {
    const input = h.instance.element.querySelector('.oe-embed__url-input')
    input.value = 'https://vimeo.com/123456'
    input.dispatch('input', { isComposing: true })
    assert.equal(h.pendingTimers(), 0)
    input.dispatch('input', { isComposing: false })
    assert.equal(h.pendingTimers(), 1)
    h.flushTimers()
    assert.equal(h.model().videoId, '123456')
  } finally { h.destroy() }
})

// Preview fetching is a presentation-only operation. Observe its real
// provider/response boundary, the mounted player and the canonical model.
const settlePreview = () => new Promise(resolve => setImmediate(resolve))

for (const stage of ['response', 'status', 'body method', 'body result']) {
  test('Embed default preview stops reading when canceled at ' + stage, async () => {
    const response = deferred(), body = deferred(), entered = deferred()
    const reads = []
    let request
    const h = mount({
      config: { resolvePreview: undefined, previewTimeoutMs: 25 },
      initial: { service: 'vimeo', videoId: '12345' },
      fetch(url, options) { request = { url, signal: options.signal }; return response.promise },
    })
    try {
      const before = structuredClone(h.model())
      assert.equal(request.url, 'https://vimeo.com/api/oembed.json?url=https%3A%2F%2Fvimeo.com%2F12345')
      assert.equal(request.signal.aborted, false)
      assert.equal(h.pendingTimers(), 1)
      if (stage === 'response') h.advance(25)
      const reply = {
        get ok() {
          reads.push('status')
          if (stage === 'status') h.advance(25)
          return true
        },
        get json() {
          reads.push('body method')
          if (stage === 'body method') h.advance(25)
          return function () {
            assert.equal(this, reply, 'the response method must retain its receiver')
            reads.push('body call')
            entered.resolve()
            return body.promise
          }
        },
      }
      response.resolve(reply)
      if (stage === 'body result') {
        await entered.promise
        h.advance(25)
      }
      body.resolve({
        get thumbnail_url() { reads.push('thumbnail'); return '/retired.jpg' },
        get title() { reads.push('title'); return 'Retired preview' },
      })
      await settlePreview()
      const expected = {
        response: [], status: ['status'],
        'body method': ['status', 'body method'],
        'body result': ['status', 'body method', 'body call'],
      }[stage]
      assert.deepEqual(reads, expected, 'a retired preview must not read the next response boundary')
      assert.equal(request.signal.reason?.name, 'TimeoutError')
      assert.equal(h.pendingTimers(), 0)
      assert.equal(h.instance.element.querySelector('.oe-embed__preview'), null)
      assert.deepEqual(h.model(), before)
      assert.equal(h.writes(), 0)
    } finally { h.destroy(); body.resolve(null) }
  })
}

for (const kind of ['custom', 'default']) {
  const thumbnailKey = kind === 'custom' ? 'thumbnailUrl' : 'thumbnail_url'
  test('Embed ' + kind + ' preview captures each provider field once and displays its first value', async () => {
    const pending = deferred()
    let thumbnailReads = 0, titleReads = 0, calls = 0
    const h = mount({
      config: { resolvePreview: kind === 'custom' ? () => { calls++; return pending.promise } : undefined },
      initial: { service: 'vimeo', videoId: '12345' },
      async fetch() { calls++; return { ok: true, json: () => pending.promise } },
    })
    try {
      const before = structuredClone(h.model())
      assert.equal(calls, 1)
      pending.resolve({
        get [thumbnailKey]() { return ++thumbnailReads === 1 ? '/first.jpg' : '/changed.jpg' },
        get title() { return ++titleReads === 1 ? 'First title' : 'Changed title' },
      })
      await settlePreview()
      const preview = h.instance.element.querySelector('.oe-embed__preview')
      assert.equal(thumbnailReads, 1)
      assert.equal(titleReads, 1)
      assert.equal(preview?.getAttribute('src'), '/first.jpg')
      assert.equal(preview?.alt, 'First title')
      assert.equal(h.pendingTimers(), 0)
      assert.deepEqual(h.model(), before)
      assert.equal(h.writes(), 0)
    } finally { h.destroy() }
  })

  test('Embed ' + kind + ' preview stops at thumbnail capture and preserves the successor request', async () => {
    const old = deferred(), current = deferred(), requests = [], reads = []
    const provider = (url, signal) => {
      requests.push({ url, signal })
      return requests.length === 1 ? old.promise : current.promise
    }
    const h = mount({
      config: { resolvePreview: kind === 'custom' ? request => provider(request.url, request.signal) : undefined },
      initial: { service: 'vimeo', videoId: '12345' },
      async fetch(url, { signal }) { const pending = provider(url, signal); return { ok: true, json: () => pending } },
    })
    try {
      assert.equal(requests.length, 1)
      const replacement = { ...h.model(), videoId: '67890', title: 'New source' }
      old.resolve({
        get [thumbnailKey]() {
          reads.push('thumbnail')
          h.external(replacement)
          return '/retired.jpg'
        },
        get title() { reads.push('title'); return 'Retired title' },
      })
      await settlePreview()
      assert.deepEqual(reads, ['thumbnail'], 'retired metadata capture must stop before reading the title')
      assert.equal(requests.length, 2)
      assert.equal(requests[0].signal.aborted, true)
      assert.equal(requests[1].signal.aborted, false)
      assert.equal(h.pendingTimers(), 1, 'retired completion must not clear the successor deadline')
      assert.equal(h.instance.element.querySelector('.oe-embed__preview'), null)
      current.resolve({ [thumbnailKey]: '/current.jpg', title: 'Current title' })
      await settlePreview()
      const preview = h.instance.element.querySelector('.oe-embed__preview')
      assert.equal(preview?.getAttribute('src'), '/current.jpg')
      assert.equal(preview?.alt, 'Current title')
      assert.equal(requests[1].signal.aborted, false)
      assert.equal(h.pendingTimers(), 0)
      assert.deepEqual(h.model(), replacement)
      assert.equal(h.writes(), 0)
    } finally { h.destroy(); current.resolve(null) }
  })
}

function openCoverPicker(h) {
  const button = text => {
    const found = h.instance.element.querySelectorAll('button').find(node => node.textContent === text)
    assert.ok(found, 'missing cover control: ' + text)
    return found
  }
  button('Cover').dispatch('click')
  button('Upload').dispatch('click')
  const picker = h.ownerDocument.body.querySelectorAll('input').find(node => node.type === 'file')
  assert.ok(picker, 'the upload action must mount an owned file input')
  assert.equal(picker.accept, 'image/*')
  return picker
}

function completeCoverPicker(picker, file) {
  picker.files = [file]
  picker.dispatch('change')
}

function selectLibraryCover(h) {
  const buttons = h.instance.element.querySelectorAll('button')
  const open = buttons.find(button => button.textContent === 'Cover')
  const library = buttons.find(button => button.textContent === 'Library')
  assert.ok(open && library)
  open.dispatch('click')
  library.dispatch('click')
}

function coverFile(name) {
  return new File(['cover ' + name], name + '.png', { type: 'image/png' })
}

for (const retirement of ['replacement video', 'new source', 'destroy']) {
  test('Embed remote cover ignores provider metadata after ' + retirement, async () => {
    const first = deferred(), successor = deferred(), uploads = [], sources = []
    const h = mount({ config: {
      uploadFile(file, { signal }) {
        uploads.push({ file, signal })
        return uploads.length === 1 ? first.promise : successor.promise
      },
      actions: [{ label: 'Library', handler({ signal }) {
        sources.push(signal)
        return successor.promise
      } }],
    } })
    try {
      const file = coverFile('first')
      const picker = openCoverPicker(h)
      completeCoverPicker(picker, file)
      assert.equal(picker.parentNode, null)
      assert.equal(uploads.length, 1)
      assert.equal(uploads[0].file, file)
      assert.equal(uploads[0].signal.aborted, false)
      assert.equal(h.writes(), 0)
      let expected = structuredClone(h.model())
      if (retirement === 'replacement video') {
        expected = { ...expected, videoId: 'abcdefghijk', title: 'Replacement' }
        h.external(expected)
      } else if (retirement === 'new source') {
        selectLibraryCover(h)
        assert.equal(sources.length, 1)
        assert.equal(sources[0].aborted, false)
      } else h.destroy()
      assert.equal(uploads[0].signal.aborted, true)
      let reads = 0
      first.resolve({ get url() { reads++; return '/retired.png' } })
      await settlePreview()
      assert.equal(reads, 0, 'a retired cover upload must not inspect a late provider result')
      assert.equal(h.writes(), 0)
      assert.deepEqual(h.model(), expected)
      if (retirement === 'destroy') return
      if (retirement === 'replacement video') {
        const nextFile = coverFile('next')
        completeCoverPicker(openCoverPicker(h), nextFile)
        assert.equal(uploads.length, 2)
        assert.equal(uploads[1].file, nextFile)
        assert.equal(uploads[1].signal.aborted, false)
      } else assert.equal(sources[0].aborted, false)
      successor.resolve({ url: '/successor.png' })
      await settlePreview()
      expected = { ...expected, cover: '/successor.png' }
      assert.equal(h.writes(), 1)
      assert.deepEqual(h.model(), expected)
      assert.equal(h.instance.element.querySelector('.oe-embed__preview')?.getAttribute('src'), '/successor.png')
    } finally { h.destroy(); first.resolve(null); successor.resolve(null) }
  })
}

test('Embed retires a cover picker opened for a video that has since been replaced', async () => {
  const uploads = []
  const h = mount({ config: { async uploadFile(file, { signal }) {
    uploads.push({ file, signal })
    return { url: '/current.png' }
  } } })
  try {
    const oldPicker = openCoverPicker(h)
    const replacement = { ...h.model(), videoId: 'abcdefghijk', title: 'Replacement' }
    h.external(replacement)
    const detached = oldPicker.parentNode === null
    completeCoverPicker(oldPicker, coverFile('obsolete'))
    await settlePreview()
    assert.equal(detached, true, 'the old video must release its pending file picker')
    assert.deepEqual(uploads, [], 'a retired picker must not start a cover upload for the replacement')
    assert.equal(h.writes(), 0)
    assert.deepEqual(h.model(), replacement)
    const nextFile = coverFile('current')
    const newPicker = openCoverPicker(h)
    assert.notEqual(newPicker, oldPicker)
    completeCoverPicker(newPicker, nextFile)
    await settlePreview()
    assert.equal(newPicker.parentNode, null)
    assert.equal(uploads.length, 1)
    assert.equal(uploads[0].file, nextFile)
    assert.equal(h.writes(), 1)
    assert.deepEqual(h.model(), { ...replacement, cover: '/current.png' })
  } finally { h.destroy() }
})

test('Embed a pending custom cover is discarded when a new upload takes its place', async () => {
  const selection = deferred(), upload = deferred(), selections = [], uploads = []
  const h = mount({ config: {
    uploadFile(file, { signal }) { uploads.push({ file, signal }); return upload.promise },
    actions: [{ label: 'Library', handler({ signal }) {
      selections.push(signal)
      return selection.promise
    } }],
  } })
  try {
    const before = structuredClone(h.model())
    selectLibraryCover(h)
    assert.equal(selections.length, 1)
    assert.equal(selections[0].aborted, false)
    const file = coverFile('current')
    completeCoverPicker(openCoverPicker(h), file)
    assert.equal(uploads.length, 1)
    assert.equal(uploads[0].file, file)
    assert.equal(selections[0].aborted, true)
    let reads = 0
    selection.resolve({ get url() { reads++; return '/retired.png' } })
    await settlePreview()
    assert.equal(reads, 0)
    assert.equal(uploads[0].signal.aborted, false)
    assert.equal(h.writes(), 0)
    assert.deepEqual(h.model(), before)
    upload.resolve({ url: '/current.png' })
    await settlePreview()
    assert.equal(h.writes(), 1)
    assert.deepEqual(h.model(), { ...before, cover: '/current.png' })
  } finally { h.destroy(); selection.resolve(null); upload.resolve(null) }
})

test('Embed cover source cannot publish or start further work after its runtime retires', async () => {
  const pending = deferred(), requests = []
  const h = mount({ config: { actions: [{ label: 'Library', handler({ signal }) {
    requests.push(signal)
    return pending.promise
  } }] } })
  try {
    const before = structuredClone(h.model())
    selectLibraryCover(h)
    assert.equal(requests.length, 1)
    h.retireRuntime()
    let reads = 0
    pending.resolve({ get url() { reads++; return '/retired.png' } })
    await settlePreview()
    assert.equal(reads, 0)
    assert.equal(h.writes(), 0)
    assert.deepEqual(h.model(), before)
    selectLibraryCover(h)
    await settlePreview()
    assert.equal(requests.length, 1, 'a retired runtime must not invoke a new source')
    assert.equal(h.writes(), 0)
  } finally { h.destroy(); pending.resolve(null) }
})

function localCoverOwner(onCreate = () => {}) {
  const allocations = [], released = []
  const owner = {
    createObjectURL(file) {
      const url = 'blob:embed-local-' + (allocations.length + 1)
      allocations.push({ url, file })
      onCreate(file, url)
      return url
    },
    revokeObjectURL(url) { released.push(url) },
  }
  return { owner, allocations, released }
}

for (const handoff of [false, true]) {
  test('Embed local cover ' + (handoff ? 'transfers its accepted resource to the host' : 'retains its accepted resource until runtime destruction'), async () => {
    const urls = localCoverOwner(), adopted = []
    const h = mount({
      urlOwner: urls.owner,
      adoptObjectURL: handoff ? (url, owner) => adopted.push({ url, owner }) : undefined,
    })
    try {
      const before = structuredClone(h.model())
      const file = coverFile('local')
      const picker = openCoverPicker(h)
      completeCoverPicker(picker, file)
      await settlePreview()
      assert.equal(picker.parentNode, null)
      assert.equal(urls.allocations.length, 1)
      const [{ url }] = urls.allocations
      assert.equal(urls.allocations[0].file, file)
      assert.deepEqual(h.model(), { ...before, cover: url })
      assert.equal(h.instance.element.querySelector('.oe-embed__preview')?.getAttribute('src'), url)
      assert.equal(h.writes(), 1)
      assert.equal(h.tasks.length, 1)
      assert.equal(h.tasks[0].signal.aborted, false)
      assert.equal(h.tasks[0].commit(() => { throw new Error('completed upload was reused') }), false)
      assert.deepEqual(urls.released, [])
      assert.deepEqual(adopted.map(item => item.url), handoff ? [url] : [])
      h.destroy()
      h.destroy()
      assert.deepEqual(urls.released, handoff ? [] : [url])
      if (handoff) {
        assert.equal(adopted[0].owner, urls.owner)
        adopted[0].owner.revokeObjectURL(url)
      }
      assert.deepEqual(urls.released, [url])
    } finally { h.destroy() }
  })
}

test('Embed releases a rejected local cover and hands off only a subsequent accepted file', async () => {
  const urls = localCoverOwner(), adopted = []
  const h = mount({ urlOwner: urls.owner, adoptObjectURL: (url, owner) => adopted.push({ url, owner }) })
  try {
    const before = structuredClone(h.model())
    const first = coverFile('rejected'), next = coverFile('accepted')
    h.rejectNextCommit()
    completeCoverPicker(openCoverPicker(h), first)
    await settlePreview()
    assert.equal(urls.allocations.length, 1)
    assert.equal(urls.allocations[0].file, first)
    assert.deepEqual(urls.released, ['blob:embed-local-1'])
    assert.deepEqual(adopted, [])
    assert.deepEqual(h.model(), before)
    assert.equal(h.writes(), 0)
    assert.equal(h.tasks[0].signal.aborted, true)
    assert.equal(h.tasks[0].commit(() => { throw new Error('rejected task was reused') }), false)
    completeCoverPicker(openCoverPicker(h), next)
    await settlePreview()
    assert.equal(urls.allocations.length, 2)
    assert.equal(urls.allocations[1].file, next)
    assert.deepEqual(h.model(), { ...before, cover: 'blob:embed-local-2' })
    assert.equal(h.writes(), 1)
    assert.equal(adopted.length, 1)
    assert.equal(adopted[0].url, 'blob:embed-local-2')
    assert.equal(adopted[0].owner, urls.owner)
    h.destroy()
    assert.deepEqual(urls.released, ['blob:embed-local-1'])
    adopted[0].owner.revokeObjectURL(adopted[0].url)
    assert.deepEqual(urls.released, ['blob:embed-local-1', 'blob:embed-local-2'])
  } finally { h.destroy() }
})

test('Embed revokes a local URL allocated while its video is replaced and accepts a fresh selection', async () => {
  const retired = coverFile('retired'), current = coverFile('current')
  let h, replacement
  const urls = localCoverOwner(file => {
    if (file === retired) h.external(replacement)
  })
  const adopted = []
  h = mount({ urlOwner: urls.owner, adoptObjectURL: (url, owner) => adopted.push({ url, owner }) })
  try {
    replacement = { ...h.model(), videoId: 'abcdefghijk', title: 'Replacement' }
    completeCoverPicker(openCoverPicker(h), retired)
    await settlePreview()
    assert.equal(urls.allocations.length, 1)
    assert.equal(urls.allocations[0].file, retired)
    assert.equal(h.tasks[0].signal.aborted, true)
    assert.deepEqual(urls.released, ['blob:embed-local-1'])
    assert.deepEqual(adopted, [])
    assert.deepEqual(h.model(), replacement)
    assert.equal(h.writes(), 0)
    completeCoverPicker(openCoverPicker(h), current)
    await settlePreview()
    assert.equal(urls.allocations[1].file, current)
    assert.equal(h.writes(), 1)
    assert.deepEqual(h.model(), { ...replacement, cover: 'blob:embed-local-2' })
    assert.equal(adopted.length, 1)
    assert.equal(adopted[0].url, 'blob:embed-local-2')
    assert.equal(adopted[0].owner, urls.owner)
    h.destroy()
    assert.deepEqual(urls.released, ['blob:embed-local-1'])
    adopted[0].owner.revokeObjectURL(adopted[0].url)
    assert.deepEqual(urls.released, ['blob:embed-local-1', 'blob:embed-local-2'])
  } finally { h.destroy() }
})

test('Embed cancels a new cover reservation if aborting its predecessor retires the runtime', async () => {
  const pending = deferred(), requests = [], urls = localCoverOwner()
  let h
  h = mount({ urlOwner: urls.owner, config: { actions: [{ label: 'Library', handler({ signal }) {
    requests.push(signal)
    signal.addEventListener('abort', () => h.retireRuntime(), { once: true })
    return pending.promise
  } }] } })
  try {
    const before = structuredClone(h.model())
    selectLibraryCover(h)
    assert.equal(requests.length, 1)
    assert.equal(h.tasks[0].signal, requests[0])
    assert.equal(requests[0].aborted, false)
    completeCoverPicker(openCoverPicker(h), coverFile('not-started'))
    assert.equal(h.tasks.length, 2, 'the replacement must reserve its task before canceling the predecessor')
    assert.equal(requests[0].aborted, true)
    assert.equal(h.tasks[1].signal.aborted, true, 'an abandoned reservation retained task authority')
    assert.equal(h.tasks[1].commit(() => { throw new Error('retired reservation committed') }), false)
    assert.deepEqual(urls.allocations, [])
    pending.resolve({ url: '/retired.png' })
    await settlePreview()
    assert.deepEqual(h.model(), before)
    assert.equal(h.writes(), 0)
  } finally { h.destroy(); pending.resolve(null) }
})

for (const [service, videoId, provider, expected] of [
  ['youtube', 'dQw4w9WgXcQ', { title: 'Source title' }, ['Source title', '']],
  ['vimeo', '12345', { title: '  Source title  ', duration: 74 }, ['Source title', '1:14']],
  ['vimeo', '12345', { duration: 3602 }, ['', '1:00:02']],
  ['vimeo', '12345', { title: 42, duration: -1 }, ['', '']],
]) test('Embed shows available ' + service + ' defaults without authoring ' + JSON.stringify(expected), async () => {
  const calls = []
  const h = mount({
    config: { resolvePreview: undefined },
    initial: { service, videoId, cover: '/chosen.jpg' },
    async fetch(url) { calls.push(url); return { ok: true, json: async () => provider } },
  })
  try {
    await settlePreview()
    assert.equal(calls.length, 1)
    assert.equal(new URL(calls[0]).hostname, service === 'youtube' ? 'www.youtube.com' : 'vimeo.com')
    const root = h.instance.element
    assert.deepEqual(['title', 'duration'].map(k => root.querySelector('.oe-embed__' + k)?.textContent ?? ''), expected)
    assert.deepEqual(root.querySelectorAll('input').filter(el => el.dataset.setting).map(el => el.value), expected)
    assert.equal(root.querySelector('.oe-embed__preview').getAttribute('src'), '/chosen.jpg')
    assert.equal(h.model().title, '')
    assert.equal(h.model().duration, '')
    assert.equal(h.writes(), 0)
    assert.equal(h.pendingTimers(), 0)
  } finally { h.destroy() }
})

test('Embed YouTube duration uses the configured resolver, keeping authored titles and live input', async () => {
  const reply = deferred()
  let request
  const h = mount({
    config: { resolvePreview: undefined, resolveYouTubePreview(value) { request = value; return reply.promise } },
    initial: { title: 'Author title' },
  })
  try {
    const root = h.instance.element
    const duration = root.querySelectorAll('input').find(el => el.dataset.setting === 'duration')
    duration.focus()
    duration.value = '2:'
    assert.equal(request.service, 'youtube')
    assert.equal(request.videoId, 'dQw4w9WgXcQ')
    reply.resolve({ title: 'Provider', duration: '3:07' })
    await settlePreview()
    assert.equal(root.querySelector('.oe-embed__title').textContent, 'Author title')
    assert.equal(root.querySelector('.oe-embed__duration').textContent, '3:07')
    assert.equal(duration.value, '2:')
    assert.equal(h.writes(), 0)
  } finally { h.destroy() }
})

test('Embed source replacement discards stale defaults and keeps the new video editable', async () => {
  const replies = []
  const h = mount({
    config: { resolvePreview: undefined },
    fetch(url, { signal }) {
      const job = deferred()
      replies.push({ url, job, signal })
      return job.promise
    },
  })
  try {
    h.external({ ...h.model(), service: 'vimeo', videoId: '12345' })
    assert.equal(replies[0].signal.aborted, true)
    replies[1].job.resolve({ ok: true, json: async () => ({ title: 'Fresh', duration: 11 }) })
    replies[0].job.resolve({ ok: true, json: async () => ({ title: 'Old', duration: 12345 }) })
    await settlePreview()
    const root = h.instance.element
    assert.equal(root.querySelector('.oe-embed__title').textContent, 'Fresh')
    assert.equal(root.querySelector('.oe-embed__duration').textContent, '0:11')
    const title = root.querySelectorAll('input').find(el => el.dataset.setting === 'title')
    title.value = 'My video'
    title.dispatch('change')
    assert.equal(h.model().title, 'My video')
    assert.equal(h.model().duration, '')
    assert.equal(h.writes(), 1)
  } finally { h.destroy() }
})

test('Embed renderer fills an empty field and preserves the published value and bundled aliases', async () => {
  const h = mount()
  const pending = deferred()
  const renderer = createEmbedRenderer('article', {}, { resolvePreview: () => pending.promise })
  const data = { ...h.model(), service: 'vimeo', videoId: '12345', duration: '3:05' }
  const figure = renderer.render({ data }, () => null, { ownerDocument: h.ownerDocument })
  try {
    figure.querySelector('.article-embed__player').classList.add('editor-embed__player')
    pending.resolve({ title: 'Source title', duration: 123, thumbnailUrl: '/preview.jpg' })
    await settlePreview()
    assert.equal(figure.querySelector('.article-embed__title').textContent, 'Source title')
    assert.equal(figure.querySelector('.editor-embed__title').textContent, 'Source title')
    assert.equal(figure.querySelector('.editor-embed__preview').getAttribute('src'), '/preview.jpg')
    assert.equal(figure.querySelector('.article-embed__duration').textContent, '3:05')
    assert.equal(figure.querySelectorAll('.article-embed__duration').length, 1)
    assert.equal(data.title, '')
    assert.equal(h.pendingTimers(), 0)
  } finally { renderer.destroy(figure); h.destroy() }
})

test('Embed renderer aborts on removal and ignores a late YouTube title', async () => {
  const h = mount()
  const pending = deferred()
  let signal
  const renderer = createEmbedRenderer('editor', {}, {
    resolveYouTubePreview(request) { signal = request.signal; return pending.promise },
  })
  const figure = renderer.render({ data: h.model() }, () => null, { ownerDocument: h.ownerDocument })
  try {
    assert.equal(signal.aborted, false)
    renderer.destroy(figure)
    assert.equal(signal.aborted, true)
    assert.equal(h.pendingTimers(), 0)
    pending.resolve({ title: 'Late', duration: '12:03' })
    await settlePreview()
    assert.equal(figure.querySelector('.editor-embed__title'), null)
    assert.equal(figure.querySelector('.editor-embed__duration'), null)
  } finally { renderer.destroy(figure); h.destroy() }
})

test('Embed renderer skips metadata requests when disabled, even with custom lookup', () => {
  const h = mount()
  let requests = 0
  const renderer = createEmbedRenderer('editor', {}, {
    resolvePreview: false,
    async resolveYouTubePreview() { requests++; return { title: 'Should not load' } },
  })
  const figure = renderer.render({ data: h.model() }, () => null, { ownerDocument: h.ownerDocument })
  try {
    assert.equal(requests, 0)
    assert.equal(h.pendingTimers(), 0)
    assert.ok(figure.querySelector('.editor-embed__play-btn'))
  } finally { renderer.destroy(figure); h.destroy() }
})

test('Embed rejects a late library result after the host replaces the cover of the same video', async () => {
  const first = deferred(), next = deferred(), signals = []
  const h = mount({ config: { actions: [{ label: 'Library', handler({ signal }) {
    signals.push(signal)
    return signals.length === 1 ? first.promise : next.promise
  } }] } })
  try {
    selectLibraryCover(h)
    const replacement = { ...h.model(), cover: '/host.png' }
    h.external(replacement)
    first.resolve({ url: '/obsolete.png' })
    await settlePreview()
    assert.deepEqual(h.model(), replacement)
    assert.equal(signals[0].aborted, true)

    selectLibraryCover(h)
    h.external({ ...replacement, title: 'Updated title' })
    next.resolve({ url: '/fresh.png' })
    await settlePreview()
    assert.deepEqual(h.model(), { ...replacement, title: 'Updated title', cover: '/fresh.png' })
    assert.equal(signals[1].aborted, false)
  } finally { h.destroy(); first.resolve(null); next.resolve(null) }
})

test('Embed closes a pending cover URL dialog when the video is replaced and accepts a fresh URL', async () => {
  const h = mount()
  try {
    const root = h.instance.element
    const click = label => root.querySelectorAll('button').find(button => button.textContent === label).click()
    const open = async () => {
      click('Cover')
      click('URL')
      await Promise.resolve()
      return root.querySelector('.oe-source-editor__panel')
    }
    const form = await open()
    form.querySelector('input').value = 'https://example.com/old.png'
    const replacement = { ...h.model(), videoId: 'abcdefghijk' }
    h.external(replacement)
    form.dispatch('submit')
    assert.deepEqual(h.model(), replacement)
    const next = await open()
    next.querySelector('input').value = 'https://example.com/new.png'
    next.dispatch('submit')
    assert.equal(h.model().cover, 'https://example.com/new.png')
  } finally { h.destroy() }
})
