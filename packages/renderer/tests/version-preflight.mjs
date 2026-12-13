import test from 'node:test'
import assert from 'node:assert/strict'

class FakeElement {
  constructor(tagName, ownerDocument) {
    this.tagName = tagName.toUpperCase()
    this.ownerDocument = ownerDocument
    this.className = ''
    this.dataset = {}
    this.style = {}
    this.childNodes = []
    this.parentNode = null
    this.textContent = ''
  }
  get children() { return this.childNodes }
  get firstChild() { return this.childNodes[0] ?? null }
  get nextSibling() {
    const siblings = this.parentNode?.childNodes ?? []
    return siblings[siblings.indexOf(this) + 1] ?? null
  }
  remove() {
    if (!this.parentNode) return
    const siblings = this.parentNode.childNodes
    const index = siblings.indexOf(this)
    if (index >= 0) siblings.splice(index, 1)
    this.parentNode = null
  }
  appendChild(child) { return this.insertBefore(child, null) }
  insertBefore(child, anchor) {
    if (anchor !== null && !this.childNodes.includes(anchor)) throw new Error('NotFoundError')
    if (child === anchor) return child
    child.remove()
    const index = anchor === null ? this.childNodes.length : this.childNodes.indexOf(anchor)
    this.childNodes.splice(index, 0, child)
    child.parentNode = this
    return child
  }
  replaceChildren(...children) {
    for (const child of this.childNodes) child.parentNode = null
    this.childNodes = []
    for (const child of children) this.appendChild(child)
  }
  querySelectorAll() { return [] }
}

const ownerDocument = {
  createElement(name) { return new FakeElement(name, ownerDocument) },
}
ownerDocument.defaultView = { HTMLElement: FakeElement }
globalThis.HTMLElement = FakeElement
globalThis.document = ownerDocument

function fixture(EditorRenderer, config = {}) {
  let projected = 0
  const issues = []
  const renderer = new EditorRenderer({
    injectStyles: false,
    onValidationError(issue) { issues.push(issue) },
    ...config,
  })
  renderer.registerRenderer({
    type: 'strict-version',
    schema: {
      currentVersion: 1,
      createDefault() { return {} },
      encode(data) { return { dataVersion: 1, data } },
      decode(input) {
        if (input.dataVersion !== 1) throw new RangeError('unsupported version')
        return { dataVersion: 1, data: input.data }
      },
    },
    render() { projected++; return ownerDocument.createElement('article') },
  })
  return { renderer, issues, projected: () => projected }
}

for (const operation of ['renderBlock', 'render', 'renderTo']) {
  test(`${operation} rejects a malformed inline record even without a widget renderer`, async () => {
    const { EditorRenderer } = await import('@shelamkoff/rector-renderer')
    const { renderer } = fixture(EditorRenderer)
    const container = ownerDocument.createElement('main')
    const block = { id: 'block', type: 'strict-version', dataVersion: 1, data: {} }
    const output = value => ({ version: '2.0.0', blocks: [value] })

    try {
      renderer.renderTo(output(block), container)
      const previous = container.firstChild.firstChild
      const invalid = { ...block, inline: { one: { type: 'unloaded', data: {} } } }
      assert.throws(() => {
        if (operation === 'renderBlock') renderer.renderBlock(invalid)
        else if (operation === 'render') renderer.render(output(invalid))
        else renderer.renderTo(output(invalid), container)
      }, /dataVersion is required/)
      assert.equal(container.firstChild.firstChild, previous)

      const valid = { ...block, inline: { one: { type: 'unloaded', dataVersion: 2, data: {} } } }
      assert.equal(renderer.renderBlock(valid).dataset.blockId, block.id)
    } finally { renderer.destroy() }
  })
}

const widgetRenderer = {
  type: 'strict-widget',
  schema: {
    currentVersion: 1,
    createDefault: () => ({ label: 'Default' }),
    encode: data => ({ dataVersion: 1, data }),
    decode(input) {
      if (typeof input.data.label !== 'string') throw new TypeError('Widget label must be a string')
      return input
    },
  },
  render() { return ownerDocument.createElement('span') },
}

test('changed producer revision rejects an unreferenced widget version before reading its payload', async () => {
  const { EditorRenderer } = await import('@shelamkoff/rector-renderer')
  const { renderer } = fixture(EditorRenderer, { inlineRenderers: [widgetRenderer] })
  const container = ownerDocument.createElement('main')
  const block = { id: 'block', type: 'strict-version', dataVersion: 1, data: {}, revision: 'original' }
  const output = value => ({ version: '2.0.0', blocks: [value] })
  let reads = 0
  const inline = { one: {
    type: 'strict-widget', dataVersion: 99,
    get data() { reads++; return { label: 'Original' } },
  } }

  try {
    renderer.renderTo(output(block), container)
    const previous = container.firstChild.firstChild
    renderer.renderTo(output({ ...block, inline }), container)
    assert.equal(container.firstChild.firstChild, previous)
    assert.equal(reads, 0, 'unchanged producer revision must keep the original snapshot')

    assert.throws(() => renderer.renderTo(output({ ...block, revision: 'changed', inline }), container),
      { name: 'RangeError', message: /Unsupported inline widget "strict-widget" data version 99/ })
    assert.equal(reads, 0, 'a version mismatch must not inspect widget data')
    assert.equal(container.firstChild.firstChild, previous)
  } finally { renderer.destroy() }
})

test('a known widget payload is schema-validated even when its placeholder is absent', async () => {
  const { EditorRenderer } = await import('@shelamkoff/rector-renderer')
  const { renderer, projected } = fixture(EditorRenderer, { inlineRenderers: [widgetRenderer] })
  const block = { id: 'block', type: 'strict-version', dataVersion: 1, data: {} }
  const withWidget = label => ({ ...block, inline: { one: { type: 'strict-widget', dataVersion: 1, data: { label } } } })

  try {
    assert.throws(() => renderer.renderBlock(withWidget(false)), /Widget label must be a string/)
    assert.equal(projected(), 0)
    assert.equal(renderer.renderBlock(withWidget('Valid')).dataset.blockId, block.id)
  } finally { renderer.destroy() }
})

test('an inert block still rejects a malformed payload for a registered widget', async () => {
  const { EditorRenderer } = await import('@shelamkoff/rector-renderer')
  const renderer = new EditorRenderer({
    injectStyles: false, throwOnUnknown: false, inlineRenderers: [widgetRenderer],
  })
  const block = { id: 'block', type: 'unloaded', dataVersion: 1, data: {} }
  const withWidget = label => ({ ...block, inline: { one: { type: 'strict-widget', dataVersion: 1, data: { label } } } })

  try {
    assert.throws(() => renderer.renderBlock(withWidget(false)), /Widget label must be a string/)
    assert.equal(renderer.renderBlock(withWidget('Valid')).dataset.blockType, block.type)
  } finally { renderer.destroy() }
})

for (const operation of ['renderBlock', 'render', 'renderTo']) {
  test(operation + ' checks a registered version before reading the block data property', async () => {
    const { EditorRenderer } = await import('@shelamkoff/rector-renderer')
    const { renderer, issues, projected } = fixture(EditorRenderer)
    let reads = 0
    const block = {
      id: 'mismatch', type: 'strict-version', dataVersion: 99,
      get data() {
        reads++
        throw new Error('incompatible data')
      },
    }
    const document = { version: '2.0.0', blocks: [block] }
    try {
      assert.throws(() => {
        if (operation === 'renderBlock') renderer.renderBlock(block)
        else if (operation === 'render') renderer.render(document)
        else renderer.renderTo(document, ownerDocument.createElement('main'))
      }, error => error.name === 'InvalidBlockDataError' && error.cause instanceof RangeError)
      assert.equal(reads, 0)
      assert.deepEqual(issues.map(issue => issue.reason), ['unsupported-data-version'])
      assert.equal(projected(), 0)
    } finally { renderer.destroy() }
  })

  for (const revisioned of [false, true]) {
    test(operation + ' rejects a registered mismatched version before traversing private payload (' +
      (revisioned ? 'producer revision' : 'unrevisioned') + ')', async () => {
      const { EditorRenderer } = await import('@shelamkoff/rector-renderer')
      const { renderer, issues, projected } = fixture(EditorRenderer)
      const container = ownerDocument.createElement('main')
      const goodBlock = { id: 'good', type: 'strict-version', dataVersion: 1, data: {}, revision: 'first' }
      let original = null
      if (operation === 'renderTo') {
        renderer.renderTo({ version: '2.0.0', blocks: [goodBlock] }, container)
        original = container.children[0].children[0]
      }
      let reads = 0
      const badData = {
        get secret() {
          reads++
          throw new Error('invalid-version data getter should never be read')
        },
      }
      const invalid = {
        id: 'bad', type: 'strict-version', dataVersion: 99, data: badData,
        ...(revisioned ? { revision: 'invalid-revision' } : {}),
      }
      try {
        assert.throws(() => {
          if (operation === 'renderBlock') renderer.renderBlock(invalid)
          else if (operation === 'render') renderer.render({ version: '2.0.0', blocks: [invalid] })
          else renderer.renderTo({ version: '2.0.0', blocks: [goodBlock, invalid] }, container)
        }, error => {
          assert.equal(error.name, 'InvalidBlockDataError')
          assert.equal(error.cause?.name, 'RangeError')
          assert.match(error.cause.message, /version/i)
          return true
        })
        assert.equal(reads, 0, 'unsupported schema version traversed its payload')
        assert.deepEqual(issues.map(issue => issue.reason), ['unsupported-data-version'])
        assert.equal(projected(), operation === 'renderTo' ? 1 : 0)
        if (operation === 'renderTo') {
          assert.equal(container.children[0].children[0], original,
            'failed late block changed the previously mounted editor DOM')
          assert.equal(container.children[0].children.length, 1)
        }
      } finally {
        renderer.destroy()
      }
    })
  }
}

for (const operation of ['render', 'renderTo']) {
  test(operation + ' captures all unrevisioned payloads before running the first renderer', async () => {
    const { EditorRenderer } = await import('@shelamkoff/rector-renderer')
    const renderer = new EditorRenderer({ injectStyles: false })
    const schema = {
      currentVersion: 1,
      createDefault() { return {} },
      encode(data) { return { dataVersion: 1, data } },
      decode(input) { return input },
    }
    const nextBlockData = { value: 'original' }
    let observed
    renderer.registerRenderer({
      type: 'early', schema,
      render() {
        // Render callbacks must not be able to change the later block's
        // already-admitted input before the renderer snapshots it.
        nextBlockData.value = 'mutated during first render'
        return ownerDocument.createElement('article')
      },
    })
    renderer.registerRenderer({
      type: 'late', schema,
      render(block) {
        observed = block.data.value
        return ownerDocument.createElement('article')
      },
    })
    const document = { version: '2.0.0', blocks: [
      { id: 'a', type: 'early', dataVersion: 1, data: {} },
      { id: 'b', type: 'late', dataVersion: 1, data: nextBlockData },
    ] }
    const container = ownerDocument.createElement('main')
    try {
      if (operation === 'render') renderer.render(document)
      else renderer.renderTo(document, container)
      assert.equal(observed, 'original',
        'an earlier renderer callback mutated an unrevisioned later input before ownership')
      assert.equal(nextBlockData.value, 'mutated during first render',
        'fixture did not perform the hostile mutation')
    } finally { renderer.destroy() }
  })
}

test('unchanged producer revision still skips deep data inspection after version admission', async () => {
  const { EditorRenderer } = await import('@shelamkoff/rector-renderer')
  const { renderer, projected } = fixture(EditorRenderer)
  const container = ownerDocument.createElement('main')
  const initial = { id: 'stable', type: 'strict-version', dataVersion: 1,
    revision: 'rev-1', data: {} }
  try {
    renderer.renderTo({ version: '2.0.0', blocks: [initial] }, container)
    const original = container.children[0].children[0]
    let reads = 0
    const opaque = new Proxy({}, {
      ownKeys() { reads++; throw new Error('unchanged revision must not clone data') },
      getOwnPropertyDescriptor() { reads++; throw new Error('unchanged revision must not inspect data') },
    })
    renderer.renderTo({ version: '2.0.0', blocks: [{ ...initial, data: opaque }] }, container)
    assert.equal(projected(), 1)
    assert.equal(reads, 0)
    assert.equal(container.children[0].children[0], original)
  } finally { renderer.destroy() }
})

for (const operation of ['render', 'renderTo']) {
  test(`${operation} clones unrevisioned block metadata once`, async () => {
    const { EditorRenderer } = await import('@shelamkoff/rector-renderer')
    const { renderer, projected } = fixture(EditorRenderer)
    const input = { version: '2.0.0', blocks: [
      { id: 'owned', type: 'strict-version', dataVersion: 1, data: {}, tunes: { captureProbe: true } },
    ] }
    let visits = 0
    const ownKeys = Reflect.ownKeys
    try {
      Reflect.ownKeys = value => {
        if (Object.hasOwn(value, 'captureProbe')) visits++
        return ownKeys(value)
      }
      if (operation === 'render') renderer.render(input)
      else renderer.renderTo(input, ownerDocument.createElement('main'))
      assert.equal(projected(), 1)
      assert.equal(visits, 1)
    } finally {
      Reflect.ownKeys = ownKeys
      renderer.destroy()
    }
  })
}

for (const operation of ['renderBlock', 'render', 'renderTo']) {
  test(operation + ': style acquisition cannot mutate unrevisioned renderer inputs', async () => {
    const { EditorRenderer } = await import('@shelamkoff/rector-renderer')
    const blockData = { value: 'committed' }
    const document = { version: '2.0.0', blocks: [
      { id: 'owned', type: 'style-snapshot', dataVersion: 1, data: blockData },
    ] }
    let styled = 0
    let rendered
    const originalHead = ownerDocument.head
    ownerDocument.head = {
      appendChild() {
        styled++
        blockData.value = 'mutated during link insertion'
      },
    }
    const renderer = new EditorRenderer({ injectStyles: true })
    renderer.registerRenderer({
      type: 'style-snapshot', styles: ['/private-style.css'],
      schema: {
        currentVersion: 1,
        createDefault() { return {} },
        encode(data) { return { dataVersion: 1, data } },
        decode(input) { return input },
      },
      render(block) {
        rendered = block.data.value
        return ownerDocument.createElement('article')
      },
    })
    try {
      if (operation === 'renderBlock') renderer.renderBlock(document.blocks[0])
      else if (operation === 'render') renderer.render(document)
      else renderer.renderTo(document, ownerDocument.createElement('main'))
      assert.equal(styled > 0, true, 'fixture never acquired the stylesheet')
      assert.equal(rendered, 'committed',
        'stylesheet insertion callback rewrote the renderer input before its JSON snapshot')
    } finally {
      renderer.destroy()
      ownerDocument.head = originalHead
    }
  })
}
