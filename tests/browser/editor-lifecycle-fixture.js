import { createEditor } from '../../index.js'
import { textBlock } from './text-block.js'

const result = document.getElementById('result')

async function observeLifecycle() {
  const holder = document.getElementById('editor')
  const events = []
  const mount = name => createEditor({
    holder,
    plugins: [textBlock],
    injectStyles: false,
    onReady() { events.push(name + ':onReady') },
  })

  const first = mount('first')
  let replacement
  try {
    const unsubscribe = first.on('editor:ready', () => events.push('first:unsubscribed'))
    unsubscribe()
    first.on('editor:destroyed', () => events.push('first:destroyed'))
    first.on('editor:ready', () => {
      events.push('first:ready')
      first.destroy()
    })

    first.on('editor:ready', () => events.push('first:late-ready'))

    await Promise.resolve()
    const readyAfterDestroy = first.isReady
    const holderCleared = holder.childElementCount === 0

    replacement = mount('next')
    replacement.on('editor:ready', () => events.push('next:ready'))
    await Promise.resolve()

    return {
      events,
      readyAfterDestroy,
      holderCleared,
      remounted: replacement.isReady && holder.childElementCount === 1,
    }
  } finally {
    first.destroy()
    replacement?.destroy()
  }
}

observeLifecycle().then(
  observations => { result.textContent = JSON.stringify(observations) },
  error => { result.textContent = JSON.stringify({ fixtureError: String(error) }) },
)
