import { createEditor } from '../../../core/index.js'
import { createAttachesPlugin } from '../../../plugins/attaches/index.js'
import { createCarouselPlugin } from '../../../plugins/carousel/index.js'
import { createEmbedPlugin } from '../../../plugins/embed/index.js'
import { createGalleryPlugin } from '../../../plugins/gallery/index.js'
import { createImagePlugin } from '../../../plugins/image/index.js'
import { createParagraphPlugin } from '../../../plugins/paragraph/index.js'
import { createPersonPlugin } from '../../../plugins/person/index.js'
import { assert, blockElement, equal, make, para, pause, test } from './harness.js'

const image = 'data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7'
const retiredImage = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGPwKZz9HwAEvQJYppltbwAAAABJRU5ErkJggg=='

function supplyImageFile(picker, name) {
  const realm = picker.ownerDocument.defaultView
  const contents = Uint8Array.from(atob(retiredImage.split(',')[1]), character => character.charCodeAt(0))
  const transfer = new realm.DataTransfer()
  transfer.items.add(new realm.File([contents], name, { type: 'image/png' }))
  picker.files = transfer.files
  picker.dispatchEvent(new realm.Event('change', { bubbles: true }))
}

for (const factory of [createImagePlugin, createGalleryPlugin, createCarouselPlugin, createAttachesPlugin, createEmbedPlugin, createPersonPlugin]) {
  const { type } = factory()
  test(`Retired media: ${type} file picker cannot outlive an edit mode`, async () => {
    const frame = document.createElement('iframe')
    document.body.append(frame)
    const ownerDocument = frame.contentDocument
    const holder = ownerDocument.createElement('section')
    ownerDocument.body.append(holder)
    const uploads = []
    const definition = factory({
      resolvePreview: false,
      async uploadFile(file) {
        uploads.push(file.name)
        return { url: image, name: file.name, size: file.size }
      },
    })
    const defaults = definition.schema.createDefault()
    const data = type === 'embed' ? { ...defaults, service: 'vimeo', videoId: '12345' } : defaults
    let editor
    try {
      editor = createEditor({
        holder, injectStyles: false, inlineTools: [],
        plugins: [createParagraphPlugin(), definition],
        data: { version: '2.0.0', blocks: [{ id: 'media', type, dataVersion: definition.schema.currentVersion, data }] },
      })
      const before = editor.save().blocks
      const button = label => [...holder.querySelectorAll('button')]
        .find(element => element.textContent.trim() === label && !element.closest('[hidden]'))
      const pick = () => {
        if (type === 'embed') button('Cover').click()
        const upload = type === 'person' ? holder.querySelector('.oe-person__avatar-upload') : button('Upload')
        assert(upload, 'The media block has no active Upload button')
        upload.click()
        const picker = ownerDocument.body.querySelector('input[type="file"]')
        assert(picker, 'The Upload button did not open a file picker')
        return picker
      }
      const retired = pick()
      editor.setReadOnly(true)
      const leftMounted = retired.isConnected
      editor.setReadOnly(false)
      supplyImageFile(retired, 'retired.png')
      await pause()
      equal([leftMounted, uploads, editor.canUndo], [false, [], false])
      equal(editor.save().blocks, before)

      supplyImageFile(pick(), 'current.png')
      await pause()
      equal(uploads, ['current.png'])
      const after = editor.save().blocks
      assert(JSON.stringify(after) !== JSON.stringify(before), 'The current file did not reach the document')
      assert(editor.undo())
      equal(editor.save().blocks, before)
      assert(editor.redo())
      equal(editor.save().blocks, after)
    } finally { editor?.destroy(); frame.remove() }
  })
}

function avatarBlock(definition) {
  return { id: 'media', type: 'person', dataVersion: definition.schema.currentVersion, data: {
    persons: ['alpha', 'beta'].map(id => ({ id, name: id, role: '', bio: '', avatar: '', links: [] })),
  } }
}

function pickAvatar(root) {
  root.querySelector('.oe-person__avatar-upload').click()
  const picker = [...root.ownerDocument.body.querySelectorAll('input[type="file"]')].at(-1)
  assert(picker, 'The avatar control did not open a file picker')
  return picker
}

test('Retired media: removing a Person card dismisses its active avatar cropper', () => {
  const definition = createPersonPlugin()
  const editor = make([avatarBlock(definition)], { plugins: [createParagraphPlugin(), definition] })
  const before = editor.save().blocks
  supplyImageFile(pickAvatar(blockElement(editor, 'media')), 'crop.png')
  assert(document.querySelector('.oe-cropper-overlay'), 'The chosen image did not open the actual cropper')
  editor.blocks.update('media', current => ({ data: { persons: current.data.persons.slice(1) } }))
  equal(document.querySelector('.oe-cropper-overlay'), null, 'A removed person kept the cropper open')
  assert(editor.undo())
  equal(editor.save().blocks, before)
  equal(editor.canRedo, true)
})

test('Retired media: removing a Person card cancels only its avatar selection and upload', async () => {
  const frame = document.createElement('iframe')
  document.body.append(frame)
  const holder = frame.contentDocument.createElement('section')
  frame.contentDocument.body.append(holder)
  const uploads = new Map()
  const definition = createPersonPlugin({ uploadFile(file, { signal }) {
    return new Promise(resolve => { uploads.set(file.name, { signal, resolve }) })
  } })
  let editor
  try {
    editor = createEditor({ holder, injectStyles: false, inlineTools: [],
      plugins: [createParagraphPlugin(), definition],
      data: { version: '2.0.0', blocks: [avatarBlock(definition)] },
    })
    const before = editor.save().blocks
    supplyImageFile(pickAvatar(holder), 'alpha.png')
    const retiredPicker = pickAvatar(holder)
    holder.querySelector('[data-person-id="beta"] .oe-person__tab-select').click()
    supplyImageFile(pickAvatar(holder), 'beta.png')
    equal([...uploads.keys()], ['alpha.png', 'beta.png'])

    holder.querySelector('[data-person-id="alpha"] .oe-person__tab-remove').click()
    equal(editor.save().blocks[0].data.persons.map(person => person.id), ['beta'])
    equal([retiredPicker.isConnected, uploads.get('alpha.png').signal.aborted, uploads.get('beta.png').signal.aborted],
      [false, true, false])
    assert(editor.undo())
    supplyImageFile(retiredPicker, 'retired.png')
    uploads.get('alpha.png').resolve({ url: retiredImage })
    await pause()
    equal([...uploads.keys()], ['alpha.png', 'beta.png'])
    equal(editor.save().blocks, before)
    equal(editor.canRedo, true)

    uploads.get('beta.png').resolve({ url: image })
    await pause()
    const after = structuredClone(before)
    after[0].data.persons[1].avatar = image
    equal(editor.save().blocks, after)
    assert(editor.undo())
    equal(editor.save().blocks, before)
  } finally { editor?.destroy(); frame.remove() }
})

function undoRemoval(editor, before, actions) {
  equal(editor.save().blocks, before.slice(1), 'Removing the media block changed its sibling')
  equal([editor.canUndo, editor.canRedo], [true, false])
  equal(actions, ['commit'], 'The abort callbacks published an extra edit')
  assert(editor.undo())
  equal(editor.save().blocks, before)
  equal([editor.canUndo, editor.canRedo], [false, true])
  equal(actions, ['commit', 'undo'])
}

for (const duringReplacement of [false, true]) {
  const trigger = duringReplacement ? 'replacement cancellation' : 'block removal'
  test('Retired media: Embed source callback after ' + trigger, async () => {
    let editor, retiredSecond
    let aborts = 0
    let resolveFirst
    const calls = [], actions = []
    const definition = createEmbedPlugin({
      resolvePreview: false,
      actions: [
        { label: 'Library Primary', handler({ signal }) {
          calls.push('first')
          signal.addEventListener('abort', () => {
            aborts++
            if (duringReplacement) editor.blocks.remove('a')
            else retiredSecond.click()
          }, { once: true })
          return new Promise(resolve => { resolveFirst = resolve })
        } },
        { label: 'Library Secondary', handler() {
          calls.push('second')
          return { url: image }
        } },
      ],
    })
    editor = make([
      { id: 'a', type: 'embed', dataVersion: definition.schema.currentVersion,
        data: { ...definition.schema.createDefault(), service: 'vimeo', videoId: '12345' } },
      para('b', 'Unaffected'),
    ], { plugins: [createParagraphPlugin(), definition] })
    const button = label => [...blockElement(editor, 'a').querySelectorAll('button')]
      .find(element => element.textContent.trim() === label)
    const before = editor.save().blocks
    editor.on('transaction:committed', event => actions.push(event.action))
    button('Cover').click()
    retiredSecond = button('Library Secondary')
    assert(retiredSecond && !retiredSecond.closest('[hidden]'))
    button('Library Primary').click()
    equal(calls, ['first'])
    if (duringReplacement) {
      button('Cover').click()
      retiredSecond.click()
    } else editor.blocks.remove('a')
    await pause()
    equal(calls, ['first'], 'An action from the retired owner reached its provider')
    equal(aborts, 1)
    undoRemoval(editor, before, actions)

    resolveFirst({ url: retiredImage })
    await pause()
    equal(editor.save().blocks, before, 'The removed task updated the restored block')
    button('Cover').click()
    const currentSecond = button('Library Secondary')
    assert(currentSecond !== retiredSecond)
    retiredSecond.click()
    currentSecond.click()
    await pause()
    const after = structuredClone(before)
    after[0].data.cover = image
    equal(editor.save().blocks, after)
    equal(calls, ['first', 'second'])
    equal(actions, ['commit', 'undo', 'commit'])
    assert(editor.undo())
    equal(editor.save().blocks, before)
    equal([editor.canUndo, editor.canRedo], [false, true])
  })

  test('Retired media: Person link controls and file delivery after ' + trigger, async () => {
    const frame = document.createElement('iframe')
    document.body.append(frame)
    const ownerDocument = frame.contentDocument, realm = frame.contentWindow
    const holder = ownerDocument.createElement('section')
    ownerDocument.body.append(holder)
    const faults = [], calls = [], actions = []
    let editor, retiredAddLink, retiredAddPerson, pendingPicker, resolveFirst
    let aborts = 0
    const capture = event => {
      const error = event.error ?? event.reason
      faults.push({ channel: event.type, message: error?.message ?? event.message })
      event.preventDefault()
    }
    realm.addEventListener('error', capture)
    realm.addEventListener('unhandledrejection', capture)
    const definition = createPersonPlugin({
      uploadFile(file, { signal }) {
        calls.push(file.name)
        if (file.name !== 'first.png') return { url: image }
        signal.addEventListener('abort', () => {
          aborts++
          if (duringReplacement) editor.blocks.remove('a')
          else {
            retiredAddLink.click()
            retiredAddPerson.click()
            supplyImageFile(pendingPicker, 'retired.png')
          }
        }, { once: true })
        return new Promise(resolve => { resolveFirst = resolve })
      },
    })
    try {
      editor = createEditor({
        holder, injectStyles: false, inlineTools: [],
        plugins: [createParagraphPlugin(), definition],
        data: { version: '2.0.0', blocks: [
          { id: 'a', type: 'person', dataVersion: definition.schema.currentVersion,
            data: definition.schema.createDefault() },
          para('b', 'Unaffected'),
        ] },
      })
      const pick = () => {
        holder.querySelector('.oe-person__avatar-upload').click()
        const picker = ownerDocument.querySelector('input[type="file"]')
        assert(picker, 'The foreign document did not acquire its file picker')
        return picker
      }
      const before = editor.save().blocks
      editor.on('transaction:committed', event => actions.push(event.action))
      const initialPicker = pick()
      supplyImageFile(initialPicker, 'first.png')
      await pause()
      equal(calls, ['first.png'])
      retiredAddLink = holder.querySelector('.oe-person__link-add')
      retiredAddPerson = holder.querySelector('.oe-person__tab-add')
      assert(retiredAddLink && retiredAddPerson)
      pendingPicker = pick()
      assert(pendingPicker !== initialPicker)
      if (duringReplacement) supplyImageFile(pendingPicker, 'retired.png')
      else editor.blocks.remove('a')
      await pause()
      await pause()
      equal(aborts, 1)
      equal(calls, ['first.png'], 'A file from the retired owner reached its uploader')
      equal(ownerDocument.querySelector('input[type="file"]'), null)
      undoRemoval(editor, before, actions)

      resolveFirst({ url: retiredImage })
      await pause()
      equal(editor.save().blocks, before, 'The removed upload changed the restored person')
      retiredAddLink.click()
      retiredAddPerson.click()
      supplyImageFile(pick(), 'current.png')
      await pause()
      const after = structuredClone(before)
      after[0].data.persons[0].avatar = image
      equal(editor.save().blocks, after)
      equal(calls, ['first.png', 'current.png'])
      equal(actions, ['commit', 'undo', 'commit'])
      holder.querySelector('.oe-person__link-add').click()
      const links = editor.save().blocks[0].data.persons[0].links
      equal(links.map(link => ({ type: link.type, url: link.url })), [{ type: 'website', url: '' }])
      assert(editor.undo())
      equal(editor.save().blocks, after)
      assert(editor.undo())
      equal(editor.save().blocks, before)
      equal([editor.canUndo, editor.canRedo], [false, true])
      equal(faults, [], 'Retired Person controls produced browser exceptions')
    } finally { editor?.destroy(); frame.remove() }
  })
}
