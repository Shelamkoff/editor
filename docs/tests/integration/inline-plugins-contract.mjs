import test from 'node:test'
import assert from 'node:assert/strict'

import { createColorSwatchPlugin } from '@shelamkoff/rector-plugin-color'
import { createColorSwatchRenderer } from '@shelamkoff/rector-renderer-color'
import { createMentionPlugin } from '@shelamkoff/rector-plugin-mention'
import { createMentionRenderer } from '@shelamkoff/rector-renderer-mention'

const factories = [
  ['color', createColorSwatchPlugin, createColorSwatchRenderer,
    { value: '#4357b4' }, { value: '  rgba(12, 34, 56, 0.5)  ' }, { value: 'rgba(12, 34, 56, 0.5)' }],
  ['mention', createMentionPlugin, createMentionRenderer,
    { id: '', name: '' }, { id: 'member:0042', name: ' Ada <draft> & 😀 ' }, { id: 'member:0042', name: ' Ada <draft> & 😀 ' }],
]

for (const [type, createPlugin, createRenderer, defaults, authored, expected] of factories) {
  const definition = createPlugin()
  const renderer = createRenderer()
  test(`${type} inline plugin and renderer expose the same current schema and immutable definition`, () => {
    assert.equal(definition.type, type)
    assert.equal(renderer.type, type)
    assert.strictEqual(renderer.schema, definition.schema)
    assert.equal(definition.schema.currentVersion, 1)
    assert.deepEqual(definition.schema.createDefault(), defaults)
    assert.equal(Object.isFrozen(definition), true)
  })

  // The shared schema identity is itself an explicit extension contract. Do
  // not run the same method twice on that object. Verify the editor encoder
  // and the renderer decoder against independent authored/wire witnesses.
  test(`${type} schema independently encodes and decodes the complete authored value`, () => {
    const input = structuredClone(authored)
    const encoded = definition.schema.encode(input)
    assert.deepEqual(encoded, { dataVersion: 1, data: expected })
    assert.deepEqual(input, authored)
    const wire = { dataVersion: 1, data: structuredClone(expected) }
    const decoded = renderer.schema.decode(wire)
    assert.deepEqual(decoded, { dataVersion: 1, data: expected })
    const key = type === 'color' ? 'value' : 'name'
    encoded.data[key] = 'Changed encoded result'
    decoded.data[key] = 'Changed decoded result'
    assert.deepEqual(input, authored, 'encode retained the caller payload')
    assert.deepEqual(wire, { dataVersion: 1, data: expected }, 'decode retained the caller payload')
  })
  test(`${type} renderer schema refuses unsupported versions without interpreting their payload`, () => {
    for (const dataVersion of [0, 2]) {
      let reads = 0
      assert.throws(() => renderer.schema.decode({ dataVersion, get data() { reads++; return expected } }), /version/i)
      assert.equal(reads, 0)
    }
    assert.throws(() => renderer.schema.decode({ data: expected }), /dataVersion/)
  })
}

for (const [type, createPlugin, createRenderer] of factories) {
  const invalid = type === 'color'
    ? [{ value: '' }, { value: 'not-a-color' }, { value: 42 }, {}]
    : [{ id: 42, name: 'Ada' }, { id: '42', name: 7 }, { name: 'Ada' }, { id: '42' }]
  test(`${type} rejects invalid saved values at both schema boundaries`, () => {
    const { schema: encoder } = createPlugin()
    const { schema: decoder } = createRenderer()
    for (const data of invalid) {
      assert.throws(() => encoder.encode(data), TypeError)
      assert.throws(() => decoder.decode({ dataVersion: 1, data }), TypeError)
    }
  })
}

test('Color menu insertion and plain-text projection keep their independent canonical values', () => {
  const plugin = createColorSwatchPlugin()
  assert.deepEqual(plugin.insertion.createInitial(), { kind: 'widget', data: { value: '#4357b4' } })
  const input = Object.freeze({ value: '#a1B2c3' })
  assert.equal(plugin.toText(input), '#a1B2c3')
})

// Test Rector's advertised matcher contract, not the implementation of the
// external CSS color parser. Each supported syntax must retain its author value.
for (const value of ['#AbC', '#a1B2c3', '#11223380', 'rgb(12, 34, 56)', 'rgba(12, 34, 56, 0.5)',
  'hsl(180, 50%, 50%)', 'hsla(180, 50%, 50%, 0.5)']) {
  test(`Color paste recognizes ${value} and preserves the matched value`, () => {
    const { paste } = createColorSwatchPlugin()
    assert.ok(paste.patterns.some(pattern => pattern.test(value)), 'a documented color literal did not match')
    assert.deepEqual(paste.fromMatch(value), { value })
    assert.equal(paste.patterns.some(pattern => pattern.test('prefix' + value)), false)
    assert.equal(paste.patterns.some(pattern => pattern.test(value + 'suffix')), false)
  })
}

test('Color paste declines an invalid candidate rather than persisting a fallback color', () => {
  const { paste } = createColorSwatchPlugin()
  assert.equal(paste.patterns.some(pattern => pattern.test('ordinary text')), false)
  assert.equal(paste.fromMatch('not-a-color'), null)
})

for (const trigger of ['@', '#', '🦊']) {
  test(`Mention preserves the configured ${trigger} trigger in insertion and plain-text projection`, () => {
    const options = { trigger }
    const plugin = createMentionPlugin(options)
    options.trigger = '!'
    assert.equal(plugin.trigger, trigger)
    assert.deepEqual(plugin.insertion.createInitial(), { kind: 'text', text: trigger })
    assert.equal(plugin.toText({ id: '42', name: 'Ada & 😀' }), trigger + 'Ada & 😀')
  })
}

// A narrow owner-document adapter records the renderer's output properties.
// This does not model CSS layout, browser parsing, or native widget behavior.
function outputDocument() {
  const document = {
    createElement(tagName) {
      const attrs = new Map(), children = []
      const events = new EventTarget()
      let text = ''
      return { ownerDocument: document, tagName: tagName.toUpperCase(), style: {}, dataset: {}, children,
        addEventListener: events.addEventListener.bind(events),
        dispatchEvent: events.dispatchEvent.bind(events),
        set textContent(value) { text = value; children.length = 0 },
        get textContent() { return text + children.map(child => child.textContent).join('') },
        append(...nodes) { children.push(...nodes) },
        setAttribute(name, value) { attrs.set(name, value) },
        getAttribute(name) { return attrs.get(name) ?? null },
      }
    },
  }
  return document
}

test('Color renderer exposes the saved sample, literal label and read-only focus behavior', () => {
  const ownerDocument = outputDocument()
  const renderer = createColorSwatchRenderer()
  const data = Object.freeze({ value: 'rgba(12, 34, 56, 0.5)' })
  const output = renderer.render('sample', data, { ownerDocument })
  assert.equal(output.ownerDocument, ownerDocument)
  assert.equal(output.textContent, 'rgba(12, 34, 56, 0.5)')
  assert.equal(output.dataset.value, 'rgba(12, 34, 56, 0.5)')
  assert.equal(output.getAttribute('aria-label'), 'rgba(12, 34, 56, 0.5)')
  assert.equal(output.tabIndex, -1)
  assert.ok(output.children.some(child => child.style.backgroundColor === 'rgba(12, 34, 56, 0.5)'),
    'the displayed swatch did not receive the saved color')
  assert.deepEqual(data, { value: 'rgba(12, 34, 56, 0.5)' })
})

test('The color renderer copies the displayed format through its owning document', async () => {
  const ownerDocument = outputDocument()
  const copied = []
  const clipboard = { async writeText(value) { assert.equal(this, clipboard); copied.push(value) } }
  ownerDocument.defaultView = { navigator: { clipboard } }
  const renderer = createColorSwatchRenderer()
  const data = Object.freeze({ value: 'rgba(12, 34, 56, 0.5)' })
  const output = renderer.render('sample', data, { ownerDocument })
  assert.equal(output.tagName, 'BUTTON')
  output.isConnected = true
  output.dispatchEvent(new Event('click', { cancelable: true }))
  await Promise.resolve()
  assert.deepEqual(copied, [data.value])
  assert.equal(output.children[1].textContent, data.value)
  assert.equal(output.children[2].textContent, 'Color copied')

  const linked = renderer.render('linked', data, { ownerDocument, insideLink: true })
  assert.equal(linked.tagName, 'SPAN')
  assert.equal(linked.textContent, data.value)
  assert.equal(linked.tabIndex, -1)
})

test('Mention renderer keeps the entity ID and literal label with its configured trigger', () => {
  const ownerDocument = outputDocument()
  const renderer = createMentionRenderer('🦊')
  const data = Object.freeze({ id: 'person-0042', name: 'Ada <draft> & 😀' })
  const output = renderer.render('widget-1', data, { ownerDocument })
  assert.equal(output.ownerDocument, ownerDocument)
  assert.equal(output.dataset.value, 'person-0042')
  assert.equal(output.textContent, '🦊Ada <draft> & 😀')
  assert.equal(output.tabIndex, -1)
  assert.deepEqual(data, { id: 'person-0042', name: 'Ada <draft> & 😀' })
})
