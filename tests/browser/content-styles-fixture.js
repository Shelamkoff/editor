import { createEditor } from '@shelamkoff/rector-core'
import { setSanitizedHtml } from '@shelamkoff/rector-model/plugin-kit'
import { createVersionedDataSchema } from '@shelamkoff/rector-model/shared/versionedDataSchema.js'

const block = {
  type: 'text',
  label: { key: 'title', fallback: 'Text' },
  icon: '',
  schema: createVersionedDataSchema({
    currentVersion: 1,
    createDefault: () => ({ html: '' }),
    normalize: data => ({ html: data.html }),
    mapRichText(data, transform) { data.html = transform(data.html, 'body') },
  }),
  setup({ ownerDocument }) {
    return {
      create({ html }) {
        const element = ownerDocument.createElement('p')
        setSanitizedHtml(element, html)
        return {
          element,
          editableFields: () => [{ key: 'body', element, mode: 'rich-text' }],
          read: () => ({ html: element.innerHTML }),
          setReadOnly(readOnly) { element.contentEditable = String(!readOnly) },
          destroy() {},
        }
      },
      destroy() {},
    }
  },
}

function mount(holder, color) {
  return createEditor({
    holder,
    plugins: [block],
    injectStyles: false,
    contentStyles: [`:scope span.accent { color: ${color}; }`],
    data: {
      version: '2.0.0',
      blocks: [
        { id: 'text', type: block.type, dataVersion: 1, data: { html: '<span class="accent">Accent</span>' } },
      ],
    },
  })
}

function readColor(element) {
  return element.ownerDocument.defaultView.getComputedStyle(element).color
}

function observeStyles() {
  const firstHolder = document.getElementById('editor')
  const secondHolder = document.createElement('div')
  const outside = document.createElement('span')
  outside.className = 'accent'
  outside.textContent = 'Outside the editor'
  const frame = document.createElement('iframe')
  firstHolder.after(secondHolder, outside, frame)
  const foreignDocument = frame.contentDocument
  const foreignHolder = foreignDocument.createElement('div')
  foreignDocument.body.append(foreignHolder)

  const appSheet = new CSSStyleSheet()
  appSheet.replaceSync('body { color: rgb(12, 13, 14); }')
  document.adoptedStyleSheets.push(appSheet)

  const editors = []
  try {
    const first = mount(firstHolder, 'rgb(25, 50, 75)')
    editors.push(first)
    const second = mount(secondHolder, 'rgb(70, 40, 100)')
    editors.push(second)
    const foreign = mount(foreignHolder, 'rgb(80, 110, 30)')
    editors.push(foreign)
    const firstAccent = firstHolder.querySelector('p span')
    const secondAccent = secondHolder.querySelector('p span')
    const foreignAccent = foreignHolder.querySelector('p span')
    const saved = document.createElement('template')
    saved.innerHTML = first.save().blocks[0].data.html
    const before = {
      colors: [firstAccent, secondAccent, foreignAccent, outside].map(readColor),
      adopted: [document.adoptedStyleSheets.length, foreignDocument.adoptedStyleSheets.length],
      canonicalClass: saved.content.querySelector('span').className,
      ordinaryClass: firstAccent.classList.contains('accent'),
    }

    first.destroy()
    const afterFirst = {
      adopted: [document.adoptedStyleSheets.length, foreignDocument.adoptedStyleSheets.length],
      colors: [secondAccent, foreignAccent, outside].map(readColor),
    }
    second.destroy()
    foreign.destroy()
    return {
      before,
      afterFirst,
      final: {
        appStillOwned: document.adoptedStyleSheets.length === 1 && document.adoptedStyleSheets[0] === appSheet,
        foreignAdopted: foreignDocument.adoptedStyleSheets.length,
        outsideColor: readColor(outside),
      },
    }
  } finally {
    for (const editor of editors) editor.destroy()
    frame.remove()
  }
}

const result = document.getElementById('result')
try { result.textContent = JSON.stringify(observeStyles()) }
catch (error) { result.textContent = JSON.stringify({ fixtureError: String(error) }) }
