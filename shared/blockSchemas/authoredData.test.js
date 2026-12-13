import test from 'node:test'
import assert from 'node:assert/strict'
import { getBuiltInBlockDataSchema } from './index.js'

// Independent, nonempty authored fixtures for the public wire-data contract.
// Never obtain expected data from createDefault(), encode(), or mapRichText().
const cases = [
  ['paragraph', 2, { text: '<b>Paragraph</b>' }, [
    ['text', '<b>Paragraph</b>', '<i>Revised paragraph</i>'],
  ], { text: '<i>Revised paragraph</i>' }],
  ['heading', 2, { text: 'Title', level: 5 }, [
    ['text', 'Title', '<b>Heading</b>'],
  ], { text: '<b>Heading</b>', level: 5 }],
  ['quote', 1, { text: '<b>Quotation</b>', caption: 'Author' }, [
    ['text', '<b>Quotation</b>', '<i>Quoted text</i>'],
    ['caption', 'Author', '<b>Attribution</b>'],
  ], { text: '<i>Quoted text</i>', caption: '<b>Attribution</b>' }],
  ['warning', 1, { title: 'Notice', message: '<b>Details</b>' }, [
    ['title', 'Notice', '<i>Attention</i>'],
    ['message', '<b>Details</b>', 'Revised message'],
  ], { title: '<i>Attention</i>', message: 'Revised message' }],
  ['toggle', 1, { title: 'Expand', content: '<b>Body</b>', open: true }, [
    ['title', 'Expand', '<b>Section</b>'],
    ['content', '<b>Body</b>', '<i>New body</i>'],
  ], { title: '<b>Section</b>', content: '<i>New body</i>', open: true }],
  ['spoiler', 1, { label: 'Reveal', content: '<i>Hidden</i>' }, [
    ['label', 'Reveal', '<b>Reveal answer</b>'],
    ['content', '<i>Hidden</i>', 'Answer'],
  ], { label: '<b>Reveal answer</b>', content: 'Answer' }],
  ['raw', 1, { html: '<article><p>Literal &amp; text</p></article>' }, []],
  ['code', 1, { code: 'const tag = "<b>literal</b>";\n', language: 'javascript' }, []],
  ['delimiter', 1, {}, []],
  ['list', 2, { style: 'ordered', items: [{ id: 'later', text: 'Alpha' }, { id: 'earlier', text: '<b>Bravo</b>' }] }, [
    ['item:later', 'Alpha', '<i>First</i>'],
    ['item:earlier', '<b>Bravo</b>', '<b>Second</b>'],
  ], { style: 'ordered', items: [{ id: 'later', text: '<i>First</i>' }, { id: 'earlier', text: '<b>Second</b>' }] }],
  ['checklist', 2, { items: [{ id: 'done', text: 'Complete', checked: true }, { id: 'todo', text: 'Pending', checked: false }] }, [
    ['item:done', 'Complete', '<b>Finished</b>'],
    ['item:todo', 'Pending', '<i>Next</i>'],
  ], { items: [{ id: 'done', text: '<b>Finished</b>', checked: true }, { id: 'todo', text: '<i>Next</i>', checked: false }] }],
  ['columns', 2, { layout: '2-1', columns: [{ id: 'wide', content: '<b>Wide</b>' }, { id: 'narrow', content: 'Side' }] }, [
    ['column:wide', '<b>Wide</b>', 'Main'],
    ['column:narrow', 'Side', '<i>Aside</i>'],
  ], { layout: '2-1', columns: [{ id: 'wide', content: 'Main' }, { id: 'narrow', content: '<i>Aside</i>' }] }],
  // The unescaped concatenations of the first cells' row/cell IDs collide.
  // The percent-containing second cells also distinguish literal escapes.
  ['table', 2, { withHeadings: true, rows: [
    { id: 'a:b', cells: [{ id: 'c', text: 'One' }, { id: '%3A', text: 'Two' }] },
    { id: 'a', cells: [{ id: 'b:c', text: 'Three' }, { id: ':', text: 'Four' }] },
  ] }, [
    ['cell:a%3Ab:c', 'One', '<b>First</b>'],
    ['cell:a%3Ab:%253A', 'Two', 'Second'],
    ['cell:a:b%3Ac', 'Three', '<i>Third</i>'],
    ['cell:a:%3A', 'Four', 'Fourth'],
  ], { withHeadings: true, rows: [
    { id: 'a:b', cells: [{ id: 'c', text: '<b>First</b>' }, { id: '%3A', text: 'Second' }] },
    { id: 'a', cells: [{ id: 'b:c', text: '<i>Third</i>' }, { id: ':', text: 'Fourth' }] },
  ] }],
]

const image = { file: { url: '/photo.jpg', width: 640, height: 360 }, caption: '<b>Photo</b>',
  withBorder: true, expanded: true, withBackground: false, styles: { width: '75%', margin: 'auto' } }
cases.push(['image', 1, image, [['caption', '<b>Photo</b>', '<i>Image caption</i>']],
  { ...image, caption: '<i>Image caption</i>' }])

test('Embed accepts an empty draft or a complete provider and video identifier pair', () => {
  const schema = getBuiltInBlockDataSchema('embed')
  for (const data of [
    { videoId: '12345' }, { service: 'vimeo' }, { service: '', videoId: '12345' },
    { service: 'youtube', videoId: '' }, { service: 'vimeo', videoId: 12345 },
  ]) {
    assert.throws(() => schema.decode({ dataVersion: 1, data }), TypeError)
    assert.throws(() => schema.encode(data), TypeError)
  }
  const draft = { service: '', videoId: '', caption: 'Draft', cover: '', title: '', duration: '' }
  assert.deepEqual(schema.decode({ dataVersion: 1, data: draft }).data, draft)
})

const embed = { service: 'youtube', videoId: 'dQw4w9WgXcQ', caption: 'Clip', cover: '/cover.jpg',
  title: '<b>Literal video title</b>', duration: '3:33' }
cases.push(['embed', 1, embed, [['caption', 'Clip', '<i>Video caption</i>']],
  { ...embed, caption: '<i>Video caption</i>' }])
test('Link Preview requires its URL field even when metadata is already available', () => {
  const schema = getBuiltInBlockDataSchema('linkPreview')
  for (const data of [{ title: 'Article' }, { title: 'Article', url: null }, { url: { href: 'https://example.com' } }]) {
    assert.throws(() => schema.decode({ dataVersion: 1, data }), TypeError)
    assert.throws(() => schema.encode(data), TypeError)
  }
  assert.equal(schema.decode({ dataVersion: 1, data: { url: '' } }).data.url, '')
})

cases.push(['linkPreview', 1, { url: 'https://example.com/article', title: '<b>Literal title</b>',
  description: 'Literal description', image: '/preview.jpg', favicon: '/icon.png', domain: 'example.com', template: 'split' }, []])
cases.push(['attaches', 2, { variant: 'g', files: [
  { id: 'manual', url: '/guide.pdf', name: 'Guide <draft>.pdf', extension: 'pdf', size: 12345 },
  { id: 'data', url: '/data.csv', name: 'Data.csv', extension: 'csv', size: 0 },
] }, []])

test('Attaches preserves an empty file but rejects missing or invalid file metadata', () => {
  const schema = getBuiltInBlockDataSchema('attaches')
  const file = { id: 'empty', url: '/README', name: 'README', extension: '', size: 0 }
  const input = { files: [file], variant: 'f' }
  assert.deepEqual(schema.decode({ dataVersion: 2, data: input }).data, input)
  for (const [key, value] of [['name', 7], ['extension', false], ['size', -1], ['size', '2048']]) {
    const { [key]: ignored, ...missing } = file
    for (const entry of [missing, { ...file, [key]: value }]) {
      const data = { ...input, files: [entry] }
      assert.throws(() => schema.decode({ dataVersion: 2, data }), new RegExp(key))
      assert.throws(() => schema.encode(data), new RegExp(key))
    }
  }
})

const gallery = { layout: 'masonry', styles: { gap: '8px' },
  options: { loop: false, zoom: true, navigation: false, captions: true, fullscreen: false, thumbnails: true, autoplayInterval: 2500 },
  images: [{ id: 'hero', url: '/hero.jpg', caption: 'Hero' }, { id: 'detail', url: '/detail.jpg', caption: '<b>Detail</b>' }] }
cases.push(['gallery', 2, gallery, [
  ['image:hero:caption', 'Hero', '<i>Lead</i>'],
  ['image:detail:caption', '<b>Detail</b>', 'Close-up'],
], { ...gallery, images: [{ id: 'hero', url: '/hero.jpg', caption: '<i>Lead</i>' }, { id: 'detail', url: '/detail.jpg', caption: 'Close-up' }] }])

test('Gallery requires a positive autoplay interval and omits the setting when disabled', () => {
  const schema = getBuiltInBlockDataSchema('gallery')
  for (const autoplayInterval of [0, -1, '5000', null]) {
    const data = { ...gallery, options: { autoplayInterval } }
    assert.throws(() => schema.decode({ dataVersion: 2, data }), /autoplayInterval/)
    assert.throws(() => schema.encode(data), /autoplayInterval/)
  }
  const disabled = schema.decode({ dataVersion: 2, data: { ...gallery, options: {} } })
  assert.equal(Object.hasOwn(disabled.data.options, 'autoplayInterval'), false)
})

const person = { persons: [
  { id: 'author', avatar: '/author.png', name: 'Alice', role: '<b>Writer</b>', bio: 'Biography',
    links: [{ id: 'web', type: 'website', url: 'https://example.com/alice' }] },
  { id: 'editor', avatar: '/editor.png', name: 'Bob', role: 'Editor', bio: '<i>Profile</i>',
    links: [{ id: 'web', type: 'website', url: 'https://example.com/bob' }] },
] }
cases.push(['person', 2, person, [
  ['person:author:name', 'Alice', '<b>Alice A.</b>'],
  ['person:author:role', '<b>Writer</b>', 'Author'],
  ['person:author:bio', 'Biography', '<i>About Alice</i>'],
  ['person:editor:name', 'Bob', '<b>Bob B.</b>'],
  ['person:editor:role', 'Editor', 'Reviewer'],
  ['person:editor:bio', '<i>Profile</i>', 'About Bob'],
], { persons: [
  { ...person.persons[0], name: '<b>Alice A.</b>', role: 'Author', bio: '<i>About Alice</i>' },
  { ...person.persons[1], name: '<b>Bob B.</b>', role: 'Reviewer', bio: 'About Bob' },
] }])

test('Person distinguishes an empty link draft from a missing or malformed link field', () => {
  const schema = getBuiltInBlockDataSchema('person')
  const profile = link => ({ persons: [{ ...person.persons[0], links: [{ id: 'web', ...link }] }] })
  const draft = profile({ type: 'website', url: '' })
  assert.deepEqual(schema.decode({ dataVersion: 2, data: draft }).data, draft)
  for (const link of [{ type: 'website' }, { type: 'website', url: 123 }, { url: '/author' }, { url: '/author', type: null }]) {
    const data = profile(link)
    assert.throws(() => schema.decode({ dataVersion: 2, data }), TypeError)
    assert.throws(() => schema.encode(data), TypeError)
  }
})

const poll = { pollId: 'survey', question: '<b>Choose</b>', type: 'multiple', resultsMode: 'afterVote',
  options: [{ id: 'first', text: 'Alpha' }, { id: 'second', text: 'Bravo' }], initialResults: {
    total: 1, options: [{ id: 'first', votes: 1 }, { id: 'second', votes: 1 }], revision: '3', currentUserVote: ['first', 'second'],
    votersTotal: 1, voters: [{ id: 'voter', name: '<b>Literal voter</b>', avatar: '/voter.png', optionIds: ['first', 'second'] }],
  } }
test('Poll never infers a persisted ballot count from multiple selections', () => {
  const schema = getBuiltInBlockDataSchema('poll')
  const options = [{ id: 'first', votes: 1 }, { id: 'second', votes: 1 }]
  const ballot = { ...poll, initialResults: { total: 1, options } }
  assert.deepEqual(schema.decode({ dataVersion: 1, data: ballot }).data, ballot)
  for (const initialResults of [null, { options }, { options, total: -1 }, { options, total: 1.5 },
    { options, total: '1' }, { total: 1 }, { total: 1, options: {} }]) {
    const data = { ...poll, initialResults }
    assert.throws(() => schema.decode({ dataVersion: 1, data }), /initialResults/)
    assert.throws(() => schema.encode(data), /initialResults/)
  }
})

cases.push(['poll', 1, poll, [
  ['question', '<b>Choose</b>', 'Vote'], ['option:first', 'Alpha', '<i>A</i>'], ['option:second', 'Bravo', '<b>B</b>'],
], { ...poll, question: 'Vote', options: [{ id: 'first', text: '<i>A</i>' }, { id: 'second', text: '<b>B</b>' }] }])

test('Carousel requires an explicit supported slide type even when a media URL is present', () => {
  const schema = getBuiltInBlockDataSchema('carousel')
  for (const fields of [{}, { type: 'audio' }, { type: null }]) {
    const data = { slides: [{ id: 'media', src: '/sample.mp4', ...fields }], options: {} }
    assert.throws(() => schema.decode({ dataVersion: 1, data }), /slide type/i)
    assert.throws(() => schema.encode(data), /slide type/i)
  }
})

const carousel = { options: { loop: false, autoplay: true, autoplayDelay: 1250, navigation: false, pagination: true, thumbnails: true }, slides: [
  { id: 'photo', type: 'image', src: '/photo.jpg', alt: '<b>Literal alternative</b>', caption: 'Photo', lazy: false, meta: { rank: 1, tags: ['hero'] } },
  { id: 'clip', type: 'video', src: '/clip.mp4', poster: '/poster.jpg', alt: 'Clip', caption: '<b>Video</b>', thumb: '/thumb.jpg' },
  { id: 'html', type: 'html', html: '<article>Literal markup</article>', caption: 'HTML' },
] }
cases.push(['carousel', 1, carousel, [
  ['slide:photo:caption', 'Photo', '<i>Still</i>'], ['slide:clip:caption', '<b>Video</b>', 'Motion'], ['slide:html:caption', 'HTML', '<b>Markup caption</b>'],
], { ...carousel, slides: [
  { ...carousel.slides[0], caption: '<i>Still</i>' }, { ...carousel.slides[1], caption: 'Motion' }, { ...carousel.slides[2], caption: '<b>Markup caption</b>' },
] }])

// Verify encode and decode separately, using the same independent canonical
// record. A matching defect in both directions must not pass a round trip.
for (const [type, dataVersion, data, fields, mapped = data] of cases) {
  const schema = getBuiltInBlockDataSchema(type)
  const wire = { dataVersion, data }
  test(`${type} schema encodes and decodes the complete authored record independently`, () => {
    const local = structuredClone(data)
    const encoded = schema.encode(local)
    assert.deepEqual(encoded, wire)
    assert.deepEqual(local, data)
    const input = structuredClone(wire)
    assert.deepEqual(schema.decode(input), wire)
    assert.deepEqual(input, wire)
  })
  test(`${type} schema transforms exactly its declared rich-text fields and preserves the remaining data`, () => {
    const input = structuredClone(data)
    const calls = []
    const actual = schema.mapRichText(input, (html, key) => {
      calls.push([key, html])
      const field = fields.find(entry => entry[0] === key)
      assert.ok(field, `Unexpected rich-text field ${key}`)
      assert.equal(html, field[1], `Unexpected source for ${key}`)
      return field[2]
    })
    assert.deepEqual(calls, fields.map(([key, html]) => [key, html]))
    assert.deepEqual(actual, mapped)
    assert.deepEqual(input, data)
  })
}

test('Image requires file.url and preserves an explicitly empty authoring state', () => {
  const schema = getBuiltInBlockDataSchema('image')
  for (const data of [{ url: '/photo.jpg' }, { file: '/photo.jpg' }, { file: {} }, { file: { url: 17 } }]) {
    assert.throws(() => schema.decode({ dataVersion: 1, data }), TypeError)
    assert.throws(() => schema.encode(data), TypeError)
  }
  assert.deepEqual(schema.decode({ dataVersion: 1, data: { file: { url: '' } } }).data.file, { url: '' })
})

test('image and gallery retain every own string key in a serialized style map', () => {
  const styles = JSON.parse('{"__proto__":"custom","constructor":"label","margin":"auto"}')
  for (const [type, dataVersion, data] of [['image', 1, image], ['gallery', 2, gallery]]) {
    const schema = getBuiltInBlockDataSchema(type)
    const input = { ...data, styles }
    assert.deepEqual(schema.decode({ dataVersion, data: input }).data.styles, styles)
    assert.deepEqual(schema.encode(input).data.styles, styles)
  }
})

// A link ID is scoped to its person; two people above deliberately share it.
// Duplicating it inside one person or duplicating person IDs is invalid.
for (const [name, invalid, message] of [
  ['person ID', { persons: [person.persons[0], { ...person.persons[1], id: 'author' }] }, /Duplicate person id/],
  ['link ID', { persons: [{ ...person.persons[0], links: [...person.persons[0].links, { id: 'web', type: 'website', url: 'https://example.com/other' }] }] }, /Duplicate person link id/],
]) {
  test(`Person schema rejects duplicate ${name} in both local and wire data`, () => {
    const schema = getBuiltInBlockDataSchema('person')
    const before = structuredClone(invalid)
    assert.throws(() => schema.encode(invalid), message)
    assert.throws(() => schema.decode({ dataVersion: 2, data: invalid }), message)
    assert.deepEqual(invalid, before)
  })
}
