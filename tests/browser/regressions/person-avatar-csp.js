import { createPersonPlugin } from '../../../plugins/person/index.js'
import { createParagraphPlugin } from '../../../plugins/paragraph/index.js'
import { EditorRenderer } from '../../../renderer/index.js'
import { test, make, equal, assert, pause } from './harness.js'

const png = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADElEQVR42mNk+M/wHwAF/gL+Av7lWQAAAABJRU5ErkJggg=='
const person = () => ({ id: 'person', type: 'person', dataVersion: 2, data: { persons: [
  { id: 'example', avatar: '', name: 'Example', role: '', bio: '', links: [] },
] } })
const file = () => new File([Uint8Array.from(atob(png), char => char.charCodeAt(0))], 'photo.png', { type: 'image/png' })
const avatar = editor => editor.save().blocks[0].data.persons[0].avatar

function chooseAvatar(editor) {
  let input
  const original = HTMLInputElement.prototype.click
  // Only the native OS chooser is replaced; the actual input/change handler,
  // File, reader, upload pipeline, editor commands and history remain real.
  HTMLInputElement.prototype.click = function () {
    if (this.type === 'file') input = this
    else original.call(this)
  }
  try { document.querySelector('.oe-person__avatar-upload').click() }
  finally { HTMLInputElement.prototype.click = original }
  assert(input, 'avatar action did not open its file chooser')
  const transfer = new DataTransfer()
  transfer.items.add(file())
  input.files = transfer.files
  input.dispatchEvent(new Event('change', { bubbles: true }))
}

async function until(check) {
  const deadline = performance.now() + 1000
  while (!check() && performance.now() < deadline) await pause(10)
}

export function register(enforced = false) {
  if (!enforced) {
    test('Person avatar action still opens the cropper without Trusted Types enforcement', async () => {
      let uploads = 0
      const editor = make([person()], { plugins: [createParagraphPlugin(), createPersonPlugin({ uploadFile: async () => {
        uploads++; return { url: 'https://example.test/photo.png' }
      } })] })
      chooseAvatar(editor)
      const cancel = document.querySelector('.oe-cropper-btn--cancel')
      assert(cancel, 'ordinary avatar upload lost its interactive cropper')
      cancel.click()
      await pause(20)
      equal(uploads, 0)
      equal(avatar(editor), '')
      equal(document.querySelectorAll('.oe-cropper-overlay').length, 0)
    })
    return
  }

  test('avatar CSP test page enforces TrustedHTML without a permissive default policy', () => {
    let blocked = false
    try { document.createElement('div').innerHTML = '<b>unsafe string</b>' }
    catch (error) { blocked = error instanceof TypeError }
    assert(blocked, 'test page is not enforcing Trusted Types')
    equal(window.trustedTypes.defaultPolicy, null)
  })

  for (const foreign of [false, true]) {
    test(`Person profiles retain navigation under Trusted Types${foreign ? ' in a same-origin frame' : ''}`, async () => {
      const frame = foreign ? document.createElement('iframe') : null
      if (frame) document.body.append(frame)
      const ownerDocument = frame?.contentDocument ?? document
      const holder = ownerDocument.createElement('section')
      holder.style.width = '320px'
      ownerDocument.body.append(holder)
      const block = person()
      block.data.persons.push({ id: 'second', name: 'Second person', avatar: '', role: '', bio: '', links: [] })
      const data = { version: '2.0.0', blocks: [block] }
      const renderer = new EditorRenderer({ blockTypes: ['person'] })
      try {
        // A same-origin about:blank frame inherits the creating page's policy.
        let blocked = false
        try { ownerDocument.createElement('template').innerHTML = '' }
        catch (error) { blocked = error instanceof ownerDocument.defaultView.TypeError }
        assert(blocked, 'Person fixture requires Trusted Types in its target document')
        equal(ownerDocument.defaultView.trustedTypes.defaultPolicy, null)

        renderer.renderTo(data, holder)
        const cards = [...holder.querySelectorAll('.editor-person__card')]
        equal(cards.map(card => card.textContent), ['Example', 'Second person'])
        await until(() => holder.querySelector('.editor-person__nav-btn'))
        const controls = [...holder.querySelectorAll('.editor-person__nav-btn')]
        equal(controls.map(control => control.ariaLabel), ['Previous person', 'Next person'])
        equal(controls.every(control => control.ownerDocument === ownerDocument), true)
        equal(cards.every(card => holder.contains(card)), true, 'mounting retains each profile node')
        const positions = () => [...holder.querySelectorAll('.carousel__slide')].map(slide => slide.style.transform)
        const before = positions()
        controls[1].focus()
        equal(ownerDocument.activeElement, controls[1])
        controls[1].click()
        await until(() => JSON.stringify(positions()) !== JSON.stringify(before))
        assert(JSON.stringify(positions()) !== JSON.stringify(before), 'Next did not scroll the Person profiles')

        renderer.destroy(holder)
        controls[1].click()
        await pause(20)
        equal(holder.childNodes.length, 0, 'retired controls left the holder empty')
      } finally {
        renderer.destroy()
        holder.remove()
        frame?.remove()
      }
    })
  }

  for (const mode of ['local', 'remote']) {
    test(`Person ${mode} avatar upload works under Trusted Types and remains undoable`, async () => {
      let uploaded
      const editor = make([person()], { plugins: [createParagraphPlugin(), createPersonPlugin(mode === 'remote'
        ? { uploadFile: async value => { uploaded = value; return { url: 'https://example.test/photo.png' } } }
        : {})] })
      chooseAvatar(editor)
      await until(() => avatar(editor) !== '')
      const expected = mode === 'remote' ? 'https://example.test/photo.png' : `data:image/png;base64,${png}`
      equal(avatar(editor), expected)
      equal(document.querySelectorAll('.oe-cropper-overlay').length, 0, 'incompatible cropper was mounted')
      if (mode === 'remote') {
        equal(uploaded.name, 'photo.png')
        equal(uploaded.type, 'image/png')
        equal(new Uint8Array(await uploaded.arrayBuffer()), Uint8Array.from(atob(png), char => char.charCodeAt(0)))
      }
      editor.undo(); equal(avatar(editor), '')
      editor.redo(); equal(avatar(editor), expected)
    })
  }

  test('Person pending avatar upload under Trusted Types cannot change replacement data', async () => {
    let finish, signal
    const editor = make([person()], { plugins: [createParagraphPlugin(), createPersonPlugin({ uploadFile: (_file, context) => {
      signal = context.signal; return new Promise(resolve => { finish = resolve })
    } })] })
    chooseAvatar(editor)
    await until(() => !!finish)
    assert(finish, 'upload did not reach the consumer')
    editor.render({ version: '2.0.0', blocks: [person()] })
    assert(signal.aborted, 'replacement did not cancel the previous avatar operation')
    finish({ url: 'https://example.test/stale.png' })
    await pause(20)
    equal(avatar(editor), '')
  })
}
