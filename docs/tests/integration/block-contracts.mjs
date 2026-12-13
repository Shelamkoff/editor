import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import test from 'node:test'
import { EditorRenderer } from '@shelamkoff/rector-renderer'
import { createParagraphPlugin } from '@shelamkoff/rector-plugin-paragraph'
import { createParagraphRenderer } from '@shelamkoff/rector-renderer-paragraph'
import { createHeadingPlugin } from '@shelamkoff/rector-plugin-heading'
import { createHeaderRenderer } from '@shelamkoff/rector-renderer-heading'
import { createListPlugin } from '@shelamkoff/rector-plugin-list'
import { createListRenderer } from '@shelamkoff/rector-renderer-list'
import { createQuotePlugin } from '@shelamkoff/rector-plugin-quote'
import { createQuoteRenderer } from '@shelamkoff/rector-renderer-quote'
import { createCodePlugin } from '@shelamkoff/rector-plugin-code'
import { createCodeRenderer } from '@shelamkoff/rector-renderer-code'
import { createImagePlugin } from '@shelamkoff/rector-plugin-image'
import { createImageRenderer } from '@shelamkoff/rector-renderer-image'
import { createEmbedPlugin } from '@shelamkoff/rector-plugin-embed'
import { createEmbedRenderer } from '@shelamkoff/rector-renderer-embed'
import { createGalleryPlugin } from '@shelamkoff/rector-plugin-gallery'
import { createGalleryRenderer } from '@shelamkoff/rector-renderer-gallery'
import { createCarouselPlugin } from '@shelamkoff/rector-plugin-carousel'
import { createCarouselRenderer } from '@shelamkoff/rector-renderer-carousel'
import { createChecklistPlugin } from '@shelamkoff/rector-plugin-checklist'
import { createChecklistRenderer } from '@shelamkoff/rector-renderer-checklist'
import { createWarningPlugin } from '@shelamkoff/rector-plugin-warning'
import { createWarningRenderer } from '@shelamkoff/rector-renderer-warning'
import { createRawPlugin } from '@shelamkoff/rector-plugin-raw'
import { createRawRenderer } from '@shelamkoff/rector-renderer-raw'
import { createPollPlugin } from '@shelamkoff/rector-plugin-poll'
import { createPollRenderer } from '@shelamkoff/rector-renderer-poll'
import { createPersonPlugin } from '@shelamkoff/rector-plugin-person'
import { createPersonRenderer } from '@shelamkoff/rector-renderer-person'
import { createAttachesPlugin } from '@shelamkoff/rector-plugin-attaches'
import { createAttachesRenderer } from '@shelamkoff/rector-renderer-attaches'
import { createLinkPreviewPlugin } from '@shelamkoff/rector-plugin-link-preview'
import { createLinkPreviewRenderer } from '@shelamkoff/rector-renderer-link-preview'
import { createTogglePlugin } from '@shelamkoff/rector-plugin-toggle'
import { createToggleRenderer } from '@shelamkoff/rector-renderer-toggle'
import { createColumnsPlugin } from '@shelamkoff/rector-plugin-columns'
import { createColumnsRenderer } from '@shelamkoff/rector-renderer-columns'
import { createSpoilerPlugin } from '@shelamkoff/rector-plugin-spoiler'
import { createSpoilerRenderer } from '@shelamkoff/rector-renderer-spoiler'
import { createDelimiterPlugin } from '@shelamkoff/rector-plugin-delimiter'
import { createDelimiterRenderer } from '@shelamkoff/rector-renderer-delimiter'
import { createTablePlugin } from '@shelamkoff/rector-plugin-table'
import { createTableRenderer } from '@shelamkoff/rector-renderer-table'
import { createTocPlugin, createTocSource } from '@shelamkoff/rector-toc-plugin'
import { createTocRenderer } from '@shelamkoff/rector-renderer-toc'
import { createColorSwatchPlugin } from '@shelamkoff/rector-plugin-color'
import { createMentionPlugin } from '@shelamkoff/rector-plugin-mention'

const blocks = [
  ['paragraph', createParagraphPlugin, createParagraphRenderer],
  ['heading', createHeadingPlugin, createHeaderRenderer],
  ['list', createListPlugin, createListRenderer],
  ['quote', createQuotePlugin, createQuoteRenderer],
  ['code', createCodePlugin, createCodeRenderer],
  ['image', createImagePlugin, createImageRenderer],
  ['embed', createEmbedPlugin, createEmbedRenderer],
  ['gallery', createGalleryPlugin, createGalleryRenderer],
  ['carousel', createCarouselPlugin, createCarouselRenderer],
  ['checklist', createChecklistPlugin, createChecklistRenderer],
  ['warning', createWarningPlugin, createWarningRenderer],
  ['raw', createRawPlugin, createRawRenderer],
  ['poll', createPollPlugin, createPollRenderer],
  ['person', createPersonPlugin, createPersonRenderer],
  ['attaches', createAttachesPlugin, createAttachesRenderer],
  ['linkPreview', createLinkPreviewPlugin, createLinkPreviewRenderer],
  ['toggle', createTogglePlugin, createToggleRenderer],
  ['columns', createColumnsPlugin, createColumnsRenderer],
  ['spoiler', createSpoilerPlugin, createSpoilerRenderer],
  ['delimiter', createDelimiterPlugin, createDelimiterRenderer],
  ['table', createTablePlugin, createTableRenderer],
]
const plugins = Object.fromEntries(blocks.map(([, create]) => [create.name, create]))

const readMessages = async lang => JSON.parse(await readFile(
  new URL('../../.vitepress/theme/demo/plugin-messages.' + lang + '.json', import.meta.url), 'utf8',
))
const [en, ru] = await Promise.all(['en', 'ru'].map(readMessages))
function localeKeys(locale) {
  return Object.keys(locale).filter(key => key !== '__lang').sort()
}

function assertLocaleKey(key,label) {
  assert.ok(Object.hasOwn(en,key), `${label} uses missing English locale key ${key}`)
  assert.ok(Object.hasOwn(ru,key), `${label} uses missing Russian locale key ${key}`)
}

test('English and Russian aggregate locales expose the same non-empty keys and no obsolete inline namespace', () => {
  assert.deepEqual(localeKeys(ru), localeKeys(en))
  for (const key of localeKeys(en)) {
    assert.equal(/^inline\.(color|mention)\./.test(key), false, `obsolete inline-plugin locale namespace returned: ${key}`)
    for (const [name, locale] of [['en', en], ['ru', ru]]) {
      const value = locale[key]
      if (typeof value === 'string') assert.ok(value.trim(), `${name}.${key} is empty`)
      else {
        assert.equal(typeof value, 'object', `${name}.${key} has an unsupported locale value`)
        assert.ok(
          Object.values(value).every(form => typeof form === 'string' && form.trim()),
          `${name}.${key} has an empty plural form`,
        )
      }
    }
  }
})

test('inline editor labels and status messages exist in both demo locales', () => {
  for (const definition of [createColorSwatchPlugin(), createMentionPlugin()]) {
    assertLocaleKey('inlinePlugin.' + definition.type + '.' + definition.label.key, definition.type)
  }
  assert.equal(en['inlinePlugin.mention.noResults'], 'No results found')
  assert.equal(ru['inlinePlugin.mention.noResults'], 'Ничего не найдено')
  assert.equal(en['inlinePlugin.mention.loading'], 'Loading...')
  assert.equal(ru['inlinePlugin.mention.loading'], 'Загрузка...')
})

const source = createTocSource()
test.after(() => source.destroy())
const toc = ['toc', () => createTocPlugin({ source }), () => createTocRenderer({ source })]
for (const [type, createPlugin, createRenderer] of [...blocks, toc]) {
  test(type + ' plugin and renderer have the same current schema and accept a round trip', () => {
    const definition = createPlugin()
    const renderer = createRenderer('contract', {})
    assert.equal(definition.type, type)
    if (type !== 'toc') assertLocaleKey('plugin.' + type + '.' + definition.label.key, type)
    assert.equal(typeof definition.setup, 'function', `${definition.type} must expose setup()`)
    assert.equal(typeof definition.schema?.createDefault, 'function', `${definition.type} must expose a schema`)
    assert.ok(Number.isSafeInteger(definition.schema.currentVersion) && definition.schema.currentVersion >= 1)
    const created = definition.schema.createDefault()
    const encoded = definition.schema.encode(created)
    assert.equal(encoded.dataVersion, definition.schema.currentVersion)
    const decoded = definition.schema.decode(encoded)
    assert.equal(decoded.dataVersion, definition.schema.currentVersion)
    assert.deepEqual(decoded.data, encoded.data, `${definition.type} default schema must exact-roundtrip`)
    assert.equal(renderer?.type, definition.type)
    assert.equal(typeof renderer?.render, 'function')
    assert.strictEqual(renderer?.schema, definition.schema, `${definition.type} editor and renderer must share one schema object`)
    assert.ok(Array.isArray(renderer?.styles), `${definition.type} renderer must publish a style URL list`)
    if (definition.capabilities?.formatting?.inlineTools) {
      assert.equal(typeof definition.schema.mapRichText, 'function', `${definition.type} schema must own rich-text traversal`)
    }
  })
}

test('all demo blocks register once and unknown block names remain absent', t => {
  const renderer = new EditorRenderer({ injectStyles: false })
  t.after(() => renderer.destroy())
  for (const [, , create] of blocks) renderer.registerRenderer(create('contract', {}))
  renderer.registerRenderer(createTocRenderer({ source }))
  assert.deepEqual([...renderer.getRegisteredTypes()].sort(), [...blocks.map(([type]) => type), 'toc'].sort())
  for (const key of ['missing', 'constructor', 'toString', '__proto__', 'hasOwnProperty']) {
    assert.equal(renderer.hasRenderer(key), false, key)
  }
})

test('structured clipboard capabilities produce valid selected and remaining current data', () => {
  const definitions = new Map(blocks.map(([type, create]) => [type, create()]))
  const cases = [
    ['list', {
      style: 'ordered',
      items: [{ id: 'i1', text: 'Alpha' }, { id: 'i2', text: 'Bravo' }],
    }, new Map([
      ['item:i1', { fieldKey: 'item:i1', before: 'Al', selected: 'pha', after: '', whole: false }],
      ['item:i2', { fieldKey: 'item:i2', before: '', selected: 'Br', after: 'avo', whole: false }],
    ])],
    ['checklist', {
      items: [{ id: 'i1', text: 'Alpha', checked: true }, { id: 'i2', text: 'Bravo', checked: false }],
    }, new Map([
      ['item:i1', { fieldKey: 'item:i1', before: 'Al', selected: 'pha', after: '', whole: false }],
      ['item:i2', { fieldKey: 'item:i2', before: '', selected: 'Br', after: 'avo', whole: false }],
    ])],
    ['columns', {
      layout: '1-1',
      columns: [{ id: 'c1', content: 'Alpha' }, { id: 'c2', content: 'Bravo' }],
    }, new Map([
      ['column:c1', { fieldKey: 'column:c1', before: 'Al', selected: 'pha', after: '', whole: false }],
      ['column:c2', { fieldKey: 'column:c2', before: '', selected: 'Br', after: 'avo', whole: false }],
    ])],
    ['table', {
      withHeadings: true,
      rows: [
        { id: 'r1', cells: [{ id: 'c11', text: 'A1' }, { id: 'c12', text: 'A2' }] },
        { id: 'r2', cells: [{ id: 'c21', text: 'B1' }, { id: 'c22', text: 'B2' }] },
      ],
    }, new Map([
      ['cell:r1:c11', { fieldKey: 'cell:r1:c11', before: '', selected: 'A1', after: '', whole: true }],
      ['cell:r2:c22', { fieldKey: 'cell:r2:c22', before: '', selected: 'B2', after: '', whole: true }],
    ])],
    ['quote', {
      text: 'First quote',
      caption: 'First caption',
    }, new Map([
      ['text', { fieldKey: 'text', before: 'Fi', selected: 'rst quote', after: '', whole: false }],
      ['caption', { fieldKey: 'caption', before: '', selected: 'First', after: ' caption', whole: false }],
    ])],
    ['warning', {
      title: 'Warning title',
      message: 'Warning message',
    }, new Map([
      ['title', { fieldKey: 'title', before: 'Warning ', selected: 'title', after: '', whole: false }],
      ['message', { fieldKey: 'message', before: '', selected: 'Warning', after: ' message', whole: false }],
    ])],
    ['toggle', {
      title: 'Toggle title',
      content: 'Toggle content',
      open: true,
    }, new Map([
      ['title', { fieldKey: 'title', before: 'Toggle ', selected: 'title', after: '', whole: false }],
      ['content', { fieldKey: 'content', before: '', selected: 'Toggle', after: ' content', whole: false }],
    ])],
    ['spoiler', {
      label: 'Spoiler label',
      content: 'Spoiler content',
    }, new Map([
      ['label', { fieldKey: 'label', before: 'Spoiler ', selected: 'label', after: '', whole: false }],
      ['content', { fieldKey: 'content', before: '', selected: 'Spoiler', after: ' content', whole: false }],
    ])],
  ]

  let id = 0
  for (const [type, data, fields] of cases) {
    const definition = definitions.get(type)
    assert.ok(definition, `missing structured plugin ${type}`)
    const clipboard = definition.capabilities?.clipboard
    assert.equal(typeof clipboard?.slice, 'function', `${type} must expose clipboard.slice()`)

    const result = clipboard.slice(data, {
      createId(prefix) { id++; return `${prefix}-contract-${id}` },
      field(key) { return fields.get(key) ?? null },
    })

    assert.ok(Array.isArray(result.parts) && result.parts.length > 0, `${type} clipboard slice has no parts`)
    for (const part of result.parts) {
      if (part.kind !== 'local-block') continue
      const encoded = definition.schema.encode(part.data)
      assert.equal(encoded.dataVersion, definition.schema.currentVersion)
      assert.deepEqual(definition.schema.decode(encoded).data, encoded.data)
    }
    if (result.remaining !== null) {
      const encoded = definition.schema.encode(result.remaining)
      assert.equal(encoded.dataVersion, definition.schema.currentVersion)
      assert.deepEqual(definition.schema.decode(encoded).data, encoded.data)
    }
  }
})

for (const [name, factory] of Object.entries(plugins)) {
  test(name + ' permits the host to replace built-in styles', () => {
    const ordinary = factory()
    assert.ok(ordinary.styles.length > 0)
    assert.deepEqual(factory({ injectStyles: false }).styles, [])
    const css = 'https://example.test/host.css'
    assert.deepEqual(factory({ injectStyles: false, css }).styles, [css])
  })
  test(name + ' appends custom CSS and snapshots style ownership', () => {
    const ordinary = factory()
    const config = { css: 'https://example.test/host.css' }
    const definition = factory(config)
    assert.deepEqual(definition.styles, [...ordinary.styles, config.css])
    assert.ok(Object.isFrozen(definition.styles))
    config.css = 'https://example.test/later.css'
    config.injectStyles = false
    assert.deepEqual(definition.styles, [...ordinary.styles, 'https://example.test/host.css'])
    assert.ok(!Object.isFrozen(config), 'Factory froze caller-owned configuration')
  })
}

test('Raw captures getter-backed style options once before validating and using them', () => {
  const reads = { injectStyles: 0, css: 0 }
  const config = {
    get injectStyles() {
      if (++reads.injectStyles > 1) throw new Error('injectStyles getter reread')
      return false
    },
    get css() {
      if (++reads.css > 1) throw new Error('css getter reread')
      return 'https://example.test/host.css'
    },
  }
  assert.deepEqual(createRawPlugin(config).styles, ['https://example.test/host.css'])
  assert.deepEqual(reads, { injectStyles: 1, css: 1 })
})

for (const [name, factory] of Object.entries(plugins)) {
  test(name + ' captures style getters once', () => {
    const reads = { injectStyles: 0, css: 0 }
    const config = {
      get injectStyles() {
        if (++reads.injectStyles > 1) throw new Error('injectStyles getter reread')
        return false
      },
      get css() {
        if (++reads.css > 1) throw new Error('css getter reread')
        return 'https://example.test/host.css'
      },
    }
    assert.deepEqual(factory(config).styles, ['https://example.test/host.css'])
    assert.deepEqual(reads, { injectStyles: 1, css: 1 })
    assert.ok(!Object.isFrozen(config))
  })
  test(name + ' ignores inherited style options without evaluating getters', () => {
    const prototype = {
      get injectStyles() { throw new Error('inherited injectStyles accessed') },
      get css() { throw new Error('inherited css accessed') },
    }
    const config = Object.create(prototype)
    assert.deepEqual(factory(config).styles, factory().styles)
  })
}

test('Paragraph validates its captured placeholder instead of rereading a getter', () => {
  let reads = 0
  plugins.createParagraphPlugin({
    get placeholder() {
      if (++reads > 1) throw new Error('placeholder getter reread')
      return 'Captured placeholder'
    },
  })
  assert.equal(reads, 1)
})

const arrayOptions = [
  ['createAttachesPlugin', 'actions'], ['createCarouselPlugin', 'actions'],
  ['createEmbedPlugin', 'actions'], ['createGalleryPlugin', 'actions'],
  ['createImagePlugin', 'actions'], ['createPersonPlugin', 'socialResolvers'],
]
for (const [name, key] of arrayOptions) {
  test(name + ' captures its ' + key + ' getter once', () => {
    let reads = 0
    const config = {
      get [key]() {
        if (++reads > 1) throw new Error(key + ' getter reread')
        return []
      },
    }
    assert.equal(plugins[name](config).type, plugins[name]().type)
    assert.equal(reads, 1)
  })
  test(name + ' ignores inherited ' + key + ' without running the getter', () => {
    const prototype = { get [key]() { throw new Error('inherited ' + key + ' accessed') } }
    assert.equal(plugins[name](Object.create(prototype)).type, plugins[name]().type)
  })
}
