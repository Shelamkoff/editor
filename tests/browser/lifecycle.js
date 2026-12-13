import { waitForGallerySettings } from './gallery-settings-helpers.js'

function installLifecycleTracker() {
  const originalAdd = EventTarget.prototype.addEventListener
  const originalRemove = EventTarget.prototype.removeEventListener
  const listenerRecords = []

  const captureOf = options => typeof options === 'boolean' ? options : !!options?.capture
  const isGlobalTarget = target => target === window || target === document
  const releaseRecord = record => {
    record.active = false
    record.target = null
    record.listener = null
  }

  EventTarget.prototype.addEventListener = function (type, listener, options) {
    originalAdd.call(this, type, listener, options)
    if (!listener || !isGlobalTarget(this) || options?.signal?.aborted) return

    const capture = captureOf(options)
    const duplicate = listenerRecords.find(record => record.active
      && record.target === this
      && record.type === type
      && record.listener === listener
      && record.capture === capture)
    if (duplicate) return

    const record = { target: this, type, listener, capture, active: true }
    listenerRecords.push(record)
    if (typeof options === 'object' && options?.signal) {
      originalAdd.call(options.signal, 'abort', () => releaseRecord(record), { once: true })
    }
  }

  EventTarget.prototype.removeEventListener = function (type, listener, options) {
    originalRemove.call(this, type, listener, options)
    if (!listener || !isGlobalTarget(this)) return
    const capture = captureOf(options)
    const record = listenerRecords.find(candidate => candidate.active
      && candidate.target === this
      && candidate.type === type
      && candidate.listener === listener
      && candidate.capture === capture)
    if (record) releaseRecord(record)
  }

  const observerSets = new Map()
  const observerCallbacks = new Map()
  for (const name of ['MutationObserver', 'ResizeObserver', 'IntersectionObserver']) {
    const NativeObserver = window[name]
    const active = new Set()
    const callbacks = new WeakMap()
    observerSets.set(name, active)
    observerCallbacks.set(name, callbacks)
    if (!NativeObserver) continue

    window[name] = class TrackedObserver extends NativeObserver {
      constructor(...args) {
        super(...args)
        callbacks.set(this, args[0])
      }
      observe(...args) {
        active.add(this)
        return super.observe(...args)
      }
      disconnect() {
        active.delete(this)
        return super.disconnect()
      }
    }
  }

  const activeObjectUrls = new Set()
  const originalCreateObjectURL = URL.createObjectURL.bind(URL)
  const originalRevokeObjectURL = URL.revokeObjectURL.bind(URL)
  URL.createObjectURL = value => {
    const url = originalCreateObjectURL(value)
    activeObjectUrls.add(url)
    return url
  }
  URL.revokeObjectURL = url => {
    activeObjectUrls.delete(String(url))
    originalRevokeObjectURL(url)
  }

  return {
    snapshot() {
      return {
        globalListeners: listenerRecords.filter(record => record.active).length,
        mutationObservers: observerSets.get('MutationObserver').size,
        resizeObservers: observerSets.get('ResizeObserver').size,
        intersectionObservers: observerSets.get('IntersectionObserver').size,
        objectUrls: activeObjectUrls.size,
      }
    },
    activeGlobalListeners() {
      return listenerRecords
        .filter(record => record.active)
        .map(record => `${record.target === window ? 'window' : 'document'}:${record.type}`)
        .sort()
    },
    triggerObservers(name) {
      const callbacks = observerCallbacks.get(name)
      for (const observer of observerSets.get(name) || []) callbacks?.get(observer)?.([], observer)
    },
  }
}

function assert(condition, message) {
  if (!condition) throw new Error(message)
}

function assertSnapshot(actual, expected, tracker, label) {
  const keys = Object.keys(expected)
  const mismatch = keys.some(key => actual[key] !== expected[key])
  assert(
    !mismatch,
    `${label}: expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}; listeners=${JSON.stringify(tracker.activeGlobalListeners())}`,
  )
}

const tracker = installLifecycleTracker()
const heapSentinels = []

function trackHeap(label, value) {
  if (typeof WeakRef === 'function' && value && (typeof value === 'object' || typeof value === 'function')) {
    heapSentinels.push({ label, ref: new WeakRef(value) })
  }
}

window.__editorHeapReport = () => ({
  total: heapSentinels.length,
  alive: heapSentinels.filter(item => item.ref.deref() !== undefined).map(item => item.label),
})

const [
  { createEditor },
  plugins,
  { createColorSwatchPlugin },
  { createMentionPlugin },
  { createBoldTool },
  { EditorRenderer },
  { BLOCK_TYPES },
  { colorPickerStylesUrl },
] = await Promise.all([
  import('../../core/index.js'),
  import('../../plugins/index.js'),
  import('../../inline-plugins/color.js'),
  import('../../inline-plugins/mention/index.js'),
  import('../../inline-tools/bold.js'),
  import('../../renderer/index.js'),
  import('../../shared/blockTypes.js'),
  import('@shelamkoff/color-picker'),
])

const {
  createAttachesPlugin,
  createCarouselPlugin,
  createChecklistPlugin,
  createCodePlugin,
  createColumnsPlugin,
  createDelimiterPlugin,
  createEmbedPlugin,
  createGalleryPlugin,
  createHeadingPlugin,
  createImagePlugin,
  createLinkPreviewPlugin,
  createListPlugin,
  createParagraphPlugin,
  createPersonPlugin,
  createPollPlugin,
  createQuotePlugin,
  createRawPlugin,
  createSpoilerPlugin,
  createTablePlugin,
  createTogglePlugin,
  createWarningPlugin,
} = plugins

const pluginFactories = [
  createParagraphPlugin,
  createHeadingPlugin,
  createListPlugin,
  createQuotePlugin,
  createCodePlugin,
  createImagePlugin,
  createDelimiterPlugin,
  createTablePlugin,
  createChecklistPlugin,
  createWarningPlugin,
  createEmbedPlugin,
  createRawPlugin,
  createGalleryPlugin,
  createCarouselPlugin,
  createAttachesPlugin,
  createLinkPreviewPlugin,
  createTogglePlugin,
  createColumnsPlugin,
  createSpoilerPlugin,
  createPollPlugin,
  createPersonPlugin,
]

const pixel = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADElEQVR42mNk+M/wHwAF/gL+Av7lWQAAAABJRU5ErkJggg=='
const delay = milliseconds => new Promise(resolve => setTimeout(resolve, milliseconds))

function makeEditor(sandbox, definitions, data, options = {}) {
  const holder = document.createElement('section')
  sandbox.appendChild(holder)
  const editor = createEditor({
    holder,
    plugins: definitions,
    defaultBlock: options.defaultBlock,
    inlinePlugins: options.inlinePlugins ?? [],
    inlineTools: options.inlineTools ?? [],
    injectStyles: options.injectStyles ?? false,
    changeDebounceMs: 0,
    ...(data ? { data } : {}),
  })
  return { holder, editor }
}

const CURRENT_DATA_VERSION=Object.freeze({
  paragraph:2,heading:2,list:2,quote:1,code:1,image:1,delimiter:1,table:2,checklist:2,
  warning:1,embed:1,raw:1,gallery:2,carousel:1,attaches:2,linkPreview:1,toggle:1,
  columns:2,spoiler:1,poll:1,person:2,
})

function oneBlock(type, data, id = type) {
  const dataVersion=CURRENT_DATA_VERSION[type]
  if(!dataVersion)throw new Error(`Missing current dataVersion for ${type}`)
  return { version: '2.0.0', blocks: [{ id, type, dataVersion, data }] }
}

// Started only by heap-gate after the ordinary lifecycle matrix has settled.
// Public reads are detached copies, so the gate inspects actual heap objects
// carrying these author-data markers instead of WeakRefs to returned snapshots.
window.__editorHistoryHeap = (() => {
  const markerProperty = '__rectorHistoryHeapPayload'
  const payloadBytes = 32 * 1024
  const latestCase = 12
  let nonce = '', editor = null, holder = null, retainedPayload = null, retainedIterator = null

  function dataFor(index) {
    const marker = [nonce, index].join(':')
    const chunk = [marker, '|'].join('').padEnd(128, 'x')
    return {
      label: 'History state ' + index,
      payload: { [markerProperty]: marker, body: new Array(256).fill(chunk).join('') },
    }
  }

  function assertCurrent(index) {
    const output = editor.save()
    assert(holder.isConnected && holder.querySelector('.oe-editor'), 'heap proof requires a live mounted editor')
    assert(output.blocks.length === 1 && output.blocks[0].id === 'heap'
      && output.blocks[0].type === 'history-heap' && output.blocks[0].dataVersion === 1,
    'history replay changed the complete block identity')
    assert(JSON.stringify(output.blocks[0].data) === JSON.stringify(dataFor(index)),
      'history replay truncated or changed payload ' + index)
  }

  function verifyReplay(index) {
    assertCurrent(index)
    assert(editor.canUndo && !editor.canRedo, 'newest whole action must remain available')
    assert(editor.undo() === true, 'newest oversized action lost Undo')
    assertCurrent(index - 1)
    assert(!editor.canUndo && editor.canRedo && editor.undo() === false,
      'byte eviction must leave one complete action, below the count limit')
    assert(editor.redo() === true, 'moving the retained record to Redo must not evict it')
    assertCurrent(index)
    assert(editor.canUndo && !editor.canRedo && editor.redo() === false,
      'Redo changed the retained action count')
    return { currentCase: index, undoCase: index - 1, editorAlive: true }
  }

  function update(index) {
    editor.blocks.update('heap', () => ({ data: dataFor(index) }))
    assertCurrent(index)
  }

  return {
    start() {
      assert(!editor && !holder, 'history heap scenario already started')
      nonce = crypto.randomUUID()
      holder = document.createElement('section')
      document.querySelector('#sandbox').append(holder)
      const baseline = () => ({ label: 'Baseline without a measured payload', payload: null })
      const definition = {
        type: 'history-heap', label: { key: 'title', fallback: 'History heap' }, icon: '',
        schema: {
          currentVersion: 1, createDefault: baseline,
          decode(input) { return input },
          encode(data) { return { dataVersion: 1, data } },
        },
        setup() {
          return {
            create(initial) {
              let current = initial
              const element = document.createElement('div')
              element.textContent = current.label
              return {
                element,
                read() { return current },
                update(next) { current = next; element.textContent = next.label },
                editableFields() { return [] },
                setReadOnly() {},
                destroy() { current = null },
              }
            },
            destroy() {},
          }
        },
      }
      editor = createEditor({
        holder, plugins: [definition], defaultBlock: definition.type, injectStyles: false,
        historyMaxStack: 100, historyMaxBytes: 1, changeDebounceMs: 0,
        data: { version: '2.0.0', blocks: [{ id: 'heap', type: definition.type, dataVersion: 1, data: baseline() }] },
      })
      trackHeap('history-budget-editor', editor)
      trackHeap('history-budget-root', holder.querySelector('.oe-editor'))
      update(1)
      update(2)
      // The fixture intentionally retains one public copy. Its presence and
      // later disappearance are positive controls for actual object matching.
      retainedPayload = editor.blocks.get('heap').data.payload
      return { nonce, markerProperty, payloadBytes, latestCase, retainedCase: 2, ...verifyReplay(2) }
    },
    evict() {
      for (let index = 3; index <= latestCase; index++) update(index)
      assert(retainedPayload[markerProperty] === [nonce, 2].join(':')
        && retainedPayload.body.length === payloadBytes, 'retained payload control was lost')
      return verifyReplay(latestCase)
    },
    releaseControl() {
      retainedPayload = null
      return { released: true }
    },
    verify() { return verifyReplay(latestCase) },
    prepareIterator() {
      assert(!retainedIterator && editor, 'iterator heap scenario requires a live editor')
      editor.blocks.insert({ type: 'history-heap', data: dataFor(1) }, 1)
      const blocks = editor.save().blocks
      assert(blocks.length === 2 && blocks[1].data.payload[markerProperty] === [nonce, 1].join(':'),
        'iterator heap scenario did not create its unconsumed payload')
      retainedIterator = editor.blocks[Symbol.iterator]()
      assert(retainedIterator.next().value.id === 'heap', 'iterator failed to consume its initial record')
      return { retained: true }
    },
    releaseIterator() {
      const iterator = retainedIterator
      retainedIterator = null
      if (!iterator) return { released: false }
      if (editor) iterator.return()
      else {
        let retired = false
        try { iterator.next() } catch (error) { retired = /Editor is destroyed/.test(String(error)) }
        assert(retired, 'an unfinished iterator retained read authority after destruction')
      }
      return { released: true }
    },
    dispose() {
      const previousEditor = editor, previousHolder = holder
      editor = null
      holder = null
      retainedPayload = null
      try { previousEditor?.destroy() }
      finally { previousHolder?.remove() }
      return { disposed: true }
    },
  }
})()

async function run() {
  const sandbox = document.querySelector('#sandbox')
  const runtimeErrors = []
  window.addEventListener('error', event => runtimeErrors.push(event.error?.stack || event.message))
  window.addEventListener('unhandledrejection', event => runtimeErrors.push(event.reason?.stack || String(event.reason)))

  const baseline = tracker.snapshot()

  // A ready event listener is permitted to destroy the editor synchronously.
  // Its retained onReady callback must never observe a dead public handle.
  for (const destroyDuringReady of [false, true]) {
    const holder = document.createElement('section')
    sandbox.appendChild(holder)
    const order = []
    const editor = createEditor({
      holder,
      plugins: [createParagraphPlugin({ injectStyles: false })],
      injectStyles: false,
      onReady() { order.push('onReady') },
    })
    editor.on('editor:ready', () => {
      order.push('editor:ready')
      if (destroyDuringReady) editor.destroy()
    })
    editor.on('editor:ready', () => order.push('second:ready'))
    editor.on('editor:destroyed', () => order.push('editor:destroyed'))
    await Promise.resolve()
    assert(
      JSON.stringify(order) === JSON.stringify(
        destroyDuringReady ? ['editor:ready', 'editor:destroyed'] : ['editor:ready', 'second:ready', 'onReady']
      ),
      `ready notification crossed teardown boundary: ${JSON.stringify(order)}`,
    )
    if (!destroyDuringReady) editor.destroy()
    holder.remove()
    assertSnapshot(tracker.snapshot(), baseline, tracker, 'ready observer lifecycle retained resources')
  }

  for (let cycle = 0; cycle < 5; cycle++) {
    const definitions = pluginFactories.map(factory => factory({ injectStyles: false }))
    const blocks = definitions.map((definition, index) => ({
      id: `${definition.type}-${cycle}-${index}`,
      type: definition.type,
      dataVersion: definition.schema.currentVersion,
      data: definition.schema.createDefault(),
    }))
    const { holder, editor } = makeEditor(sandbox, definitions, { version: '2.0.0', blocks }, {
      inlinePlugins: [
        createMentionPlugin({ searchFunction: async () => [] }),
        createColorSwatchPlugin(),
      ],
      injectStyles: false,
    })
    trackHeap(`editor:${cycle}`, editor)
    trackHeap(`editor-root:${cycle}`, holder.querySelector('.oe-editor'))
    editor.destroy()
    assert(holder.childNodes.length === 0, `editor destroy leaked DOM at cycle ${cycle}`)
    holder.remove()
    assertSnapshot(tracker.snapshot(), baseline, tracker, `editor cycle ${cycle} leaked resources`)
  }

  for (const [type, factory, data, selector] of [
    ['image', createImagePlugin, { file: { url: pixel } }, '.oe-image__dropdown-panel'],
    ['gallery', createGalleryPlugin, { images: [{ id: 'first', url: pixel, caption: 'Alpha' }], layout: '1' }, '.oe-gallery__settings-drawer .oe-settings-drawer__dialog'],
    ['carousel', createCarouselPlugin, { slides: [{ id: 'first', type: 'image', src: pixel, caption: 'Alpha', alt: '' }] }, '.oe-settings-drawer__dialog'],
    ['attaches', createAttachesPlugin, { files: [{ id: 'first', url: '/a.txt', name: 'Alpha', extension: 'txt', size: 5 }], variant: 'a' }, '.oe-attaches__dropdown-panel'],
    ['embed', createEmbedPlugin, { service: 'youtube', videoId: 'dQw4w9WgXcQ', caption: 'Alpha' }, '.oe-embed__dropdown-panel'],
  ]) {
    const definition = factory({ injectStyles: false, resolvePreview: false })
    const { holder, editor } = makeEditor(sandbox, [definition],
      oneBlock(type, { ...definition.schema.createDefault(), ...data }), { defaultBlock: type })
    const before = editor.save().blocks
    const settings = () => [...holder.querySelectorAll('button')].find(button => button.textContent.trim() === 'Settings')
    settings().click()
    assert(settings().getAttribute('aria-expanded') === 'true', `${type} settings did not open`)
    if (type === 'gallery') await waitForGallerySettings(holder)
    trackHeap(`media-panel:${type}`, holder.querySelector(selector))
    editor.setReadOnly(true)
    assert(!holder.querySelector('[aria-expanded="true"]'), `${type} left author settings open in read-only mode`)
    editor.setReadOnly(false)
    settings().click()
    if (type === 'gallery') await waitForGallerySettings(holder)
    trackHeap(`reopened-media-panel:${type}`, holder.querySelector(selector))
    assert(JSON.stringify(editor.save().blocks) === JSON.stringify(before), `${type} settings lifecycle changed author data`)
    editor.destroy()
    holder.remove()
    await delay(30)
    assertSnapshot(tracker.snapshot(), baseline, tracker, `${type} open settings leaked resources after destroy`)
  }

  const sharedTool = createBoldTool('Bold')
  const toolOwner = makeEditor(
    sandbox,
    [createParagraphPlugin({ injectStyles: false })],
    oneBlock('paragraph', { text: 'Tool owner' }, 'tool-owner'),
    { inlineTools: [sharedTool] },
  )
  const rejectedHolder = document.createElement('section')
  sandbox.appendChild(rejectedHolder)
  let sharedToolRejected = false
  try {
    createEditor({
      holder: rejectedHolder,
      plugins: [createParagraphPlugin({ injectStyles: false })],
      inlineTools: [sharedTool],
      injectStyles: false,
      data: oneBlock('paragraph', { text: 'Second owner' }, 'tool-second'),
    })
  } catch (error) {
    sharedToolRejected = /already mounted/.test(String(error))
  }
  assert(sharedToolRejected, 'same inline tool instance mounted into two live editors')
  assert(rejectedHolder.childNodes.length === 0, 'rejected inline tool reuse left editor DOM')
  toolOwner.editor.destroy()
  toolOwner.holder.remove()

  const toolReuse = makeEditor(
    sandbox,
    [createParagraphPlugin({ injectStyles: false })],
    oneBlock('paragraph', { text: 'Tool reused after destroy' }, 'tool-reuse'),
    { inlineTools: [sharedTool] },
  )
  toolReuse.editor.destroy()
  toolReuse.holder.remove()
  rejectedHolder.remove()
  assertSnapshot(tracker.snapshot(), baseline, tracker, 'inline tool ownership leaked resources')

  const manual = makeEditor(
    sandbox,
    [createParagraphPlugin(), createImagePlugin()],
    oneBlock('paragraph', { text: 'Manual styles' }, 'manual'),
    {
      inlinePlugins: [createColorSwatchPlugin(), createMentionPlugin({ searchFunction: async () => [] })],
      injectStyles: false,
    },
  )
  assert(document.querySelectorAll('link[data-oe-style]').length === 0, 'editor injectStyles:false still acquired definition styles')
  manual.editor.destroy()
  manual.holder.remove()
  assertSnapshot(tracker.snapshot(), baseline, tracker, 'manual style mode leaked resources')

  const styled = makeEditor(sandbox, [createParagraphPlugin()], oneBlock('paragraph', { text: 'Styled' }, 'styled'), {
    injectStyles: true,
  })
  assert(document.querySelectorAll('link[data-oe-style]').length > 0, 'automatic editor styles were not acquired')
  styled.editor.destroy()
  styled.holder.remove()
  assert(document.querySelectorAll('link[data-oe-style]').length === 0, 'automatic editor styles leaked after destroy')
  assertSnapshot(tracker.snapshot(), baseline, tracker, 'automatic style mode leaked resources')

  let previewRequest
  const preview = makeEditor(
    sandbox,
    [createEmbedPlugin({
      injectStyles: false,
      resolvePreview: async request => {
        previewRequest = request
        return { thumbnailUrl: pixel, title: 'Resolved preview' }
      },
    })],
    oneBlock('embed', {
      service: 'vimeo', videoId: '12345', caption: '', cover: '', title: '', duration: '',
    }, 'vimeo'),
    { defaultBlock: 'embed' },
  )
  await delay(20)
  assert(previewRequest?.service === 'vimeo' && previewRequest.videoId === '12345', 'embed preview resolver contract changed')
  assert(preview.holder.querySelector('.oe-embed__preview')?.getAttribute('src') === pixel, 'embed preview result was not applied')
  preview.editor.destroy()
  preview.holder.remove()
  assertSnapshot(tracker.snapshot(), baseline, tracker, 'embed preview leaked resources')

  let previewAborted = false
  const abortingPreview = makeEditor(
    sandbox,
    [createEmbedPlugin({
      injectStyles: false,
      resolvePreview: request => new Promise(resolve => {
        request.signal.addEventListener('abort', () => {
          previewAborted = true
          resolve(null)
        }, { once: true })
      }),
    })],
    oneBlock('embed', {
      service: 'vimeo', videoId: '67890', caption: '', cover: '', title: '', duration: '',
    }, 'vimeo-abort'),
    { defaultBlock: 'embed' },
  )
  abortingPreview.editor.destroy()
  abortingPreview.holder.remove()
  await delay(0)
  assert(previewAborted, 'editor destroy did not abort embed preview work')
  assertSnapshot(tracker.snapshot(), baseline, tracker, 'aborted embed preview leaked resources')

  const imageResolvers = []
  const image = makeEditor(
    sandbox,
    [createImagePlugin({
      injectStyles: false,
      actions: [{
        label: 'Library',
        handler: ({ signal }) => new Promise(resolve => imageResolvers.push({ resolve, signal })),
      }],
    })],
    oneBlock('image', {
      file: { url: '' }, caption: '', withBorder: false, withBackground: false, expanded: false,
      styles: {},
    }, 'image-race'),
    { defaultBlock: 'image' },
  )
  const imageAction = [...image.holder.querySelectorAll('.oe-image__select-action')]
    .find(button => button.textContent?.trim().includes('Library'))
  assert(imageAction instanceof HTMLButtonElement, 'image custom source action is missing')
  imageAction.click()
  imageAction.click()
  assert(imageResolvers.length === 2, 'image source did not start two replacement requests')
  assert(imageResolvers[0].signal.aborted, 'image replacement did not abort the previous source request')
  imageResolvers[1].resolve({ url: 'https://example.com/latest.png', alt: 'Latest' })
  await delay(0)
  imageResolvers[0].resolve({ url: 'https://example.com/stale.png', alt: 'Stale' })
  await delay(0)
  assert(image.editor.save().blocks[0].data.file.url === 'https://example.com/latest.png', 'stale image source replaced the latest result')
  image.editor.destroy()
  image.holder.remove()
  assertSnapshot(tracker.snapshot(), baseline, tracker, 'image source race leaked resources')

  const galleryResolvers = []
  const gallery = makeEditor(
    sandbox,
    [createGalleryPlugin({
      injectStyles: false,
      actions: [{
        label: 'Library',
        handler: ({ signal }) => new Promise(resolve => galleryResolvers.push({ resolve, signal })),
      }],
    })],
    oneBlock('gallery', createGalleryPlugin({ injectStyles: false }).schema.createDefault(), 'gallery-race'),
    { defaultBlock: 'gallery' },
  )
  const galleryAction = gallery.holder.querySelector('.oe-gallery__select-action')
  assert(galleryAction instanceof HTMLButtonElement, 'gallery custom source action is missing')
  galleryAction.click()
  galleryAction.click()
  assert(galleryResolvers.length === 2, 'gallery source did not start both additive requests')
  assert(!galleryResolvers[0].signal.aborted, 'gallery additive source cancelled the previous request')
  galleryResolvers[1].resolve([{ url: 'https://example.com/second.png', alt: 'Second' }])
  await delay(0)
  galleryResolvers[0].resolve([{ url: 'https://example.com/first.png', alt: 'First' }])
  await delay(0)
  const galleryData = gallery.editor.save().blocks[0].data
  assert(galleryData.images.length === 2, 'parallel gallery sources lost a result')
  assert(galleryData.images.some(item => item.url.endsWith('/first.png')), 'first gallery source result is missing')
  assert(galleryData.images.some(item => item.url.endsWith('/second.png')), 'second gallery source result is missing')
  assert(!gallery.holder.querySelector('.oe-gallery')?.classList.contains('oe-gallery--loading'), 'gallery loading state did not settle')
  gallery.editor.destroy()
  gallery.holder.remove()
  assertSnapshot(tracker.snapshot(), baseline, tracker, 'gallery source race leaked resources')

  const attachmentResolvers = []
  const attachesDefinition = createAttachesPlugin({
    injectStyles: false,
    actions: [{
      label: 'Library',
      handler: ({ signal }) => new Promise(resolve => attachmentResolvers.push({ resolve, signal })),
    }],
  })
  const attaches = makeEditor(
    sandbox,
    [attachesDefinition],
    oneBlock('attaches', attachesDefinition.schema.createDefault(), 'attaches-race'),
    { defaultBlock: 'attaches' },
  )
  const attachmentAction = [...attaches.holder.querySelectorAll('.oe-attaches__select button')]
    .find(button => button.textContent?.includes('Library'))
  assert(attachmentAction instanceof HTMLButtonElement, 'attachment custom source action is missing')
  attachmentAction.click()
  attachmentAction.click()
  assert(attachmentResolvers.length === 2, 'attachment source did not start both additive requests')
  assert(!attachmentResolvers[0].signal.aborted, 'attachment additive source cancelled the previous request')
  attachmentResolvers[1].resolve([{ url: 'https://example.com/second.pdf', name: 'second.pdf' }])
  await delay(0)
  attachmentResolvers[0].resolve([{ url: 'https://example.com/first.pdf', name: 'first.pdf' }])
  await delay(0)
  const attachmentData = attaches.editor.save().blocks[0].data
  assert(attachmentData.files.length === 2, 'parallel attachment sources lost a result')
  assert(!attaches.holder.querySelector('.oe-attaches')?.classList.contains('oe-attaches--loading'), 'attachment loading state did not settle')
  attaches.editor.destroy()
  attaches.holder.remove()
  assertSnapshot(tracker.snapshot(), baseline, tracker, 'attachment source race leaked resources')

  const objectUrlDefinition = createAttachesPlugin({ injectStyles: false })
  const objectUrlEditor = makeEditor(
    sandbox,
    [objectUrlDefinition],
    oneBlock('attaches', objectUrlDefinition.schema.createDefault(), 'attaches-object-url'),
    { defaultBlock: 'attaches' },
  )
  const transfer = new DataTransfer()
  transfer.items.add(new File(['attachment'], 'attachment.txt', { type: 'text/plain' }))
  const originalInputClick = HTMLInputElement.prototype.click
  HTMLInputElement.prototype.click = function () {
    if (this.type !== 'file') return originalInputClick.call(this)
    Object.defineProperty(this, 'files', { configurable: true, value: transfer.files })
    this.dispatchEvent(new Event('change', { bubbles: true }))
  }
  try {
    const upload = [...objectUrlEditor.holder.querySelectorAll('.oe-attaches__select button')]
      .find(button => button.textContent?.includes('Upload'))
    assert(upload instanceof HTMLButtonElement, 'attachment upload control is missing')
    upload.click()
  } finally {
    HTMLInputElement.prototype.click = originalInputClick
  }
  await delay(20)
  assert(tracker.snapshot().objectUrls === baseline.objectUrls + 1, 'attachment object URL was not created')
  objectUrlEditor.editor.destroy()
  objectUrlEditor.holder.remove()
  assertSnapshot(tracker.snapshot(), baseline, tracker, 'attachment object URL leaked after editor destroy')

  const color = makeEditor(
    sandbox,
    [createParagraphPlugin({ injectStyles: false })],
    {
      version: '2.0.0',
      blocks: [{
        id: 'color',
        type: 'paragraph',
        dataVersion: 2,
        data: { text: 'Color {{swatch}}' },
        inline: { swatch: { type: 'color', dataVersion: 1, data: { value: '#123456' } } },
      }],
    },
    { inlinePlugins: [createColorSwatchPlugin()], injectStyles: true },
  )
  const colorPickerLinks = [...document.querySelectorAll('link[data-oe-style]')]
    .filter(link => link.href === colorPickerStylesUrl)
  assert(colorPickerLinks.length === 1, 'color plugin did not acquire color-picker styles')
  const swatch = color.holder.querySelector('[data-inline-plugin="color"]')
  assert(swatch instanceof HTMLElement, 'color widget was not hydrated')
  swatch.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }))
  assert(color.holder.querySelector('.oe-ip-popup'), 'color popup did not open')
  trackHeap('color-popup', color.holder.querySelector('.oe-ip-popup'))
  color.editor.destroy()
  color.holder.remove()
  await delay(30)
  assert(!document.querySelector('.oe-ip-popup'), 'color popup leaked after editor destroy')
  assert(![...document.querySelectorAll('link[data-oe-style]')].some(link => link.href === colorPickerStylesUrl), 'color-picker style leaked')
  assertSnapshot(tracker.snapshot(), baseline, tracker, 'color popup leaked resources')

  const imageBlob = await (await fetch(pixel)).blob()
  const imageFile = new File([imageBlob], 'avatar.png', { type: 'image/png' })
  const imageTransfer = new DataTransfer()
  imageTransfer.items.add(imageFile)

  const person = makeEditor(
    sandbox,
    [createPersonPlugin({ injectStyles: false })],
    oneBlock('person', {
      persons: [{ id: 'person-ada', avatar: '', name: 'Ada', role: '', bio: '', links: [] }],
    }, 'person-cropper'),
    { defaultBlock: 'person' },
  )
  const originalPersonClick = HTMLInputElement.prototype.click
  HTMLInputElement.prototype.click = function () {
    if (this.type !== 'file') return originalPersonClick.call(this)
    Object.defineProperty(this, 'files', { configurable: true, value: imageTransfer.files })
    this.dispatchEvent(new Event('change', { bubbles: true }))
  }
  try {
    const upload = person.holder.querySelector('.oe-person__avatar-upload')
    assert(upload instanceof HTMLButtonElement, 'person avatar upload control is missing')
    upload.click()
  } finally {
    HTMLInputElement.prototype.click = originalPersonClick
  }
  assert(document.querySelector('.oe-cropper-overlay'), 'person editor did not open Cropper')
  assert(tracker.activeGlobalListeners().includes('document:keydown'), 'Cropper key listener is missing')
  person.editor.destroy()
  person.holder.remove()
  await delay(30)
  assert(!document.querySelector('.oe-cropper-overlay'), 'editor destroy leaked Cropper overlay')
  assertSnapshot(tracker.snapshot(), baseline, tracker, 'Cropper leaked resources')

  const personRenderer = new EditorRenderer({ blockTypes: ['person'], throwOnUnknown: true, injectStyles: false })
  const personContainer = document.createElement('main')
  personContainer.style.width = '320px'
  sandbox.appendChild(personContainer)
  personRenderer.renderTo({
    version: '2.0.0',
    blocks: [{
      id: 'people',
      type: 'person',
      dataVersion: 2,
      data: {
        persons: [
          { id: 'person-ada', name: 'Ada', role: 'Engineer', links: [] },
          { id: 'person-grace', name: 'Grace', role: 'Scientist', links: [] },
          { id: 'person-linus', name: 'Linus', role: 'Engineer', links: [] },
        ],
      },
    }],
  }, personContainer)
  const carouselContainer = personContainer.querySelector('.editor-person__carousel')
  assert(carouselContainer, 'person renderer carousel container is missing')
  Object.defineProperty(carouselContainer, 'offsetWidth', { configurable: true, value: 320 })
  tracker.triggerObservers('ResizeObserver')
  await new Promise(resolve => requestAnimationFrame(resolve))
  assert(personContainer.querySelector('.carousel'), 'person renderer did not initialize Carousel')
  personRenderer.destroy(personContainer)
  personRenderer.destroy()
  personContainer.remove()
  assertSnapshot(tracker.snapshot(), baseline, tracker, 'person renderer leaked resources')

  const galleryRenderer = new EditorRenderer({ blockTypes: ['gallery'], throwOnUnknown: true, injectStyles: false })
  const galleryContainer = document.createElement('main')
  galleryContainer.style.width = '720px'
  sandbox.appendChild(galleryContainer)
  galleryRenderer.renderTo({
    version: '2.0.0',
    blocks: [{
      id: 'gallery-lightbox',
      type: 'gallery',
      dataVersion: 2,
      data: {
        images: [
          { id: 'gallery-first', url: pixel, caption: 'First' },
          { id: 'gallery-second', url: pixel, caption: 'Second' },
        ],
        layout: 'masonry',
        styles: { gap: '8px' },
        options: { zoom: true, navigation: false, captions: true, fullscreen: true },
      },
    }],
  }, galleryContainer)
  await delay(250)
  const renderedMasonry = galleryContainer.querySelector('.editor-gallery.eg--masonry.masonry-container')
  assert(renderedMasonry, 'gallery renderer did not mount Masonry')
  const galleryItem = galleryContainer.querySelector('.editor-gallery__item')
  assert(galleryItem, 'gallery renderer item is missing')
  galleryItem.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }))
  assert(document.querySelector('.expose'), 'gallery renderer did not open Expose')
  galleryRenderer.destroy(galleryContainer)
  galleryRenderer.destroy()
  galleryContainer.remove()
  assert(!document.querySelector('.expose'), 'gallery renderer destroy leaked Expose')
  assertSnapshot(tracker.snapshot(), baseline, tracker, 'gallery renderer leaked resources')

  assert(pluginFactories.length === BLOCK_TYPES.length, 'lifecycle factory matrix differs from supported block types')

  await delay(100)
  assert(runtimeErrors.length === 0, `browser runtime errors: ${runtimeErrors.join('\n')}`)
  assert(document.querySelectorAll('link[data-oe-style]').length === 0, 'styles leaked after lifecycle matrix')
  assertSnapshot(tracker.snapshot(), baseline, tracker, 'final lifecycle cleanup leaked resources')
  sandbox.replaceChildren()

  return {
    editorCycles: 5,
    factoryCount: pluginFactories.length,
    races: ['image replacement', 'gallery additive', 'attaches additive'],
    asyncAbort: ['embed preview', 'person cropper'],
    integrations: ['inline tool ownership', 'ColorPicker', 'Cropper', 'Carousel', 'Masonry', 'Expose'],
    mediaSettingsLifecycle: ['image', 'gallery', 'carousel', 'attaches', 'embed'],
    tracked: ['global listeners', 'observers', 'object URLs', 'styles'],
  }
}

const result = document.querySelector('#result')
try {
  const summary = await run()
  document.body.dataset.status = 'pass'
  result.textContent = JSON.stringify(summary)
} catch (error) {
  document.body.dataset.status = 'fail'
  result.textContent = error?.stack || String(error)
}
