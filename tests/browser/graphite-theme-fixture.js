import { createEditor } from '../../index.js'
import { textBlock } from './text-block.js'

const result = document.getElementById('result')

function mount(theme) {
  const holder = document.createElement('main')
  document.body.append(holder)
  const editor = createEditor({
    holder, theme, mobileBreakpoint: 2000, plugins: [textBlock],
    data: { version: '2.0.0', blocks: [{ id: 'target', type: 'text', dataVersion: 1, data: { text: 'Example' } }] },
  })
  return { editor, holder }
}

function pixel(color) {
  const canvas = document.createElement('canvas')
  canvas.width = canvas.height = 1
  const context = canvas.getContext('2d')
  context.fillStyle = color
  context.fillRect(0, 0, 1, 1)
  return Array.from(context.getImageData(0, 0, 1, 1).data)
}

async function observe() {
  const mounts = [mount(undefined), mount('light')]
  try {
    await Promise.all(Array.from(document.querySelectorAll('link[rel="stylesheet"]'), link => {
      if (link.sheet) return Promise.resolve()
      return new Promise((resolve, reject) => {
        link.addEventListener('load', resolve, { once: true })
        link.addEventListener('error', () => reject(new Error('Could not load a fixture stylesheet')), { once: true })
      })
    }))
    const [graphite, light] = mounts.map(({ holder }) => {
      const editor = holder.querySelector('.oe-editor')
      const backdrop = holder.querySelector('.oe-offcanvas-backdrop')
      const style = getComputedStyle(editor)
      return {
        canvas: style.backgroundColor,
        controls: {
          standard: style.getPropertyValue('--oe-control-height').trim(),
          compact: style.getPropertyValue('--oe-control-height-compact').trim(),
          radius: style.getPropertyValue('--oe-control-radius').trim(),
        },
        backdrop: pixel(getComputedStyle(backdrop).backgroundColor),
      }
    })
    const preview = document.createElement('article')
    preview.className = 'editor-content editor-content--graphite'
    document.body.append(preview)
    result.textContent = JSON.stringify({
      graphite, light, paletteBackdrop: pixel('rgb(25 25 25 / 78%)'),
      previewBackground: getComputedStyle(preview).backgroundColor,
    })
  } finally {
    for (const { editor } of mounts) editor.destroy()
  }
}

observe().catch(error => { result.textContent = JSON.stringify({ error: error.message }) })
