import { setHighlightRuntime, getHighlightRuntime, loadHighlightRuntime } from '../../shared/highlightRuntime.js'
import './embedded-html-acquisition-fixture.js'
import { createEditor } from '../../core/index.js'
import { createParagraphPlugin } from '../../plugins/paragraph/index.js'
import { createRawPlugin } from '../../plugins/raw/index.js'
import { createCarouselPlugin } from '../../plugins/carousel/index.js'
import { EditorRenderer } from '../../renderer/index.js'
import { createParagraphRenderer } from '../../renderer/renderers/paragraph/index.js'
import { createRawRenderer } from '../../renderer/renderers/raw/index.js'
import { test, assert, equal, pause, run } from './regressions/harness.js'
import { waitForEmbeddedDocument } from './embedded-html-helpers.js'
import pollStyles from '../../renderer/renderers/poll/styles.css?inline'
import paragraphStyles from '../../renderer/renderers/paragraph/styles.css?inline'
import { carouselStylesUrl } from '@shelamkoff/carousel'
import { colorPickerStylesUrl } from '@shelamkoff/color-picker'
import { cropperStylesUrl } from '@shelamkoff/cropper'
import { exposeStylesUrl } from '@shelamkoff/expose'

for (const [name, url] of Object.entries({ carouselStylesUrl, colorPickerStylesUrl, cropperStylesUrl, exposeStylesUrl })) {
  test(`${name} loads a non-empty stylesheet in the browser`, async () => {
    const link = document.createElement('link')
    link.rel = 'stylesheet'
    link.href = url
    try {
      await new Promise((resolve, reject) => {
        link.onload = resolve
        link.onerror = () => reject(new Error(`Could not load ${url}`))
        document.head.append(link)
      })
      assert(link.sheet?.cssRules.length > 0, `Missing CSS rules for ${url}`)
    } finally { link.remove() }
  })
}

test('editor and renderer reject invalid application stylesheet collections before acquisition', () => {
  for (const value of [null, {}, 'body{color:red}', [7], Array(1)]) {
    const holder = document.createElement('div'); document.body.append(holder)
    try {
      for (const create of [
        () => createEditor({ holder, plugins: [createParagraphPlugin()], injectStyles: false, contentStyles: value }),
        () => new EditorRenderer({ injectStyles: false, blockTypes: [], contentStyles: value }),
      ]) {
        let failure
        try { const result = create(); result.destroy() } catch (error) { failure = error }
        assert(failure instanceof TypeError && /contentStyles/.test(failure.message), 'Invalid contentStyles escaped configuration validation')
      }
    } finally { holder.remove() }
  }
})

test('editor snapshots application stylesheet getters once before extension setup', () => {
  const holder = document.createElement('div'); document.body.append(holder)
  const css = '.article-accent{color:rgb(12,84,156)}'
  const source = [], paragraph = createParagraphPlugin({ injectStyles: false })
  let reads = 0, supplied
  Object.defineProperty(source, '0', { configurable: true, get() { reads++; return css } })
  source.length = 1
  let editor
  try {
    editor = createEditor({ holder, injectStyles: false, contentStyles: source, plugins: [{
      ...paragraph,
      setup(context) {
        supplied = context.contentStyles
        Object.defineProperty(source, '0', { value: 'body{display:none}', configurable: true })
        source.push('body{color:red}')
        return paragraph.setup(context)
      },
    }] })
    equal(reads, 1)
    equal(supplied, [css])
    assert(Object.isFrozen(supplied) && supplied !== source)
    editor.setReadOnly(true); editor.setReadOnly(false)
    equal(supplied, [css])
  } finally { editor?.destroy(); holder.remove() }
})

test('renderer retains immutable configured content styles across output routes and owner realms', () => {
  const css = '.article-accent{color:rgb(12,84,156)}', source = [css], seen = []
  const renderer = new EditorRenderer({ blockTypes: [], injectStyles: false, contentStyles: source })
  renderer.registerRenderer({
    ...createRawRenderer('check', {}),
    render(block, _parse, context) {
      seen.push(context.contentStyles)
      const element = context.ownerDocument.createElement('section'); element.textContent = block.data.html; return element
    },
  })
  source[0] = 'body{display:none}'; source.push('body{color:red}')
  const frame = document.createElement('iframe'), holder = document.createElement('div')
  document.body.append(frame, holder)
  const block = { id: 'raw', type: 'raw', dataVersion: 1, data: { html: '<p>Source</p>' } }
  const data = { version: '2.0.0', blocks: [block] }
  try {
    const detached = renderer.renderBlock(block)
    renderer.render(data)
    renderer.renderTo(data, holder)
    const foreign = frame.contentDocument.createElement('div'); frame.contentDocument.body.append(foreign)
    renderer.renderTo(data, foreign)
    assert(detached.ownerDocument === document)
    assert(foreign.firstElementChild.ownerDocument === frame.contentDocument)
    assert(seen.length >= 4)
    for (const styles of seen) {
      equal(styles, [css]); assert(Object.isFrozen(styles) && styles !== source)
    }
  } finally { renderer.destroy(); holder.remove(); frame.remove() }
})

for (const operation of ['renderBlock', 'render']) {
  test(`${operation} keeps the creating output styled when an independently rendered block is retired`, () => {
    const holder = document.createElement('main')
    const frame = document.createElement('iframe')
    document.body.append(holder, frame)
    const foreign = frame.contentDocument
    const foreignHolder = foreign.createElement('main')
    foreign.body.append(foreignHolder)
    const renderer = new EditorRenderer({ blockTypes: ['paragraph'], injectStyles: false,
      contentStyles: ['.provisional-tone{color:rgb(37,149,91)}'],
    })
    const block = id => ({ id, type: 'paragraph', dataVersion: 2, data: { text: `<span class="provisional-tone">${id}</span>` } })
    const data = record => ({ version: '2.0.0', blocks: [record] })
    const color = root => root.ownerDocument.defaultView.getComputedStyle(root.querySelector('span')).color
    const expectedColor = 'rgb(37, 149, 91)'
    const before = [...document.adoptedStyleSheets]
    try {
      renderer.renderTo(data(block('foreign')), foreignHolder)
      const previous = renderer.renderBlock(block('previous'))
      holder.append(previous)
      equal(color(previous), expectedColor)
      equal(color(foreignHolder), expectedColor)
      const definition = createParagraphRenderer('editor', {})
      renderer.registerRenderer({ ...definition, render(record, parseInline, context) {
        renderer.destroy(previous)
        return definition.render(record, parseInline, context)
      } })
      const next = block('next')
      const output = operation === 'renderBlock' ? renderer.renderBlock(next) : renderer.render(data(next))
      holder.append(output)
      equal(previous.textContent, '', 'the earlier result was retired during rendering')
      equal(output.textContent, 'next')
      equal(color(foreignHolder), expectedColor, 'the independent document still has its owned styles')
      equal(color(output), expectedColor, 'the creating output retains its content stylesheet')
      renderer.destroy(output)
      equal([...document.adoptedStyleSheets], before, 'the last result releases the stylesheet in this document')
      equal(color(foreignHolder), expectedColor)
    } finally { renderer.destroy(); holder.remove(); frame.remove() }
  })
}

test('renderTo releases scoped styles from the previous document when its last mount moves', () => {
  const holder = document.createElement('main')
  const frame = document.createElement('iframe')
  document.body.append(holder, frame)
  const owner = frame.contentDocument
  const renderer = new EditorRenderer({ blockTypes: ['paragraph'], injectStyles: false,
    contentStyles: ['.moving-tone{color:rgb(37,149,91)}'],
  })
  const data = { version: '2.0.0', blocks: [{ id: 'moving', type: 'paragraph', dataVersion: 2,
    data: { text: '<span class="moving-tone">Move me</span>' },
  }] }
  const originallyAdopted = [...document.adoptedStyleSheets]
  try {
    renderer.renderTo(data, holder)
    equal(getComputedStyle(holder.querySelector('span')).color, 'rgb(37, 149, 91)')
    assert(document.adoptedStyleSheets.length > originallyAdopted.length, 'the original mount owns a stylesheet')
    owner.body.append(holder)
    renderer.renderTo(data, holder)
    equal(owner.defaultView.getComputedStyle(holder.querySelector('span')).color, 'rgb(37, 149, 91)')
    equal([...document.adoptedStyleSheets], originallyAdopted, 'the original document no longer owns any result')
  } finally { renderer.destroy(); holder.remove(); frame.remove() }
})

test('bundled styles apply to a custom renderer prefix through default and explicit registration', () => {
  const stylesheet = document.createElement('style')
  stylesheet.textContent = paragraphStyles
  document.head.append(stylesheet)
  const holder = document.createElement('main')
  holder.style.setProperty('--er-text-2', 'rgb(12, 84, 156)')
  document.body.append(holder)
  const block = { id: 'paragraph', type: 'paragraph', dataVersion: 2, data: { text: 'Article text' } }
  const config = { classPrefix: 'article', injectStyles: false }
  const def = createParagraphRenderer('article')
  const defaultRenderer = new EditorRenderer({ ...config, blockTypes: ['paragraph'] })
  const explicitRenderer = new EditorRenderer({ ...config, blockTypes: [] })
  const hostRenderer = new EditorRenderer({ ...config, blockTypes: [] })
  explicitRenderer.registerRenderer(def)
  hostRenderer.registerRenderer({ ...def, styles: ['./host-style.css'] })
  const renderers = [defaultRenderer, explicitRenderer, hostRenderer]
  try {
    const outputs = renderers.map(renderer => renderer.renderBlock(block))
    holder.append(...outputs)
    for (const output of outputs) {
      assert(output.classList.contains('article-paragraph'), 'The host prefix is present')
      equal(output.textContent, 'Article text')
    }
    equal(outputs.map(output => output.classList.contains('editor-paragraph')), [true, true, false])
    equal(outputs.slice(0, 2).map(output => getComputedStyle(output).color), ['rgb(12, 84, 156)', 'rgb(12, 84, 156)'])
  } finally {
    for (const renderer of renderers) renderer.destroy()
    holder.remove()
    stylesheet.remove()
  }
})

for (const remote of [false, true]) {
  test(`Poll renderer keeps author styles after ${remote ? 'loading remote results' : 'local choice and vote'}`, async () => {
    const holder = document.createElement('main')
    const stylesheet = document.createElement('style')
    stylesheet.textContent = pollStyles
    document.head.append(stylesheet)
    document.body.append(holder)
    const css = '.poll-accent{color:rgb(12,84,156)}'
    const remoteResults = { total: 4, options: [{ id: 'first', votes: 3 }, { id: 'second', votes: 1 }] }
    const { promise, resolve } = Promise.withResolvers()
    const renderer = new EditorRenderer({
      blockTypes: ['poll'], classPrefix: 'article', injectStyles: false, contentStyles: [css],
      ...(remote ? { blockConfigs: { poll: { dataSource: { load: () => promise, vote: async () => remoteResults } } } } : {}),
    })
    const data = { version: '2.0.0', blocks: [{ id: 'poll', type: 'poll', dataVersion: 1,
      data: { pollId: 'published', type: 'single', resultsMode: 'always',
        question: '<span class="poll-accent">Question</span>',
        options: [{ id: 'first', text: '<span class="poll-accent">First</span>' }, { id: 'second', text: 'Second' }],
      },
    }] }
    function checkStyles(stage) {
      equal(getComputedStyle(holder.querySelector('.article-poll__options')).display, 'flex', `${stage}: bundled Poll layout`)
      const authored = [...holder.querySelectorAll('span[*|class~="poll-accent"]')]
      equal(authored.map(span => span.textContent), ['Question', 'First'], stage)
      equal(authored.map(span => getComputedStyle(span).color), ['rgb(12, 84, 156)', 'rgb(12, 84, 156)'], stage)
    }
    const results = () => [...holder.querySelectorAll('.article-poll__pct')].map(pct => pct.textContent)
    try {
      renderer.renderTo(data, holder)
      checkStyles('initial Poll projection')
      if (remote) {
        resolve(remoteResults)
        const deadline = performance.now() + 3000
        while (results()[0] !== '75%' || holder.querySelector('.article-poll__status')) {
          assert(performance.now() < deadline, 'Remote Poll results failed to settle')
          await pause(5)
        }
        equal(results(), ['75%', '25%'])
        checkStyles('remote Poll results')
      } else {
        holder.querySelector('button[aria-label="Select option: First"]').click()
        equal(holder.querySelector('button[aria-label="Select option: First"]').getAttribute('aria-pressed'), 'true')
        checkStyles('selected Poll option')
        holder.querySelector('.article-poll__submit').click()
        equal(results(), ['100%', '0%'])
        checkStyles('local Poll vote')
      }
    } finally { renderer.destroy(); holder.remove(); stylesheet.remove() }
  })
}

test('omitted content style input supplies an immutable empty collection', () => {
  const holder = document.createElement('div'); document.body.append(holder)
  const paragraph = createParagraphPlugin({ injectStyles: false })
  let supplied, editor
  try {
    editor = createEditor({ holder, injectStyles: false, plugins: [{ ...paragraph, setup(context) { supplied = context.contentStyles; return paragraph.setup(context) } }] })
    equal(supplied, []); assert(Object.isFrozen(supplied))
  } finally { editor?.destroy(); holder.remove() }
})

test('Raw renderer uses the owned content boundary and explicit styles without changing author HTML', async () => {
  const css = 'html,body{margin:0}body{display:flow-root;font:20px sans-serif}.article-accent{color:rgb(12,84,156);font-size:1.5em}'
  const html = '<p class="article-accent">Styled content</p><div style="height:calc(100vh + 20px)">Tall flow</div>'
  const renderer = new EditorRenderer({ blockTypes: ['raw'], injectStyles: false, contentStyles: [css] })
  const block = { id: 'raw', type: 'raw', dataVersion: 1, data: { html } }, before = structuredClone(block)
  let output
  try {
    output = renderer.renderBlock(block); document.body.append(output)
    const frame = output.querySelector('iframe')
    assert(frame, 'Raw renderer did not install the selected frame boundary')
    equal(frame.getAttribute('sandbox'), 'allow-same-origin')
    const deadline = performance.now() + 3000
    while (!frame.contentDocument?.querySelector('.article-accent')) {
      assert(performance.now() < deadline, 'Owned HTML was not projected'); await pause(10)
    }
    await pause(40)
    const view = frame.contentWindow, paragraph = frame.contentDocument.querySelector('.article-accent')
    equal(view.getComputedStyle(paragraph).fontSize, '30px')
    equal(view.getComputedStyle(paragraph).color, 'rgb(12, 84, 156)')
    assert(frame.getBoundingClientRect().height > innerHeight + 20)
    equal(block, before)
    renderer.destroy(output)
    equal(output.querySelector('iframe'), null)
  } finally { renderer.destroy(); output?.remove() }
})

test('Raw editor preview retains explicit theme and coherent update/history lifetimes', async () => {
  const holder = document.createElement('div'); document.body.append(holder)
  const html = '<p class="article-accent">Original preview</p>', next = '<p class="article-accent">Updated preview</p>'
  const css = 'html,body{margin:0}body{display:flow-root}.article-accent{font-size:30px;color:rgb(12,84,156)}'
  let editor
  const presented = async expected => {
    const frame = holder.querySelector('iframe')
    assert(frame, 'Raw preview lost its frame')
    equal(frame.getAttribute('sandbox'), 'allow-same-origin')
    const deadline = performance.now() + 3000
    while (frame.contentDocument?.querySelector('.article-accent')?.textContent !== expected) {
      assert(performance.now() < deadline, 'Raw preview did not publish the current source'); await pause(10)
    }
    const paragraph = frame.contentDocument.querySelector('.article-accent')
    equal(frame.contentWindow.getComputedStyle(paragraph).color, 'rgb(12, 84, 156)')
    return frame
  }
  try {
    editor = createEditor({ holder, plugins: [createRawPlugin({ injectStyles: false })], readOnly: true,
      injectStyles: false, contentStyles: [css], data: { version: '2.0.0', blocks: [{ id: 'raw', type: 'raw', dataVersion: 1, data: { html } }] } })
    const initial = await presented('Original preview')
    equal(editor.save().blocks[0].data.html, html)
    editor.setReadOnly(false)
    editor.blocks.update('raw', current => ({ data: { ...current.data, html: next } }))
    await presented('Updated preview')
    assert(!initial.isConnected)
    assert(editor.undo()); await presented('Original preview')
    equal(editor.save().blocks[0].data.html, html)
    assert(editor.redo()); await presented('Updated preview')
    equal(editor.save().blocks[0].data.html, next)
    editor.destroy()
    equal(holder.querySelector('iframe'), null)
  } finally { editor?.destroy(); holder.remove() }
})

test('HTML Carousel editor and renderer share the styled confined boundary and retire replacement views', async () => {
  const holder = document.createElement('div'), target = document.createElement('div')
  holder.style.width = target.style.width = '600px'; document.body.append(holder, target)
  const html = '<p class="article-accent">Carousel HTML</p><div style="height:900px">Long slide</div>'
  const css = 'html,body{margin:0}body{display:flow-root}.article-accent{font-size:30px;color:rgb(12,84,156)}'
  const data = { version: '2.0.0', blocks: [{ id: 'carousel', type: 'carousel', dataVersion: 1,
    data: { slides: [{ id: 'html', type: 'html', html, caption: '' }], options: {
      loop: false, autoplay: false, autoplayDelay: 3000, navigation: true, pagination: true, thumbnails: false,
    } } }] }
  const before = structuredClone(data)
  let editor, renderer
  const presented = async root => {
    const frame = root.querySelector('iframe')
    assert(frame, 'HTML slide did not acquire the selected content boundary')
    equal(frame.getAttribute('sandbox'), 'allow-same-origin')
    const deadline = performance.now() + 3000
    while (!frame.contentDocument?.querySelector('.article-accent')) {
      assert(performance.now() < deadline, 'HTML slide source did not settle'); await pause(10)
    }
    await pause(40)
    equal(frame.contentWindow.getComputedStyle(frame.contentDocument.querySelector('.article-accent')).color, 'rgb(12, 84, 156)')
    assert(frame.getBoundingClientRect().height > 900)
    return frame
  }
  try {
    editor = createEditor({ holder, plugins: [createCarouselPlugin({ injectStyles: false })], readOnly: true,
      injectStyles: false, contentStyles: [css], data })
    const old = await presented(holder)
    editor.setReadOnly(false)
    await presented(holder); assert(!old.isConnected)
    renderer = new EditorRenderer({ blockTypes: ['carousel'], injectStyles: false, contentStyles: [css] })
    renderer.renderTo(data, target); const prior = await presented(target)
    renderer.renderTo({ ...data, blocks: [{ ...data.blocks[0], data: { ...data.blocks[0].data, slides: [] } }] }, target)
    assert(!prior.isConnected)
    equal(target.querySelector('iframe'), null)
    const saved = editor.save()
    equal({ version: saved.version, blocks: saved.blocks }, data); equal(data, before)
  } finally { editor?.destroy(); renderer?.destroy(); holder.remove(); target.remove() }
})

test('a detached Raw result acquires the actual owner realm on its first mount', async () => {
  const outer = document.createElement('iframe'); document.body.append(outer)
  const renderer = new EditorRenderer({ blockTypes: ['raw'], injectStyles: false,
    contentStyles: ['.article-accent{color:rgb(12,84,156)}'] })
  let output
  try {
    output = renderer.renderBlock({ id: 'raw', type: 'raw', dataVersion: 1, data: { html: '<p class="article-accent">Adopted source</p>' } })
    outer.contentDocument.body.append(output)
    const frame = output.querySelector('iframe'), deadline = performance.now() + 3000
    while (!frame.contentDocument?.querySelector('.article-accent')) {
      assert(performance.now() < deadline, 'First mount borrowed the original creation realm'); await pause(10)
    }
    assert(output.ownerDocument === outer.contentDocument)
    equal(frame.contentWindow.getComputedStyle(frame.contentDocument.querySelector('p')).color, 'rgb(12, 84, 156)')
  } finally { renderer.destroy(); output?.remove(); outer.remove() }
})

test('replacing the initial Raw document before admission cannot acquire the original source', async () => {
  const renderer = new EditorRenderer({ blockTypes: ['raw'], injectStyles: false })
  let output
  try {
    output = renderer.renderBlock({ id: 'raw', type: 'raw', dataVersion: 1, data: { html: '<p>Original source</p>' } })
    const frame = output.querySelector('iframe')
    frame.removeAttribute('srcdoc'); frame.src = 'about:blank'
    document.body.append(output)
    await pause(100)
    equal(output.querySelector('iframe'), null)
  } finally { renderer.destroy(); output?.remove() }
})

test('logical viewport dimensions use the configured root writing mode on first presentation', async () => {
  const renderer = new EditorRenderer({ blockTypes: ['raw'], injectStyles: false,
    contentStyles: ['html{writing-mode:vertical-rl}body{margin:0}#proof{height:10vi;width:10vb}'] })
  let output
  try {
    output = renderer.renderBlock({ id: 'raw', type: 'raw', dataVersion: 1, data: { html: '<div id="proof">Vertical</div>' } })
    document.body.append(output)
    const childDocument = await waitForEmbeddedDocument(output.querySelector('iframe'), document => document.querySelector('#proof'))
    const box = childDocument.querySelector('#proof').getBoundingClientRect()
    assert(Math.abs(box.height - innerHeight / 10) < 1 / 32, 'vi used the horizontal default before applying the content root style')
    assert(Math.abs(box.width - innerWidth / 10) < 1 / 32, 'vb used the horizontal default before applying the content root style')
  } finally { renderer.destroy(); output?.remove() }
})

test('square natural flow preserves inherited logical units and later consumer mode changes', async () => {
  const renderer = new EditorRenderer({ blockTypes: ['raw'], injectStyles: false, contentStyles: [
    'html{--logical:10vi}body{margin:0;height:600px;overflow:hidden}.sample{width:var(--logical);height:10vb}.vertical{writing-mode:vertical-rl}',
  ] })
  let output
  try {
    const block = { id: 'raw', type: 'raw', dataVersion: 1, data: { html: '<div id="horizontal" class="sample">H</div><div id="vertical" class="sample vertical">V</div>' } }
    const before = structuredClone(block)
    output = renderer.renderBlock(block); output.style.width = '600px'; document.body.append(output)
    const frame = output.querySelector('iframe'), child = await waitForEmbeddedDocument(frame, document => document.querySelector('#horizontal'))
    await pause(60)
    equal(frame.getBoundingClientRect().height, 601, 'Square-axis handling clipped or capped the natural body')
    const check = (id, width, height) => {
      const style = child.defaultView.getComputedStyle(child.getElementById(id))
      assert(Math.abs(parseFloat(style.width) - width) < 1 / 32, `${id} logical width changed`)
      assert(Math.abs(parseFloat(style.height) - height) < 1 / 32, `${id} logical height changed`)
    }
    check('horizontal', innerWidth / 10, innerHeight / 10)
    check('vertical', innerHeight / 10, innerWidth / 10)
    child.getElementById('horizontal').style.writingMode = 'vertical-rl'
    check('horizontal', innerHeight / 10, innerWidth / 10)
    equal(block, before)
  } finally { renderer.destroy(); output?.remove() }
})

for (const [type, editing] of [['raw', true], ['raw', false], ['carousel', true], ['carousel', false]]) {
  test(`${type} ${editing ? 'editor' : 'renderer'}: a failed observer cleanup still aborts content subscriptions`, async () => {
    const NativeObserver = window.ResizeObserver, nativeAdd = MediaQueryList.prototype.addEventListener
    const subscriptions = [], holder = document.createElement('section')
    document.body.append(holder)
    let editor, renderer
    window.ResizeObserver = class extends NativeObserver {
      observe(target, ...options) { this.child = target.ownerDocument !== document; return super.observe(target, ...options) }
      disconnect() { super.disconnect(); if (this.child) throw new Error('Controlled child observer disposal failure') }
    }
    MediaQueryList.prototype.addEventListener = function (name, listener, options) {
      if (name === 'change' && options?.signal) subscriptions.push({ target: this, name, listener, options })
      return nativeAdd.call(this, name, listener, options)
    }
    try {
      const html = '<p>Owned readable content</p>'
      const data = { version: '2.0.0', blocks: [{ id: 'content', type, dataVersion: 1,
        data: type === 'raw' ? { html } : { slides: [{ id: 'html', type: 'html', html, caption: '' }],
          options: { loop: false, autoplay: false, autoplayDelay: 3000, navigation: true, pagination: true, thumbnails: false } } }] }
      const contentStyles = ['@media(min-width:0px){p{color:red}}']
      if (editing) editor = createEditor({ holder, data, contentStyles, readOnly: true, injectStyles: false,
        plugins: [type === 'raw' ? createRawPlugin({ injectStyles: false }) : createCarouselPlugin({ injectStyles: false })] })
      else { renderer = new EditorRenderer({ blockTypes: [type], contentStyles, injectStyles: false }); renderer.renderTo(data, holder) }
      const frame = holder.querySelector('iframe')
      await waitForEmbeddedDocument(frame)
      assert(subscriptions.length > 0, 'The test did not acquire a real abortable content subscription')
      editor?.destroy(); renderer?.destroy()
      assert(subscriptions.every(({ options }) => options.signal.aborted), 'Observer failure stranded an active parent subscription')
      assert(!frame.isConnected)
    } finally {
      window.ResizeObserver = NativeObserver; MediaQueryList.prototype.addEventListener = nativeAdd
      for (const { target, name, listener, options } of subscriptions) target.removeEventListener(name, listener, options)
      editor?.destroy(); renderer?.destroy(); holder.remove()
    }
  })
}


test('built-in Spoiler keeps its styles when toggled under a custom prefix', async () => {
  const renderer = new EditorRenderer({ classPrefix: 'article', blockTypes: ['spoiler'] })
  const holder = document.createElement('section')
  document.body.append(holder)
  try {
    renderer.renderTo({ version: '2.0.0', blocks: [{
      id: 'details', type: 'spoiler', dataVersion: 1, data: { label: 'Details', content: 'Visible after opening' },
    }] }, holder)
    const button = holder.querySelector('.article-spoiler__toggle')
    const body = holder.querySelector('.article-spoiler__content')
    assert(button && body)
    const deadline = performance.now() + 5000
    // CSS, rather than the hidden attribute, must also be ready on open.
    const expected = renderer.getStyleUrls()
    while (!expected.every(url => [...document.styleSheets].some(sheet => sheet.href === url))) {
      assert(performance.now() < deadline, 'Bundled Spoiler styles did not load')
      await pause(16)
    }
    equal(getComputedStyle(body).display, 'none')
    button.click()
    equal(button.getAttribute('aria-expanded'), 'true')
    equal(getComputedStyle(body).display, 'block')
    button.click()
    equal(button.getAttribute('aria-expanded'), 'false')
    equal(getComputedStyle(body).display, 'none')
  } finally { renderer.destroy(); holder.remove() }
})

test('built-in Code keeps its bundled class after lazy highlighting under a custom prefix', async () => {
  const previous = getHighlightRuntime()
  const renderer = new EditorRenderer({ classPrefix: 'article', blockTypes: ['code'] })
  const holder = document.createElement('section')
  document.body.append(holder)
  try {
    setHighlightRuntime(null)
    renderer.renderTo({ version: '2.0.0', blocks: [{
      id: 'example', type: 'code', dataVersion: 1, data: { code: 'const answer = 42', language: 'javascript' },
    }] }, holder)
    const code = holder.querySelector('.article-code__content')
    assert(code?.classList.contains('editor-code__content'))
    assert(!code.querySelector('.hljs-keyword'), 'Expected an initial escaped fallback')
    const deadline = performance.now() + 5000
    await loadHighlightRuntime()
    while (!code.querySelector('.hljs-keyword')) {
      assert(performance.now() < deadline, 'The code did not finish highlighting')
      await pause(16)
    }
    equal(code.textContent, 'const answer = 42')
    assert(code.classList.contains('article-code__content'))
    assert(code.classList.contains('editor-code__content'), 'Highlighting removed the bundled style class')
  } finally { renderer.destroy(); holder.remove(); setHighlightRuntime(previous) }
})

test('built-in Code keeps its copy feedback style under a custom prefix', async () => {
  const descriptor = Object.getOwnPropertyDescriptor(navigator, 'clipboard')
  let resolveCopy
  const copied = new Promise(resolve => { resolveCopy = resolve })
  Object.defineProperty(navigator, 'clipboard', {
    configurable: true, value: { async writeText(value) { resolveCopy(value) } },
  })
  const renderer = new EditorRenderer({ classPrefix: 'article', blockTypes: ['code'] })
  const holder = document.createElement('section')
  document.body.append(holder)
  try {
    renderer.renderTo({ version: '2.0.0', blocks: [{
      id: 'example', type: 'code', dataVersion: 1, data: { code: 'copy this', language: 'plaintext' },
    }] }, holder)
    const button = holder.querySelector('.article-code__copy')
    assert(button?.classList.contains('editor-code__copy'))
    button.click()
    const value = await Promise.race([copied, pause(2000).then(() => null)])
    equal(value, 'copy this')
    await Promise.resolve()
    assert(button.classList.contains('article-code__copy--success'))
    assert(button.classList.contains('editor-code__copy--success'), 'Copy feedback lost its bundled style class')
  } finally {
    renderer.destroy()
    holder.remove()
    if (descriptor) Object.defineProperty(navigator, 'clipboard', descriptor)
    else delete navigator.clipboard
  }
})

await run()
