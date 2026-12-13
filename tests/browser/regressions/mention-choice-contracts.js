import { createMentionPlugin } from '../../../inline-plugins/mention/plugin.js'
import { assert, editableField, editorHolder, equal, make, para, pause, test } from './harness.js'

const option = '[role="listbox"] [role="option"]'
const ada = { id: 11, name: 'Ada Lovelace' }

function mentionEditor(options) {
  return make([para('p', '')], {
    inlineTools: [],
    inlinePlugins: [createMentionPlugin({ debounceDelay: 0, ...options })],
  })
}

async function until(read) {
  const deadline = performance.now() + 2000
  while (performance.now() < deadline) {
    const value = read()
    if (value) return value
    await pause()
  }
  throw new Error('Mention search did not reach the expected state')
}

async function openMention(editor) {
  editableField(editor).focus()
  await window.__testInput('Input.insertText', { text: '@' })
}

async function press(key, keyCode, modifiers = 0) {
  for (const type of ['rawKeyDown', 'keyUp']) {
    await window.__testInput('Input.dispatchKeyEvent', {
      type, key, code: key, modifiers, windowsVirtualKeyCode: keyCode, nativeVirtualKeyCode: keyCode,
    })
  }
  await pause()
}

function selectedWidget(editor) {
  return Object.values(editor.save().blocks[0].inline ?? {})[0]
}

test('Mention choice preserves the provider identity and name shown in the active result', async () => {
  const record = { ...ada }
  const commits = []
  const editor = mentionEditor({
    searchFunction: async () => [record],
    onMentionSelect: choice => commits.push(choice),
  })
  const holder = editorHolder(editor)
  await openMention(editor)
  const name = await until(() => holder.querySelector(option)?.querySelector('.oe-mention-name'))
  equal(name.textContent, ada.name, 'The displayed result')
  Object.assign(record, { id: 30, name: 'Grace Hopper' })
  await press('Enter', 13)

  equal(selectedWidget(editor)?.data, { id: String(ada.id), name: ada.name }, 'The saved result')
  equal(commits, [ada], 'The observed result')
})


test('Mention reverse Tab retains browser focus navigation and plain Tab confirms', async () => {
  const commits = []
  const editor = mentionEditor({
    searchFunction: async () => [ada],
    onMentionSelect: choice => commits.push(choice),
  })
  const holder = editorHolder(editor)
  const previous = document.createElement('button')
  previous.textContent = 'Previous'
  holder.before(previous)
  try {
    await openMention(editor)
    await until(() => holder.querySelector(option))
    await press('Tab', 9, 8)
    assert(document.activeElement === previous, 'Shift+Tab did not focus the previous control')
    equal(editor.save().blocks[0].data.text, '@', 'Shift+Tab changed the document')
    equal(selectedWidget(editor), undefined, 'Shift+Tab created a widget')
    equal(commits, [], 'Shift+Tab reported a choice')
    assert(!holder.querySelector('[role="listbox"]'), 'The search stayed open after leaving the field')

    editableField(editor).focus()
    await window.__testInput('Input.insertText', { text: 'a' })
    await until(() => holder.querySelector(option))
    await press('Tab', 9)
    equal(selectedWidget(editor)?.data, { id: String(ada.id), name: ada.name }, 'Tab did not confirm')
    equal(commits, [ada], 'Tab did not report the choice')
  } finally { previous.remove() }
})


test('Mention empty-result presentation contains a throwing consumer and keeps search available', async () => {
  let emptyRenders = 0
  const editor = mentionEditor({
    searchFunction: async query => query ? [ada] : [],
    renderNoResults() {
      emptyRenders += 1
      throw new Error('Empty row could not be built')
    },
  })
  const holder = editorHolder(editor)
  await openMention(editor)
  await until(() => emptyRenders > 0)
  await pause()
  const fallback = holder.querySelector('.oe-mention-no-results')?.textContent

  await window.__testInput('Input.insertText', { text: 'a' })
  await until(() => holder.querySelector(option))
  await press('Enter', 13)
  equal(selectedWidget(editor)?.data, { id: String(ada.id), name: ada.name }, 'The next query still commits')
  equal(fallback, 'No results', 'The built-in empty result remained available')
  equal(emptyRenders, 1, 'A failed presentation must only be invoked once')
})


test('Mention custom row fallback preserves native selection on the second results page', async () => {
  const grace = { id: 23, name: 'Grace Hopper' }
  const pages = []
  const commits = []
  let customSecondRow = 0
  const editor = mentionEditor({
    searchFunction: async (_query, cursor) => {
      pages.push(cursor)
      return cursor ? [grace] : { items: [ada], nextPageUrl: 'page-2' }
    },
    renderItem(candidate) {
      if (candidate.id === grace.id) {
        customSecondRow += 1
        throw new Error('Second custom row could not be built')
      }
      return null
    },
    onMentionSelect: choice => commits.push(choice),
  })
  const holder = editorHolder(editor)
  await openMention(editor)
  await until(() => holder.querySelector(option))
  await press('ArrowDown', 40)
  await until(() => customSecondRow > 0)
  await pause()
  const labels = () => [...holder.querySelectorAll(option)].map(row => row.querySelector('.oe-mention-name')?.textContent)
  equal(labels(), [ada.name, grace.name], 'The results include the built-in second-page row')
  equal(pages, [null, 'page-2'], 'The native arrow loads the supplied cursor once')

  await press('ArrowDown', 40)
  const active = holder.querySelector('[role="option"][aria-selected="true"]')
  equal(active?.querySelector('.oe-mention-name')?.textContent, grace.name, 'Keyboard selects the fallback row')
  equal(editableField(editor).getAttribute('aria-activedescendant'), active?.id, 'The field announces the same row')
  await press('Enter', 13)
  equal(selectedWidget(editor)?.data, { id: String(grace.id), name: grace.name }, 'Enter commits the fallback result')
  equal(commits, [grace], 'The plugin reports the same second-page result')
})


test('Mention loading presentation failure leaves both result pages and native selection usable', async () => {
  const grace = { id: 23, name: 'Grace Hopper' }
  const pages = []
  const commits = []
  const diagnostics = []
  const pending = new Map()
  const editor = mentionEditor({
    searchFunction(_query, cursor) {
      pages.push(cursor)
      return new Promise(resolve => pending.set(cursor, resolve))
    },
    renderLoading() {
      if (!pages.length) throw new Error('Custom loading row threw')
      return Promise.reject(new Error('Custom loading row returned a rejection'))
    },
    onMentionSelect: choice => commits.push(choice),
    onDiagnostic: diagnostic => diagnostics.push(diagnostic),
  })
  const holder = editorHolder(editor)
  const status = () => holder.querySelector('[role="listbox"] [role="status"]')?.textContent
  const labels = () => [...holder.querySelectorAll(option)].map(row => row.querySelector('.oe-mention-name')?.textContent)

  await openMention(editor)
  await until(() => pending.get(null))
  equal(status(), 'Loading...', 'The first request has a standard loading row')
  equal(editor.save().blocks, [para('p', '@')], 'Opening search does not create an inline widget')
  pending.get(null)({ items: [ada], nextPageUrl: 'page-2' })
  await until(() => holder.querySelector(option))
  equal(labels(), [ada.name], 'First result')

  await press('ArrowDown', 40)
  await until(() => pending.get('page-2'))
  equal(status(), 'Loading...', 'Pagination has a standard loading row')
  equal(labels(), [ada.name], 'The first result remains while the next page is pending')
  pending.get('page-2')([grace])
  await until(() => labels().includes(grace.name))

  await press('ArrowDown', 40)
  const focused = holder.querySelector('[role="option"][aria-selected="true"]')
  equal(focused?.querySelector('.oe-mention-name')?.textContent, grace.name, 'Keyboard selects the second result')
  equal(editableField(editor).getAttribute('aria-activedescendant'), focused?.id, 'The field announces the same row')
  await press('Enter', 13)
  equal(selectedWidget(editor)?.data, { id: String(grace.id), name: grace.name }, 'Enter commits the selected result')
  equal(commits, [grace], 'The observer receives that result once')
  equal(pages, [null, 'page-2'], 'Both requested pages are delivered once')
  equal(diagnostics, [], 'An optional loading renderer cannot fail the editor search')
})
