import { createEditor } from '../../../core/index.js'
import { createCarouselPlugin } from '../../../plugins/carousel/index.js'
import { test, equal, assert } from './harness.js'
import { clickNative, printable, dispatchKey, waitForStyles } from '../native-input-helpers.js'
import { carouselCaptionDocument, assertCarouselCaptions } from './carousel-caption-fixture.js'
import { createParagraphPlugin } from '../../../plugins/paragraph/index.js'

test('Carousel conversion preserves rich captions and literal image alternatives through history', () => {
  const input = carouselCaptionDocument(['<b>Caption</b>', ''])
  const alt = 'Example <i>label</i> &amp; 42'
  input.blocks[0].data.slides[1].alt = alt
  const holder = document.createElement('section')
  document.body.append(holder)
  const editor = createEditor({ holder, plugins: [createParagraphPlugin(), createCarouselPlugin()], data: input })
  try {
    const before = editor.save().blocks
    editor.blocks.convert('carousel', { type: 'paragraph' })
    const after = editor.save().blocks
    equal(after[0].type, 'paragraph')
    const field = holder.querySelector('[contenteditable="true"]')
    equal(field.textContent, 'Caption' + alt, 'Plain image text was interpreted as caption markup')
    equal(field.querySelector('b,strong')?.textContent, 'Caption')
    equal(field.querySelectorAll('br').length, 1)
    assert(editor.undo())
    equal(editor.save().blocks, before)
    assert(editor.redo())
    equal(editor.save().blocks, after)
  } finally { editor.destroy(); holder.remove() }
})

test('Carousel keeps the last native edit on each slide when navigating between captions', async () => {
  const input = carouselCaptionDocument(['Alpha', 'Bravo'])
  const holder = document.createElement('section')
  document.body.append(holder)
  const editor = createEditor({ holder, plugins: [createCarouselPlugin()], defaultBlock: 'carousel', data: input, injectStyles: true })
  const field = () => holder.querySelector('.oe-carousel-block__caption')
  const captions = () => editor.save().blocks[0].data.slides.map(slide => slide.caption)
  const typeAtEnd = async text => {
    await clickNative(field())
    await dispatchKey('End', 'End', 35)
    await printable(text)
  }
  try {
    await waitForStyles(document)
    await typeAtEnd('X')
    equal(captions(), ['AlphaX', 'Bravo'])
    await clickNative(holder.querySelector('.oe-carousel-block__nav--next'))
    equal(field().textContent, 'Bravo')
    await typeAtEnd('Y')
    equal(captions(), ['AlphaX', 'BravoY'], 'Typing on the second slide discarded the first edit')
    await clickNative(holder.querySelector('.oe-carousel-block__nav--prev'))
    equal(field().textContent, 'AlphaX', 'Returning to an edited slide must show its saved caption')
    equal(editor.undo(), true)
    equal(captions(), ['AlphaX', 'Bravo'])
    equal(editor.redo(), true)
    equal(captions(), ['AlphaX', 'BravoY'])
  } finally { editor.destroy(); holder.remove() }
})

test('Carousel native caption ampersand survives modes and one keyboard Undo/Redo in rendered output', async () => {
  const input = carouselCaptionDocument(['Alpha', 'Bravo']), holder = document.createElement('section')
  holder.style.width = '640px'; document.body.append(holder)
  const editor = createEditor({ holder, plugins: [createCarouselPlugin()], defaultBlock: 'carousel', data: input, injectStyles: true })
  const field = () => holder.querySelector('.oe-carousel-block__caption'), transactions = [], inputs = [], history = []
  editor.on('transaction:committed', event => transactions.push(event.action))
  holder.addEventListener('input', event => inputs.push({ trusted: event.isTrusted, type: event.inputType, data: event.data }))
  holder.addEventListener('keydown', event => { if (event.key.toLowerCase() === 'z') history.push(event.isTrusted) })
  try {
    await waitForStyles(document)
    equal(editor.save().blocks, input.blocks)
    editor.setReadOnly(true); equal(field().contentEditable, 'false')
    editor.setReadOnly(false); equal(field().contentEditable, 'true')
    equal(editor.save().blocks, input.blocks); equal(transactions, [])
    await assertCarouselCaptions(editor.save(), ['Alpha', 'Bravo'])
    const target = field(), tail = target.lastChild
    target.focus(); getSelection().setBaseAndExtent(tail, tail.length, tail, tail.length)
    await printable('&')
    equal(inputs, [{ trusted: true, type: 'insertText', data: '&' }])
    const edited = structuredClone(input.blocks); edited[0].data.slides[0].caption = 'Alpha&amp;'
    equal(editor.save().blocks, edited); equal(field().textContent, 'Alpha&')
    assert(field() === target && field().lastChild === tail)
    equal([getSelection().anchorNode === tail, getSelection().anchorOffset, getSelection().focusNode === tail, getSelection().focusOffset], [true, 6, true, 6])
    await assertCarouselCaptions(editor.save(), ['Alpha&', 'Bravo'])
    await dispatchKey('z', 'KeyZ', 90, 2)
    equal(editor.save().blocks, input.blocks); equal(field().textContent, 'Alpha')
    assert(!editor.canUndo && editor.canRedo)
    await assertCarouselCaptions(editor.save(), ['Alpha', 'Bravo'])
    await dispatchKey('z', 'KeyZ', 90, 10)
    equal(editor.save().blocks, edited); equal(field().textContent, 'Alpha&')
    assert(editor.canUndo && !editor.canRedo)
    await assertCarouselCaptions(editor.save(), ['Alpha&', 'Bravo'])
    equal(transactions, ['commit', 'undo', 'redo']); equal(history, [true, true])
    equal(input.blocks[0].data.slides[0].caption, 'Alpha')
  } finally { editor.destroy(); holder.remove() }
})
