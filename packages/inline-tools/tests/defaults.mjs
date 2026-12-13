import assert from 'node:assert/strict'
import test from 'node:test'
import { createDefaultInlineTools } from '@shelamkoff/rector-inline-tools'

test('default inline tool type filters reject inherited sparse entries without reading them', () => {
  let reads = 0
  const prototype = Object.create(Array.prototype)
  Object.defineProperty(prototype, '0', {
    configurable: true,
    get() { reads++; return 'bold' },
  })
  const types = []
  Object.setPrototypeOf(types, prototype)
  types.length = 1

  assert.throws(() => createDefaultInlineTools({ types }), /dense array/)
  assert.equal(reads, 0)
  assert.deepEqual(createDefaultInlineTools({ types: ['bold', 'italic'] }).map(tool => tool.type), ['bold', 'italic'])
})

test('default inline tool options ignore inherited configuration entries', () => {
  let reads = 0
  const prototype = {}
  Object.defineProperty(prototype, 'types', {
    configurable: true,
    get() { reads++; throw new Error('inherited inline tool option accessed') },
  })
  const options = Object.create(prototype)

  assert.doesNotThrow(() => createDefaultInlineTools(options))
  assert.equal(reads, 0)
  assert.throws(() => createDefaultInlineTools(null), /options must be an object/)
})


test('default inline preset exposes unique complete tool instances', () => {
  const tools = createDefaultInlineTools()
  const types = tools.map(tool => tool.type)
  assert.equal(types.length, 12)
  assert.equal(new Set(types).size, types.length)
  assert.deepEqual(types, [
    'bold','italic','strikethrough','link','code','marker',
    'bgcolor','fontSize','script','align','caseTransform','clearFormatting',
  ])
  for (const tool of tools) {
    assert.equal(typeof tool.type, 'string')
    assert.equal(typeof tool.title, 'string')
    assert.equal(typeof tool.toggle, 'function')
  }
})

test('default inline tool types use the initial dense indexed snapshot, not an overridden iterator', () => {
  const types = ['bold']
  Object.defineProperty(types, '0', { get() { types.push('italic'); return 'bold' } })
  types[Symbol.iterator] = () => { throw new Error('caller iterator must not run') }
  assert.deepEqual(createDefaultInlineTools({ types }).map(tool => tool.type), ['bold'])
  for (const length of [-1, 0.5, NaN, Infinity, '0', 0x100000000]) {
    const invalid = new Proxy(['bold'], {
      get(target, key, receiver) {
        if (key === 'length') return length
        return Reflect.get(target, key, receiver)
      },
    })
    assert.throws(() => createDefaultInlineTools({ types: invalid }), /valid array length/)
  }
})

// The preset is a public factory. These independent descriptors name the
// formatting and shortcut contracts, not the implementation's factory list.
test('built-in formatting controls retain their semantic tags, titles and shortcuts', () => {
  const tools = createDefaultInlineTools()
  const expected = [
    ['bold', 'Bold', 'b', 'Mod+B'],
    ['italic', 'Italic', 'i', 'Mod+I'],
    ['strikethrough', 'Strikethrough', 's', 'Mod+Shift+S'],
    ['link', 'Link', 'a', 'Mod+K'],
    ['code', 'Inline Code', 'code', 'Mod+Shift+M'],
    ['marker', 'Highlight', 'mark', 'Mod+Shift+H'],
  ]
  assert.deepEqual(tools.slice(0, 6).map(({ type, title, tag, shortcut }) => [type, title, tag, shortcut]), expected)
  assert.deepEqual(tools.slice(6).map(({ type, title }) => [type, title]), [
    ['bgcolor', 'Background'], ['fontSize', 'Font size'], ['script', 'Superscript'],
    ['align', 'Align left'], ['caseTransform', 'Toggle case'], ['clearFormatting', 'Clear formatting'],
  ])
})

test('preset routes each localized control to its own translation key', () => {
  const messages = {
    'inline.bold': 'Gras', 'inline.italic': 'Italique', 'inline.strikethrough': 'Barré',
    'inline.link': 'Lien', 'link.placeholder': 'Coller un lien', 'link.apply': 'Appliquer', 'link.unlink': 'Supprimer le lien',
    'inline.code': 'Code', 'inline.marker': 'Surlignage', 'inline.bgcolor': 'Arrière-plan', 'inline.fontSize': 'Taille',
    'inline.superscript': 'Exposant', 'inline.subscript': 'Indice', 'inline.script.none': 'Normal',
    'inline.align.left': 'À gauche', 'inline.align.center': 'Centrer', 'inline.align.right': 'À droite',
    'inline.align.justify': 'Justifier', 'inline.case': 'Casse', 'inline.clear': 'Effacer le format',
  }
  const tools = createDefaultInlineTools({ i18n: { t(key) {
    assert.ok(Object.hasOwn(messages, key), 'unexpected translation key: ' + key)
    return messages[key]
  } } })
  assert.deepEqual(tools.map(({ type, title }) => [type, title]), [
    ['bold', 'Gras'], ['italic', 'Italique'], ['strikethrough', 'Barré'], ['link', 'Lien'],
    ['code', 'Code'], ['marker', 'Surlignage'], ['bgcolor', 'Arrière-plan'], ['fontSize', 'Taille'],
    ['script', 'Exposant'], ['align', 'À gauche'], ['caseTransform', 'Casse'], ['clearFormatting', 'Effacer le format'],
  ])
  const link = tools.find(tool => tool.type === 'link')
  assert.equal(link.getTitle(false), 'Lien')
  assert.equal(link.getTitle(true), 'Supprimer le lien')
  const align = tools.find(tool => tool.type === 'align')
  for (const [textAlign, active, title] of [
    ['left', false, 'À gauche'], ['center', true, 'Centrer'], ['right', true, 'À droite'],
    ['justify', true, 'Justifier'], ['mixed', false, 'À gauche'],
  ]) {
    assert.equal(align.isActive({ textAlign }), active)
    assert.equal(align.getTitle(), title)
  }
})

test('selective presets create only requested unique tools and do not localize omitted tools', () => {
  const requested = ['marker', 'bold', 'marker']
  const before = [...requested]
  const messages = { 'inline.bold': 'Heavy', 'inline.marker': 'Marked' }
  const i18n = { t(key) {
    assert.ok(Object.hasOwn(messages, key), 'omitted tool was initialized: ' + key)
    return messages[key]
  } }
  assert.deepEqual(createDefaultInlineTools({ types: requested, i18n }).map(({ type, title }) => [type, title]), [
    ['bold', 'Heavy'], ['marker', 'Marked'],
  ])
  assert.deepEqual(requested, before)
  assert.deepEqual(createDefaultInlineTools({ types: [], i18n: { t() { throw new Error('Empty preset initialized a tool') } } }), [])
})

test('separate preset instances keep their alignment state and labels independent', () => {
  const [first] = createDefaultInlineTools({ types: ['align'] })
  const [second] = createDefaultInlineTools({ types: ['align'] })
  assert.equal(first.isActive({ textAlign: 'right' }), true)
  assert.equal(first.getTitle(), 'Align right')
  assert.equal(second.getTitle(), 'Align left')
  assert.equal(second.isActive({ textAlign: 'center' }), true)
  assert.equal(second.getTitle(), 'Align center')
  assert.equal(first.getTitle(), 'Align right')
})
