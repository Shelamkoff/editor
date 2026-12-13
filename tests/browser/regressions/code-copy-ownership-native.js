import { EditorRenderer } from '../../../renderer/standalone.js'
import { createCodeRenderer } from '../../../renderer/renderers/code/index.js'
import { clickNative } from '../native-input-helpers.js'
import { assert, equal, pause, test } from './harness.js'

const source = 'const answer = 42;'
const success = 'editor-code__copy--success'

function copyFixture() {
  const writes = [], clicks = []
  const clipboardDescriptor = Object.getOwnPropertyDescriptor(navigator, 'clipboard')
  Object.defineProperty(navigator, 'clipboard', {
    configurable: true,
    value: { writeText(text) {
      return new Promise(resolve => writes.push({ text, resolve }))
    } },
  })

  const renderer = new EditorRenderer({ injectStyles: false })
  renderer.registerRenderer(createCodeRenderer('editor', {}))
  const holder = document.createElement('section')
  document.body.append(holder)
  const data = Object.freeze({ version: '2.0.0', blocks: Object.freeze([
    Object.freeze({ id: 'code', type: 'code', dataVersion: 1, data: Object.freeze({ code: source, language: 'plaintext' }) }),
  ]) })
  renderer.renderTo(data, holder)
  const bar = holder.querySelector('.editor-code__bar')
  const button = bar.querySelector('.editor-code__copy')
  button.addEventListener('click', event => clicks.push(event.isTrusted))
  return {
    holder, renderer, bar, button, writes, clicks,
    dispose() {
      try { renderer.destroy() }
      finally {
        holder.remove()
        if (clipboardDescriptor) Object.defineProperty(navigator, 'clipboard', clipboardDescriptor)
        else delete navigator.clipboard
      }
    },
  }
}

async function startCopy(h) {
  await clickNative(h.button)
  equal(h.clicks, [true], 'Copy did not receive exactly one trusted click')
  equal(h.writes.map(request => request.text), [source], 'Clipboard provider received the wrong source')
}

test('Code preview shows and resets copy feedback after a trusted click', async () => {
  const h = copyFixture()
  try {
    const initialIcon = h.button.innerHTML
    await startCopy(h)
    h.writes[0].resolve()
    await pause()
    assert(h.button.classList.contains(success))
    assert(h.button.innerHTML !== initialIcon)
    await pause(2100)
    equal(h.button.innerHTML, initialIcon)
    assert(!h.button.classList.contains(success))
    equal(h.holder.querySelector('.editor-code__content').textContent, source)
  } finally { h.dispose() }
})

test('Code preview disposal retires pending copy feedback', async () => {
  const h = copyFixture()
  try {
    const initialIcon = h.button.innerHTML
    await startCopy(h)
    h.renderer.destroy(h.holder)
    h.writes[0].resolve()
    await pause()
    equal(h.button.innerHTML, initialIcon)
    assert(!h.button.classList.contains(success))
  } finally { h.dispose() }
})

for (const adopted of ['button', 'bar']) {
  for (const phase of ['pending success', 'scheduled reset']) {
    test('Code preview ' + phase + ' leaves a moved ' + adopted + ' alone', async () => {
      const h = copyFixture(), foreign = document.createElement('aside')
      document.body.append(foreign)
      try {
        await startCopy(h)
        if (phase === 'scheduled reset') {
          h.writes[0].resolve()
          await pause()
          assert(h.button.classList.contains(success))
        }
        foreign.append(h[adopted])
        h.button.innerHTML = '<b>New copy control owner</b>'
        const html = foreign.innerHTML
        if (phase === 'pending success') h.writes[0].resolve()
        await pause(phase === 'scheduled reset' ? 2100 : 50)
        equal(foreign.innerHTML, html, 'Copy feedback repainted another owner')
      } finally { h.dispose(); foreign.remove() }
    })
  }
}
