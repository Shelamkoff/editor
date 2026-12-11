import { createEditor } from '../../index.js'
import { textBlock } from './text-block.js'

const holder = document.getElementById('editor')
const result = document.getElementById('result')

function registerPattern(pattern) {
  let setups = 0
  let editor
  try {
    editor = createEditor({
      holder,
      plugins: [textBlock],
      inlinePlugins: [{
        type: 'sample',
        label: { key: 'title', fallback: 'Sample' },
        icon: '',
        schema: textBlock.schema,
        paste: {
          patterns: [pattern],
          fromMatch: match => ({ text: match[0] }),
        },
        setup() {
          setups++
          return {
            create() { throw new Error('No widget should mount during registration') },
            destroy() {},
          }
        },
      }],
      injectStyles: false,
    })
    return { error: null, setups }
  } catch (error) {
    return { error: { name: error.name, message: error.message }, setups }
  } finally {
    editor?.destroy()
  }
}

function trackReads(pattern) {
  const reads = { source: 0, flags: 0 }
  Object.defineProperties(pattern, {
    source: { get() { reads.source++; return '#[a-f]+' } },
    flags: { get() { reads.flags++; return 'gi' } },
  })
  return { ...registerPattern(pattern), reads }
}

function observePatterns() {
  const frame = document.createElement('iframe')
  document.body.append(frame)
  try {
    const foreign = new frame.contentWindow.RegExp('#[a-f]+', 'gi')
    return {
      local: trackReads(/#[a-f]+/gi),
      foreign: trackReads(foreign),
      foreignIsLocal: foreign instanceof RegExp,
      prototypeObject: registerPattern(RegExp.prototype),
      forged: trackReads(Object.create(RegExp.prototype)),
      ordinary: trackReads({}),
    }
  } finally {
    frame.remove()
  }
}

try {
  result.textContent = JSON.stringify(observePatterns())
} catch (error) {
  result.textContent = JSON.stringify({ fixtureError: String(error) })
}
