import { createEditor } from '../../index.js'
import { textBlock } from './text-block.js'

const holder = document.getElementById('editor')
const result = document.getElementById('result')

function observeRollback() {
  const marker = document.createElement('span')
  marker.textContent = 'Previous content'
  const note = document.createTextNode('Preserved text node')
  holder.append(marker, note)

  const events = []
  let popupMounted = null
  let popupCleanups = 0
  let failure
  const block = {
    ...textBlock,
    setup(context) {
      context.signal.addEventListener('abort', () => events.push('abort'), { once: true })
      const runtime = textBlock.setup(context)
      return {
        ...runtime,
        destroy() {
          events.push('block:' + context.signal.aborted)
          runtime.destroy()
        },
      }
    },
  }

  const defineInline = (type, setup) => ({
    type,
    label: { key: 'title', fallback: type },
    icon: '',
    schema: textBlock.schema,
    setup,
  })
  const registered = type => defineInline(type, context => ({
    create() { throw new Error('No widget should mount during registration') },
    destroy() {
      events.push(type + ':' + context.signal.aborted)
      if (type === 'second') throw new Error('A registered disposer failed')
    },
  }))
  const incomplete = defineInline('incomplete', context => {
    const anchor = context.ownerDocument.createElement('button')
    anchor.textContent = 'Anchor'
    holder.firstElementChild.append(anchor)
    const content = context.ownerDocument.createElement('div')
    content.textContent = 'Popup'
    return {
      destroy() {
        events.push('incomplete:' + context.signal.aborted)
        const popup = context.showPopup(anchor, content, () => { popupCleanups++ })
        popupMounted = content.isConnected
        popup.close()
        throw new Error('The incomplete runtime disposer failed')
      },
    }
  })

  try {
    const editor = createEditor({
      holder,
      plugins: [block],
      inlinePlugins: [registered('first'), registered('second'), incomplete],
      injectStyles: false,
    })
    editor.destroy()
  } catch (error) {
    failure = { name: error.name, message: error.message }
  }

  const holderRestored = holder.childNodes.length === 2
    && holder.childNodes[0] === marker && holder.childNodes[1] === note
  const next = createEditor({ holder, plugins: [textBlock], injectStyles: false })
  try {
    return {
      failure,
      events,
      popupMounted,
      popupCleanups,
      holderRestored,
      remounted: holder.childElementCount === 1 && holder.firstElementChild !== marker,
    }
  } finally {
    next.destroy()
  }
}

try {
  result.textContent = JSON.stringify(observeRollback())
} catch (error) {
  result.textContent = JSON.stringify({ fixtureError: String(error) })
}
