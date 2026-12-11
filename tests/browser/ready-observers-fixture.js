import { createEditor } from '../../index.js'
import { textBlock } from './text-block.js'

const events = []
const diagnostics = []
const result = document.getElementById('result')

function showObservations() {
  result.textContent = JSON.stringify({ events, diagnostics, ready: editor.isReady })
}

const editor = createEditor({
  holder: document.getElementById('editor'),
  plugins: [textBlock],
  injectStyles: false,
  onReady() {
    events.push('onReady')
    showObservations()
  },
  onDiagnostic(diagnostic) {
    const { code, operation, errorName } = diagnostic
    diagnostics.push({ code, operation, errorName, frozen: Object.isFrozen(diagnostic) })
    showObservations()
    if (diagnostics.length === 2) editor.destroy()
  },
})

let removeDuringDelivery
editor.on('editor:ready', () => {
  events.push('first')
  removeDuringDelivery()
})
editor.on('editor:ready', () => {
  events.push('throwing')
  throw new Error('Synchronous observer failure')
})
editor.on('editor:ready', () => {
  events.push('rejecting')
  return Promise.reject(false)
})
removeDuringDelivery = editor.on('editor:ready', () => events.push('selected before unsubscribe'))
editor.on('editor:ready', () => events.push('last'))
