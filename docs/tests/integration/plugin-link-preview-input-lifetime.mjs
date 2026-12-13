import test from 'node:test'
import assert from 'node:assert/strict'
import { setImmediate as settle } from 'node:timers/promises'
import { createLinkPreviewPlugin } from '@shelamkoff/rector-plugin-link-preview'
import { InstanceScope } from '../../../core/InstanceScope.js'

// A small signal-aware owning-DOM fixture. These tests exercise the actual
// plugin instance / public update path, not browser layout or URL sanitation.
class FakeElement {
  constructor(tagName, ownerDocument) {
    this.tagName = tagName.toUpperCase()
    this.ownerDocument = ownerDocument
    this.parentNode = null
    this.children = []
    this.className = ''
    this.dataset = {}
    this.attributes = new Map()
    this.style = {}
    this.listeners = new Map()
    this.value = ''
    this._text = ''
    this._html = ''
    this.hidden = false
    const element = this
    this.classList = {
      contains(name) { return element.className.split(/\s+/).includes(name) },
      add(name) { if (!this.contains(name)) element.className += ' ' + name },
      remove(name) {
        element.className = element.className.split(/\s+/).filter(part => part !== name).join(' ')
      },
      toggle(name, force) {
        const value = force ?? !this.contains(name)
        if (value) this.add(name)
        else this.remove(name)
        return value
      },
    }
  }
  get textContent() { return this._text + this.children.map(child => child.textContent).join('') }
  set textContent(value) { this.replaceChildren(); this._text = String(value); this._html = String(value) }
  get innerHTML() { return this._html || this.children.map(child => child.innerHTML).join('') }
  set innerHTML(value) { this.replaceChildren(); this._html = String(value); this._text = String(value) }
  setAttribute(key, value) { this.attributes.set(key, String(value)) }
  getAttribute(key) { return this.attributes.get(key) ?? null }
  removeAttribute(key) { this.attributes.delete(key) }
  append(...children) { for (const child of children) this.appendChild(child) }
  appendChild(child) {
    if (typeof child === 'string') child = this.ownerDocument.createTextNode(child)
    child.remove()
    child.parentNode = this
    this.children.push(child)
    return child
  }
  replaceChildren(...children) {
    if (this.contains(this.ownerDocument.activeElement)
        && this.ownerDocument.activeElement !== this) this.ownerDocument.activeElement = null
    for (const child of this.children) child.parentNode = null
    this.children = []
    this._html = ''
    this._text = ''
    this.append(...children)
  }
  remove() {
    if (!this.parentNode) return
    const siblings = this.parentNode.children
    const index = siblings.indexOf(this)
    if (index >= 0) siblings.splice(index, 1)
    this.parentNode = null
  }
  contains(target) {
    return target === this || this.children.some(child => child.contains(target))
  }
  addEventListener(type, callback, options = {}) {
    if (options.signal?.aborted) return
    const callbacks = this.listeners.get(type) ?? []
    callbacks.push(callback)
    this.listeners.set(type, callbacks)
    options.signal?.addEventListener('abort', () => {
      const index = callbacks.indexOf(callback)
      if (index >= 0) callbacks.splice(index, 1)
    }, { once: true })
  }
  dispatch(type, details = {}) {
    const event = {
      type, target: this,
      stopPropagation() {},
      preventDefault() { this.defaultPrevented = true },
      key: type === 'keydown' ? 'Enter' : undefined,
      ...details,
    }
    for (const callback of [...(this.listeners.get(type) ?? [])]) callback(event)
  }
  focus() { this.ownerDocument.activeElement = this }
  querySelector(selector) {
    if (!selector.startsWith('.')) return null
    const classname = selector.slice(1)
    const find = node => {
      for (const child of node.children) {
        if (child.className.split(/\s+/).includes(classname)) return child
        const nested = find(child)
        if (nested) return nested
      }
      return null
    }
    return find(this)
  }
}

function mount(config = {}, initialOverrides = {}, options = {}) {
  let nextTimer = 1
  const timers = new Map()
  const ownerDocument = {
    activeElement: null,
    defaultView: {
      AbortController,
      addEventListener() {},
      setTimeout(callback) { const id = nextTimer++; timers.set(id, callback); return id },
      clearTimeout(id) { timers.delete(id) },
    },
    createElement(tag) { return new FakeElement(tag, ownerDocument) },
    createTextNode(text) {
      const node = new FakeElement('#text', ownerDocument)
      node.textContent = text
      return node
    },
    addEventListener() {},
    removeEventListener() {},
  }
  const owner = new AbortController()
  const definition = createLinkPreviewPlugin({ ...config, injectStyles: false })
  let failNextRead = false
  const scope = new InstanceScope({ generation: 1 })
  scope.configure({ signal: owner.signal })
  const tasks = []
  const taskSignals = []
  const taskCommitOptions = []
  let canonical = {
    ...definition.schema.createDefault(),
    url: 'https://example.com/Alpha',
    title: 'Alpha',
    domain: 'example.com',
    template: 'horizontal',
    ...initialOverrides,
  }
  let instance
  const authority = scope.createAuthority({
    prepareValue: operation => operation(),
    readData: () => {
      if (failNextRead) {
        failNextRead = false
        throw new Error('revoked during task acquisition')
      }
      return canonical
    },
    updateData(producer, _options, assertCurrent) {
      const next = definition.schema.encode(producer(canonical)).data
      assertCurrent?.()
      canonical = next
      instance.update(canonical)
    },
  })
  const runtime = definition.setup({ t: (_key, fallback) => fallback })
  const context = {
    ...authority,
    ownerDocument, signal: owner.signal,
    restoring: options.restoring === true,
    beginTask() {
      const task = authority.beginTask()
      tasks.push(task)
      taskSignals.push(task.signal)
      return {
        ...task,
        commit(producer, options) {
          taskCommitOptions.push(options)
          return task.commit(producer, options)
        },
      }
    },
  }
  instance = runtime.create(canonical, context)
  const input = instance.editableFields().find(field => field.key === 'url').element
  return {
    instance, input, ownerDocument,
    failNextRead() { failNextRead = true },
    tasks: () => tasks,
    taskSignals: () => taskSignals,
    taskCommitOptions: () => taskCommitOptions,
    model: () => canonical,
    timerIds: () => [...timers.keys()],
    flushTimers() {
      const callbacks = [...timers.values()]
      timers.clear()
      for (const callback of callbacks) callback()
    },
    nativeCommit(next) { canonical = structuredClone(next) },
    external(next) { canonical = structuredClone(next); instance.update(canonical) },
    retireRuntime() { runtime.destroy() },
    destroy() { instance.destroy(); owner.abort(); runtime.destroy() },
  }
}

test('LinkPreview preserves an unfinished URL and its original debounce across template updates', () => {
  const h = mount()
  try {
    const draft = 'https://vimeo.com/123456'
    h.input.focus()
    h.input.value = draft
    h.input.dispatch('input')
    assert.equal(h.timerIds().length, 1)
    const timerId = h.timerIds()[0]

    h.external({ ...h.model(), template: 'compact', description: 'Host supplied' })
    assert.equal(h.input.value, draft, 'unrelated template change erased a pending URL')
    assert.equal(h.ownerDocument.activeElement, h.input)
    assert.deepEqual(h.timerIds(), [timerId],
      'unrelated updates must not restart or cancel the pending URL deadline')
    assert.equal(h.instance.element.querySelector('.oe-lp__card')?.className,
      'oe-lp__card oe-lp__card--compact')

    h.flushTimers()
    assert.equal(h.model().url, draft)
    assert.equal(h.model().template, 'compact')
    assert.equal(h.model().domain, 'vimeo.com')
    assert.equal(h.timerIds().length, 0)
  } finally { h.destroy() }
})

test('LinkPreview keeps the latest saved URL while typing a partial replacement before the preview refreshes', () => {
  const h = mount()
  try {
    h.input.focus()
    h.input.value = 'https://next.example/story'
    h.input.dispatch('input')
    h.nativeCommit(h.instance.read())
    assert.equal(h.model().url, 'https://next.example/story')
    assert.equal(h.model().title, '')

    h.input.value = 'https://'
    h.input.dispatch('input')
    assert.deepEqual(h.instance.read(), h.model(), 'a partial edit resurrected the previous card')
    h.flushTimers()
    assert.equal(h.input.value, 'https://')
    assert.equal(h.instance.element.querySelector('.oe-lp__card').getAttribute('href'), h.model().url)
  } finally { h.destroy() }
})

test('LinkPreview preserves a native-committed URL when later metadata is updated', () => {
  const h = mount()
  try {
    const draft = 'https://vimeo.com/123456'
    h.input.focus()
    h.input.value = draft
    h.input.dispatch('input')
    const timerId = h.timerIds()[0]
    h.nativeCommit({ ...h.model(), url: draft, domain: 'vimeo.com' })

    h.external({ ...h.model(), title: 'New title from host' })
    assert.equal(h.input.value, draft,
      'host update forgot a native URL already committed without source reprojection')
    assert.equal(h.ownerDocument.activeElement, h.input)
    assert.deepEqual(h.timerIds(), [timerId])
  } finally { h.destroy() }
})

test('LinkPreview rejects stale URL drafts when host replaces the canonical source', () => {
  const h = mount()
  try {
    h.input.focus()
    h.input.value = 'https://vimeo.com/123456'
    h.input.dispatch('input')
    assert.equal(h.timerIds().length, 1)

    h.external({ ...h.model(), url: 'https://example.org/new', title: 'Replacement' })
    assert.equal(h.input.value, 'https://example.org/new')
    assert.deepEqual(h.timerIds(), [],
      'late URL debounce could overwrite a newer canonical source')
    h.flushTimers()
    assert.equal(h.model().url, 'https://example.org/new')
  } finally { h.destroy() }
})

test('LinkPreview read-only transition revokes a pending URL draft', () => {
  const h = mount()
  try {
    h.input.focus()
    h.input.value = 'https://vimeo.com/123456'
    h.input.dispatch('input')
    assert.equal(h.timerIds().length, 1)

    h.instance.setReadOnly(true)
    assert.equal(h.input.value, h.model().url)
    assert.equal(h.input.readOnly, true)
    assert.deepEqual(h.timerIds(), [])
    h.flushTimers()
    assert.equal(h.model().url, 'https://example.com/Alpha')
  } finally { h.destroy() }
})

test('LinkPreview late metadata cannot overwrite a newer host title for the same URL', async () => {
  let finish
  const h = mount({
    fetchMeta: () => new Promise(resolve => { finish = resolve }),
  })
  try {
    h.input.value = 'https://vimeo.com/123456'
    h.input.dispatch('keydown')
    assert.equal(typeof finish, 'function')
    assert.equal(h.model().url, 'https://vimeo.com/123456')

    h.external({ ...h.model(), title: 'Host-authored title' })
    finish({ title: 'Stale fetched title', description: 'Fetched description' })
    await settle()

    assert.equal(h.model().title, 'Host-authored title',
      'late metadata silently overwrote a more recent host-authored title')
    assert.equal(h.model().description, 'Fetched description',
      'an untouched description should still benefit from metadata resolution')
  } finally { h.destroy() }
})

test('LinkPreview cancels an obsolete metadata request after host replaces its URL', async () => {
  let finish
  let pendingSignal
  const h = mount({
    fetchMeta: (_url, { signal }) => {
      pendingSignal = signal
      return new Promise(resolve => { finish = resolve })
    },
  })
  try {
    h.input.value = 'https://vimeo.com/123456'
    h.input.dispatch('keydown')
    assert.equal(pendingSignal.aborted, false)
    h.external({ ...h.model(), url: 'https://example.org/new', title: 'Host replacement' })
    assert.equal(pendingSignal.aborted, true,
      'an obsolete metadata request retained authority after canonical source replacement')
    finish({ title: 'Old URL title' })
    await settle()
    assert.equal(h.model().url, 'https://example.org/new')
    assert.equal(h.model().title, 'Host replacement')
  } finally { h.destroy() }
})

test('LinkPreview retires a task if authority is revoked during metadata snapshot', async () => {
  const h = mount({ fetchMeta: async () => ({ title: 'Should not load' }) })
  try {
    h.failNextRead()
    h.input.value = 'https://vimeo.com/123456'
    h.input.dispatch('keydown')
    await Promise.resolve()
    assert.equal(h.taskSignals().length, 1)
    assert.equal(h.taskSignals()[0].aborted, true,
      'a failure reading the metadata baseline left an acquired DataTask alive')
  } finally { h.destroy() }
})

test('LinkPreview initial metadata microtask does not restart an already-submitted new URL', async () => {
  const requests = []
  const h = mount({
    fetchMeta: (url, { signal }) => {
      requests.push({ url, signal })
      return new Promise(() => {})
    },
  }, { title: '' })
  try {
    // Initial empty metadata queues an asynchronous attempt for the loaded URL.
    // Submit a different URL before that microtask has executed.
    h.input.value = 'https://vimeo.com/123456'
    h.input.dispatch('keydown')
    assert.deepEqual(requests.map(request => request.url), ['https://vimeo.com/123456'])

    await settle()
    assert.deepEqual(requests.map(request => request.url), ['https://vimeo.com/123456'],
      'outdated initial metadata microtask restarted the new URL request')
    assert.equal(requests[0].signal.aborted, false,
      'initial metadata microtask canceled a more recent user-initiated request')
  } finally { h.destroy() }
})

test('LinkPreview initial metadata loads once when the original URL is unchanged', async () => {
  const calls = []
  const h = mount({
    fetchMeta: async url => {
      calls.push(url)
      return { title: 'Loaded title', description: 'Loaded description' }
    },
  }, { title: '' })
  try {
    await settle()
    assert.deepEqual(calls, ['https://example.com/Alpha'])
    assert.equal(h.model().title, 'Loaded title')
    assert.equal(h.model().description, 'Loaded description')
  } finally { h.destroy() }
})

test('LinkPreview initial enrichment is skipped after the host supplies metadata', async () => {
  const calls = []
  const h = mount({
    fetchMeta: async url => {
      calls.push(url)
      return { title: 'Fetched late' }
    },
  }, { title: '' })
  try {
    h.external({ ...h.model(), title: 'Host-provided title' })
    await settle()
    assert.deepEqual(calls, [],
      'initial metadata request ignored the title supplied by host before its microtask')
    assert.equal(h.model().title, 'Host-provided title')
  } finally { h.destroy() }
})

test('LinkPreview restored history projection never restarts initial metadata enrichment', async () => {
  const requests = []
  const h = mount({
    fetchMeta: async url => {
      requests.push(url)
      return { title: 'Unexpected replay side effect' }
    },
  }, { title: '' }, { restoring: true })
  try {
    await settle()
    assert.deepEqual(requests, [],
      'history restoration started a fresh network metadata request')
    assert.equal(h.model().title, '')
    // A deliberate new submission remains available after history replay.
    h.input.value = 'https://vimeo.com/123456'
    h.input.dispatch('keydown')
    assert.deepEqual(requests, ['https://vimeo.com/123456'])
  } finally { h.destroy() }
})

test('LinkPreview does not submit transient IME text on Enter, change, or the debounce timer', () => {
  const h = mount()
  try {
    const before = structuredClone(h.model())
    h.input.focus()
    h.input.dispatch('compositionstart')
    h.input.value = 'https://vimeo.com/123456'
    h.input.dispatch('input', { isComposing: true })
    h.input.dispatch('keydown', { key: 'Enter', isComposing: true })
    h.input.dispatch('change')
    h.flushTimers()
    assert.deepEqual(h.model(), before,
      'a composition candidate must not become a canonical URL before compositionend')

    h.input.dispatch('compositionend')
    assert.equal(h.timerIds().length, 1,
      'final IME text needs a single deferred submission after compositionend')
    h.flushTimers()
    assert.equal(h.model().url, 'https://vimeo.com/123456')
    assert.equal(h.model().domain, 'vimeo.com')
    assert.deepEqual(h.timerIds(), [])
  } finally { h.destroy() }
})

test('LinkPreview cancels an old URL timer when IME composition begins', () => {
  const h = mount()
  try {
    h.input.focus()
    h.input.value = 'https://vimeo.com/123456'
    h.input.dispatch('input')
    assert.equal(h.timerIds().length, 1)

    h.input.dispatch('compositionstart')
    assert.deepEqual(h.timerIds(), [], 'pre-composition URL timer was not canceled')
    h.input.value = 'https://vimeo.com/765432'
    h.input.dispatch('input', { isComposing: true })
    assert.deepEqual(h.timerIds(), [])
    h.input.dispatch('compositionend')
    h.flushTimers()
    assert.equal(h.model().url, 'https://vimeo.com/765432',
      'the pre-composition timer overwrote finalized IME input')
  } finally { h.destroy() }
})

test('LinkPreview ignores composing input even when compositionstart was not observed', () => {
  const h = mount()
  try {
    h.input.focus()
    h.input.value = 'https://vimeo.com/123456'
    h.input.dispatch('input', { isComposing: true })
    assert.deepEqual(h.timerIds(), [])
    h.input.dispatch('input', { isComposing: false })
    assert.equal(h.timerIds().length, 1)
    h.flushTimers()
    assert.equal(h.model().url, 'https://vimeo.com/123456')
  } finally { h.destroy() }
})

test('LinkPreview late metadata cannot overwrite a host field after an ABA host edit', async () => {
  let finish
  const h = mount({
    fetchMeta: () => new Promise(resolve => { finish = resolve }),
  })
  try {
    h.input.value = 'https://vimeo.com/123456'
    h.input.dispatch('keydown')
    assert.equal(h.model().title, '')
    assert.equal(h.model().description, '')

    // Same-value comparison cannot observe this intervening host intent:
    // the description changes twice before async metadata resolves.
    h.external({ ...h.model(), description: 'Author description' })
    h.external({ ...h.model(), description: '' })
    finish({ title: 'Fetched title', description: 'Stale fetched description' })
    await settle()

    assert.equal(h.model().title, 'Fetched title',
      'an untouched title should still accept metadata')
    assert.equal(h.model().description, '',
      'ABA host metadata edit lost its authority to a stale fetch response')
  } finally { h.destroy() }
})

test('LinkPreview late metadata cannot overwrite a title restored to its request baseline', async () => {
  let finish
  const h = mount({
    fetchMeta: () => new Promise(resolve => { finish = resolve }),
  })
  try {
    h.input.value = 'https://vimeo.com/123456'
    h.input.dispatch('keydown')
    h.external({ ...h.model(), title: 'Temporary host title' })
    h.external({ ...h.model(), title: '' })

    finish({ title: 'Old fetched title', description: 'Fresh description' })
    await settle()
    assert.equal(h.model().title, '',
      'late metadata ignored host title changes that returned to the initial value')
    assert.equal(h.model().description, 'Fresh description')
  } finally { h.destroy() }
})

test('LinkPreview explicit URL submission requests one guarded history continuation', async () => {
  let finish
  const h = mount({
    fetchMeta: () => new Promise(resolve => { finish = resolve }),
  })
  try {
    h.input.value = 'https://vimeo.com/123456'
    h.input.dispatch('keydown')
    finish({ title: 'Resolved title' })
    await settle()
    assert.deepEqual(h.taskCommitOptions(), [{ mergeWithPreviousField: 'url' }])
    assert.equal(h.model().title, 'Resolved title')
  } finally { h.destroy() }
})

test('LinkPreview automatic initial metadata is not attached to unrelated history', async () => {
  const h = mount({
    fetchMeta: async () => ({ title: 'Automatic title' }),
  }, { title: '' })
  try {
    await settle()
    assert.equal(h.model().title, 'Automatic title')
    assert.deepEqual(h.taskCommitOptions(), [undefined],
      'initial automatic metadata must not ask to merge with prior authoring history')
  } finally { h.destroy() }
})

test('LinkPreview refresh preserves a newer metadata request started by an abort observer', async () => {
  const requests = []
  let h
  h = mount({
    fetchMeta(url, { signal }) {
      let resolve
      const promise = new Promise(finish => { resolve = finish })
      requests.push({ url, signal, resolve })
      if (requests.length === 1) {
        signal.addEventListener('abort', () => h.input.dispatch('keydown'), { once: true })
      }
      return promise
    },
  })
  try {
    h.input.focus()
    h.input.dispatch('keydown')
    assert.equal(requests.length, 1)

    h.input.dispatch('keydown')
    assert.deepEqual(requests.map(request => request.url), [h.model().url, h.model().url],
      'the superseded outer refresh started another request after its abort observer submitted a newer one')
    assert.equal(requests[0].signal.aborted, true)
    assert.equal(requests[1].signal.aborted, false)

    requests[0].resolve({ title: 'Obsolete title' })
    await settle()
    assert.equal(h.model().title, 'Alpha')

    requests[1].resolve({ title: 'Newest title', description: 'Newest description' })
    await settle()
    assert.equal(h.model().title, 'Newest title')
    assert.equal(h.model().description, 'Newest description')
  } finally { h.destroy() }
})

test('LinkPreview removes its URL before an obsolete metadata request can restart', () => {
  const requests = []
  let h
  h = mount({ fetchMeta(url, { signal }) {
    requests.push({ url, signal })
    if (requests.length === 1) signal.addEventListener('abort', () => h.input.dispatch('keydown'), { once: true })
    return new Promise(() => {})
  } })
  try {
    h.input.dispatch('keydown')
    assert.equal(requests.length, 1)
    h.instance.element.querySelector('.oe-lp__action-btn--danger').dispatch('click')
    assert.equal(h.model().url, '')
    assert.deepEqual(requests.map(request => request.signal.aborted), [true],
      'An abort observer submitted metadata for the removed URL')
  } finally { h.destroy() }
})

test('LinkPreview native change after Enter keeps the already pending metadata request', async () => {
  const requests = []
  const h = mount({ fetchMeta: (url, { signal }) => {
    requests.push({ url, signal })
    return new Promise(() => {})
  } })
  try {
    h.input.focus()
    h.input.value = 'https://next.example/article'
    h.input.dispatch('input')
    h.nativeCommit({ ...h.model(), url: h.input.value, title: '', domain: 'next.example' })
    h.input.dispatch('keydown')
    assert.equal(requests.length, 1)
    h.ownerDocument.activeElement = null
    h.input.dispatch('change')
    await settle()
    assert.equal(requests.length, 1, 'blur submitted the URL already accepted by Enter again')
    assert.equal(requests[0].signal.aborted, false, 'unrelated focus revoked valid metadata work')
  } finally { h.destroy() }
})

test('LinkPreview pending native change cannot start metadata after immediate disposal', async () => {
  const requests = []
  const h = mount({ fetchMeta: url => {
    requests.push(url)
    return new Promise(() => {})
  } })
  h.input.focus()
  h.input.value = 'https://next.example/article'
  h.input.dispatch('input')
  h.nativeCommit({ ...h.model(), url: h.input.value, title: '', domain: 'next.example' })
  h.input.dispatch('change')
  h.destroy()
  await settle()
  assert.deepEqual(requests, [], 'a discarded control started an application request')
})

test('LinkPreview native change without Enter still submits once and completes its debounce', async () => {
  const requests = []
  const h = mount({ fetchMeta: url => {
    requests.push(url)
    return new Promise(() => {})
  } })
  try {
    h.input.focus()
    h.input.value = 'https://next.example/article'
    h.input.dispatch('input')
    h.nativeCommit({ ...h.model(), url: h.input.value, title: '', domain: 'next.example' })
    h.ownerDocument.activeElement = null
    h.input.dispatch('change')
    await settle()
    assert.deepEqual(requests, ['https://next.example/article'])
    assert.deepEqual(h.timerIds(), [])
  } finally { h.destroy() }
})

test('LinkPreview keeps the accepted address pending when the template changes during blur', async () => {
  const h = mount({ fetchMeta: async () => ({ title: 'Published article' }) })
  try {
    h.input.focus()
    h.input.value = 'https://next.example/article'
    h.input.dispatch('input')
    h.nativeCommit(h.instance.read())
    h.ownerDocument.activeElement = null
    h.input.dispatch('change')
    h.external({ ...h.model(), template: 'compact' })
    await settle()
    h.flushTimers()
    await settle()

    assert.equal(h.model().url, 'https://next.example/article')
    assert.equal(h.model().template, 'compact')
    assert.equal(h.model().title, 'Published article')
  } finally { h.destroy() }
})

test('LinkPreview mode round trip revokes a queued native change', async () => {
  const requests = []
  const h = mount({ fetchMeta: url => {
    requests.push(url)
    return new Promise(() => {})
  } })
  try {
    h.input.focus()
    h.input.value = 'https://next.example/article'
    h.input.dispatch('input')
    h.nativeCommit({ ...h.model(), url: h.input.value, title: '', domain: 'next.example' })
    h.input.dispatch('change')
    h.instance.setReadOnly(true)
    h.instance.setReadOnly(false)
    await settle()
    assert.deepEqual(requests, [], 'an old change resumed after its mode was retired')
  } finally { h.destroy() }
})

test('LinkPreview card activation follows the current editor mode', () => {
  const h = mount()
  try {
    const card = h.instance.element.querySelector('.oe-lp__card')
    const before = structuredClone(h.model())
    for (const readOnly of [false, true, false]) {
      h.instance.setReadOnly(readOnly)
      for (const [type, button, ctrlKey] of [['click', 0, false], ['click', 0, true], ['auxclick', 1, false]]) {
        let prevented = false
        card.dispatch(type, { button, ctrlKey, preventDefault() { prevented = true } })
        assert.equal(prevented, !readOnly, `${type}/${button}/${ctrlKey}, readOnly=${readOnly}`)
        assert.deepEqual(h.model(), before)
      }
    }
  } finally { h.destroy() }
})

// The metadata provider is the public extension seam. Verify its complete
// result and the DataTask's lifetime, not the number of internal microtasks.
test('LinkPreview commits all metadata for the submitted URL and retires the completed task', async () => {
  const requests = []
  const h = mount({ async fetchMeta(url, { signal }) {
    requests.push({ url, signal })
    return { title: 'Article title', description: 'Article description', image: '/cover.jpg',
      favicon: '/icon.png', domain: 'Source publication' }
  } }, { description: 'Previous description', image: '/previous.jpg', favicon: '/previous.ico' })
  try {
    h.input.value = 'https://publication.example/article'
    h.input.dispatch('keydown')
    assert.deepEqual(h.model(), { url: 'https://publication.example/article', title: '', description: '',
      image: '', favicon: '', domain: 'publication.example', template: 'horizontal' })
    assert.equal(requests.length, 1)
    assert.equal(requests[0].url, 'https://publication.example/article')
    assert.equal(requests[0].signal, h.taskSignals()[0])
    assert.equal(requests[0].signal.aborted, false)
    await settle()
    assert.deepEqual(h.model(), { url: 'https://publication.example/article', title: 'Article title',
      description: 'Article description', image: '/cover.jpg', favicon: '/icon.png',
      domain: 'Source publication', template: 'horizontal' })
    assert.deepEqual(h.taskCommitOptions(), [{ mergeWithPreviousField: 'url' }])
    assert.equal(requests[0].signal.aborted, false, 'successful metadata completion must not abort')
    assert.equal(h.tasks()[0].commit(() => { throw new Error('completed task was reused') }), false)
  } finally { h.destroy() }
})

test('LinkPreview preserves newer media and domain metadata while accepting untouched text', async () => {
  let finish
  const h = mount({ fetchMeta: () => new Promise(resolve => { finish = resolve }) })
  try {
    h.input.value = 'https://publication.example/article'
    h.input.dispatch('keydown')
    h.external({ ...h.model(), image: '/host-cover.png', favicon: '/host-icon.png', domain: 'Host publication', template: 'compact' })
    finish({ title: 'Resolved title', description: 'Resolved description', image: '/old-cover.jpg',
      favicon: '/old-icon.png', domain: 'Old publication' })
    await settle()
    assert.deepEqual(h.model(), { url: 'https://publication.example/article', title: 'Resolved title',
      description: 'Resolved description', image: '/host-cover.png', favicon: '/host-icon.png',
      domain: 'Host publication', template: 'compact' })
    assert.deepEqual(h.taskCommitOptions(), [{ mergeWithPreviousField: 'url' }])
  } finally { h.destroy() }
})

test('LinkPreview preserves a submitted URL after a failed provider and accepts a deliberate retry', async t => {
  const failure = new Error('Metadata provider unavailable')
  const warnings = [], requests = []
  t.mock.method(console, 'warn', (...args) => warnings.push(args))
  const h = mount({ async fetchMeta(url, { signal }) {
    requests.push({ url, signal })
    if (requests.length === 1) throw failure
    return { title: 'Recovered', image: '/recovered.png' }
  } })
  try {
    h.input.value = 'https://publication.example/article'
    h.input.dispatch('keydown')
    const submitted = { url: 'https://publication.example/article', title: '', description: '', image: '',
      favicon: '', domain: 'publication.example', template: 'horizontal' }
    await settle()
    assert.deepEqual(h.model(), submitted)
    assert.deepEqual(h.taskCommitOptions(), [])
    assert.equal(requests.length, 1)
    assert.equal(requests[0].signal.aborted, true)
    assert.equal(warnings.length, 1)
    assert.equal(warnings[0][1], failure)
    h.input.dispatch('keydown')
    assert.equal(requests.length, 2)
    assert.equal(requests[1].url, submitted.url)
    assert.notEqual(requests[1].signal, requests[0].signal)
    assert.equal(requests[1].signal.aborted, false)
    await settle()
    assert.deepEqual(h.model(), { ...submitted, title: 'Recovered', image: '/recovered.png' })
    assert.equal(requests[1].signal.aborted, false)
    assert.equal(h.tasks()[1].commit(() => { throw new Error('completed task was reused') }), false)
    assert.equal(warnings.length, 1)
    assert.deepEqual(h.taskCommitOptions(), [{ mergeWithPreviousField: 'url' }])
  } finally { h.destroy() }
})

for (const retirement of ['read-only', 'destroy']) for (const outcome of ['fulfilled', 'rejected']) {
  test(`LinkPreview ${retirement} cancels pending metadata before a late ${outcome} result`, async t => {
    let resolve, reject, requestSignal
    const warnings = []
    t.mock.method(console, 'warn', (...args) => warnings.push(args))
    const h = mount({ fetchMeta(_url, { signal }) {
      requestSignal = signal
      return new Promise((yes, no) => { resolve = yes; reject = no })
    } })
    try {
      h.input.value = 'https://publication.example/article'
      h.input.dispatch('keydown')
      assert.equal(requestSignal.aborted, false)
      const before = structuredClone(h.model())
      if (retirement === 'read-only') h.instance.setReadOnly(true)
      else h.instance.destroy() // verify the plugin itself releases its task
      assert.equal(requestSignal.aborted, true)
      if (outcome === 'fulfilled') resolve({ title: 'Retired result', image: '/retired.png' })
      else reject(new Error('Retired rejection'))
      await settle()
      assert.deepEqual(h.model(), before)
      assert.deepEqual(h.taskCommitOptions(), [])
      assert.deepEqual(warnings, [])
    } finally { h.destroy() }
  })
}

const metadataKeys = ['title', 'description', 'image', 'favicon', 'domain']
const providerValues = { title: 'First title', description: 'First description',
  image: '/first.png', favicon: '/first.ico', domain: 'First publication' }

test('LinkPreview captures provider metadata once and commits the exact first values', async () => {
  let finish
  const reads = {}
  const h = mount({ fetchMeta: () => new Promise(resolve => { finish = resolve }) })
  try {
    h.input.value = 'https://publication.example/article'
    h.input.dispatch('keydown')
    const before = structuredClone(h.model())
    const response = {}
    for (const key of metadataKeys) Object.defineProperty(response, key, {
      get() {
        reads[key] = (reads[key] ?? 0) + 1
        return reads[key] === 1 ? providerValues[key] : key === 'image' || key === 'favicon' ? '/changed.png' : 'Changed value'
      },
    })
    finish(response)
    await settle()
    assert.deepEqual(reads, { title: 1, description: 1, image: 1, favicon: 1, domain: 1 })
    assert.deepEqual(h.model(), { ...before, ...providerValues })
    assert.deepEqual(h.taskCommitOptions(), [{ mergeWithPreviousField: 'url' }])
    assert.equal(h.tasks()[0].signal.aborted, false)
    assert.equal(h.tasks()[0].commit(() => { throw new Error('completed task was reused') }), false)
  } finally { h.destroy() }
})

test('LinkPreview does not read metadata already superseded by a host edit', async () => {
  let finish
  const reads = []
  const h = mount({ fetchMeta: () => new Promise(resolve => { finish = resolve }) })
  try {
    h.input.value = 'https://publication.example/article'
    h.input.dispatch('keydown')
    h.external({ ...h.model(), title: 'Host title', image: '/host.png' })
    const before = structuredClone(h.model())
    const response = {}
    for (const key of metadataKeys) Object.defineProperty(response, key, {
      get() { reads.push(key); return providerValues[key] },
    })
    finish(response)
    await settle()
    assert.deepEqual(reads.sort(), ['description', 'domain', 'favicon'])
    assert.deepEqual(h.model(), { ...before, description: providerValues.description,
      favicon: providerValues.favicon, domain: providerValues.domain })
    assert.deepEqual(h.taskCommitOptions(), [{ mergeWithPreviousField: 'url' }])
  } finally { h.destroy() }
})

for (const stage of ['title', 'description', 'image', 'favicon', 'domain']) {
  test('LinkPreview stops metadata capture after ' + stage + ' retires the request', async () => {
    let finish
    const reads = [], requests = []
    const h = mount({ fetchMeta(url, { signal }) {
      requests.push({ url, signal })
      return new Promise(resolve => { finish = resolve })
    } })
    try {
      h.input.value = 'https://publication.example/article'
      h.input.dispatch('keydown')
      const first = finish
      const replacement = { ...h.model(), url: 'https://replacement.example/article',
        domain: 'replacement.example', title: 'Replacement title' }
      const response = {}
      for (const key of metadataKeys) Object.defineProperty(response, key, {
        get() {
          reads.push(key)
          if (key === stage) h.external(replacement)
          return providerValues[key]
        },
      })
      first(response)
      await settle()
      assert.deepEqual(reads, metadataKeys.slice(0, metadataKeys.indexOf(stage) + 1))
      assert.equal(requests[0].signal.aborted, true)
      assert.deepEqual(h.model(), replacement)
      assert.deepEqual(h.taskCommitOptions(), [])
      h.input.dispatch('keydown')
      assert.equal(requests.length, 2)
      assert.equal(requests[1].url, replacement.url)
      assert.equal(requests[1].signal.aborted, false)
      finish({ title: 'Successor title' })
      await settle()
      assert.deepEqual(h.model(), { ...replacement, title: 'Successor title' })
      assert.deepEqual(h.taskCommitOptions(), [{ mergeWithPreviousField: 'url' }])
    } finally { h.destroy() }
  })
}

test('LinkPreview preserves host metadata edited during provider capture before the transaction', async () => {
  let finish
  const h = mount({ fetchMeta: () => new Promise(resolve => { finish = resolve }) })
  try {
    h.input.value = 'https://publication.example/article'
    h.input.dispatch('keydown')
    const before = structuredClone(h.model())
    finish({
      get title() { return 'Fetched title' },
      get description() {
        h.external({ ...h.model(), title: 'New host title', description: 'New host description' })
        return 'Stale description'
      },
      image: '/fetched.png',
    })
    await settle()
    assert.deepEqual(h.model(), { ...before, title: 'New host title',
      description: 'New host description', image: '/fetched.png' })
    assert.deepEqual(h.taskCommitOptions(), [{ mergeWithPreviousField: 'url' }])
  } finally { h.destroy() }
})

test('LinkPreview keeps the saved publication name when a refresh only updates the title', async () => {
  const h = mount({ fetchMeta: async () => ({ title: 'Updated article' }) }, { domain: 'Source publication' })
  try {
    const saved = structuredClone(h.model())
    h.input.focus()
    h.input.dispatch('keydown', { key: 'Enter' })
    await settle()
    assert.deepEqual(h.model(), { ...saved, title: 'Updated article' })
  } finally { h.destroy() }
})
