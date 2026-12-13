import { createBgColorTool } from '../../inline-tools/colorPicker.js'
import { colorPickerStylesUrl } from '@shelamkoff/color-picker'
import * as plugins from '../../plugins/index.js'
import { EditorRenderer } from '../../renderer/index.js'
import { test, make, blockElement, editorRoot, equal, run } from './regressions/harness.js'
import { waitForStyles } from './native-input-helpers.js'
const custom = new URL('./plugin-style-ownership.css', import.meta.url).href
const links = url => [...document.querySelectorAll('link[data-oe-style]')].filter(link => link.href === url)
function mount(definition) {
  return make([{ id: 'a', type: definition.type, dataVersion: definition.schema.currentVersion, data: definition.schema.createDefault() }], {
    plugins: definition.type === 'paragraph' ? [definition] : [plugins.createParagraphPlugin({ injectStyles: false }), definition],
    injectStyles: true,
  })
}

async function settledStyle(element) {
  await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))
  await Promise.allSettled(element.getAnimations().map(animation => animation.finished))
  return getComputedStyle(element)
}

test('Graphite is the editor default and shares its stylesheet with an opted-in renderer', async () => {
  const checklist = plugins.createChecklistPlugin()
  const editor = mount(checklist)
  const root = editorRoot(editor)
  equal(root.classList.contains('oe-theme-graphite'), true, 'default editor theme')
  const renderer = new EditorRenderer({ theme: 'graphite', classPrefix: 'article', blockTypes: ['checklist'] })
  const holder = document.createElement('section')
  document.body.append(holder)
  const url = new URL('../../core/themes/graphite.css', import.meta.url).href
  try {
    renderer.renderTo(editor.save(), holder)
    await waitForStyles(document)
    equal(links(url).length, 1, 'Graphite stylesheet has one owner link per document')
    const output = holder.firstElementChild
    equal(output.classList.contains('article-content--graphite'), true)
    equal(output.classList.contains('editor-content--graphite'), true)
    equal(getComputedStyle(root).backgroundColor, 'rgb(25, 25, 25)')
    equal(getComputedStyle(root).color, 'rgb(240, 240, 240)')
    equal(getComputedStyle(root).colorScheme, 'dark')
    equal(getComputedStyle(output).getPropertyValue('--er-bg').trim(), '#191919')
    equal(getComputedStyle(output).backgroundColor, 'rgba(0, 0, 0, 0)', 'Preview must preserve its host background')
    equal(getComputedStyle(output).color, 'rgb(240, 240, 240)')
    equal(getComputedStyle(output).getPropertyValue('--er-surface-hover').trim(), '#343434')
    equal((await settledStyle(root.querySelector('.oe-checklist__checkbox'))).borderColor, 'rgb(140, 140, 140)')
    equal((await settledStyle(output.querySelector('.editor-checklist__checkbox'))).borderColor, 'rgb(140, 140, 140)')
    editor.destroy()
    equal(links(url).length, 1, 'editor released the renderer\'s stylesheet')
  } finally {
    renderer.destroy()
    holder.remove()
  }
  equal(links(url).length, 0, 'Graphite stylesheet leaked after disposal')
})

test('explicit light, dark and custom editor themes keep their own visual scope', async () => {
  const light = make(undefined, { injectStyles: true, theme: 'light' })
  const dark = make(undefined, { injectStyles: true, theme: 'dark' })
  const custom = make(undefined, { injectStyles: true, theme: 'host' })
  await waitForStyles(document)
  equal(getComputedStyle(editorRoot(light)).color, 'rgb(26, 26, 26)')
  equal(getComputedStyle(editorRoot(dark)).color, 'rgb(245, 245, 245)')
  equal(editorRoot(custom).classList.contains('oe-theme-host'), true)
  equal(getComputedStyle(editorRoot(custom)).backgroundColor, 'rgba(0, 0, 0, 0)')
})

test('Graphite uses its foreground accent for media controls', async () => {
  const editor = mount(plugins.createImagePlugin())
  await waitForStyles(document)
  const button = blockElement(editor, 'a').querySelector('.oe-image__select-link')
  button.focus()
  const style = await settledStyle(button)
  equal(style.color, 'rgb(155, 188, 255)')
  equal(style.getPropertyValue('--oe-border-focus').trim(), '#aeaeae')
  equal(style.outlineColor, 'rgb(174, 174, 174)')
  equal(style.outlineStyle, 'solid')
})

test('Background tool owns its picker stylesheet across editors without a swatch plugin', async () => {
  const withTool = injectStyles => make(undefined, { injectStyles, inlineTools: [createBgColorTool('Color')] })
  const manual = withTool(false)
  const count = () => links(colorPickerStylesUrl).length
  try {
    equal(count(), 0, 'Manual style mode acquired the color picker stylesheet')
    const first = withTool(true)
    const second = withTool(true)
    try {
      await waitForStyles(document)
      equal(count(), 1, 'Expected one stylesheet for two background tools')
      equal(getComputedStyle(editorRoot(first).querySelector('.oe-color-dropdown')).position, 'absolute')
      first.destroy()
      equal(count(), 1, 'Destroying the first editor removed the second editor’s styles')
    } finally { first.destroy(); second.destroy() }
    equal(count(), 0, 'The last background tool left its stylesheet mounted')
  } finally { manual.destroy() }
})

for (const [name, factory] of Object.entries(plugins)) {
  test(name + ' does not acquire built-in CSS in host-managed mode', async () => {
    const ordinary = factory()
    const editor = mount(factory({ injectStyles: false }))
    await waitForStyles(document)
    for (const url of ordinary.styles) equal(links(url).length, 0, 'Disabled plugin CSS was acquired')
    equal(editor.canUndo, false)
  })
  for (const mode of ['replace', 'append']) test(name + ' ' + mode + ' CSS is visible, shared, and released by its last editor', async () => {
    const ordinary = factory()
    const definition = factory({ injectStyles: mode === 'append', css: custom })
    const first = mount(definition), second = mount(definition)
    const before = second.save().blocks
    await waitForStyles(document)
    equal(links(custom).length, 1, 'Custom stylesheet was omitted or acquired twice')
    for (const url of ordinary.styles) equal(links(url).length, mode === 'append' ? 1 : 0, 'Built-in CSS ownership differs')
    for (const editor of [first, second]) {
      equal(getComputedStyle(editorRoot(editor)).getPropertyValue('--rector-style-owner').trim(), 'verified', 'The host CSS did not reach a mounted editor')
      equal(blockElement(editor, 'a').dataset.blockType, definition.type)
    }
    first.destroy()
    equal(links(custom).length, 1, 'Destroying one editor removed another editor\'s custom style')
    equal(second.save().blocks, before)
    equal(second.canUndo, false)
    equal(getComputedStyle(editorRoot(second)).getPropertyValue('--rector-style-owner').trim(), 'verified')
    second.destroy()
    equal(links(custom).length, 0, 'Last owner leaked custom CSS')
    for (const url of ordinary.styles) equal(links(url).length, 0, 'Last owner leaked built-in CSS')
  })
}
await run()
