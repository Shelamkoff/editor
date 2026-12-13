// Run from docs with node --test tests/demo-startup.mjs (requires Chromium).
import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { setTimeout as delay } from 'node:timers/promises'
import { fileURLToPath } from 'node:url'
import { createServer } from 'vitepress'
import { withChromiumFixture } from '../../tests/browser/chromium-debugging.mjs'

async function waitFor(page, expression) {
  const end = Date.now() + 30000
  while (Date.now() < end) {
    try {
      if (await page.evaluate(expression)) return
    } catch (error) {
      // Navigation can replace the execution context while Vite prepares the page.
      if (!/context was destroyed|Cannot find context|timed out: Runtime.evaluate/.test(error.message)) throw error
    }
    await delay(50)
  }
  assert.fail('Timed out waiting for ' + expression)
}

test('demo accepts edits before preview modules load and previews the latest document', async t => {
  const profile = await mkdtemp(join(tmpdir(), 'rector-demo-'))
  t.after(() => rm(profile, { recursive: true, force: true, maxRetries: 5 }))
  const server = await createServer(fileURLToPath(new URL('../', import.meta.url)), {
    host: '127.0.0.1',
    port: 0,
  })
  t.after(() => server.close())
  await server.listen()
  const origin = 'http://127.0.0.1:' + server.httpServer.address().port + server.config.base
  await withChromiumFixture(profile, 'void 0', async page => {
    await page.send('Page.enable')
    await page.send('Page.addScriptToEvaluateOnNewDocument', {
      source: 'performance.setResourceTimingBufferSize(4000)',
    })
    await page.send('Network.enable')
    await page.send('Network.setBlockedURLs', { urls: ['*://fonts.googleapis.com/*', '*://fonts.gstatic.com/*'] })
    for (const path of ['ru/demo', 'demo']) {
      const url = origin + path
      await page.send('Page.navigate', { url })
      const paragraph = "document.querySelector('.ld-editor .oe-paragraph')"
      await waitFor(page, `location.href === ${JSON.stringify(url)} && ${paragraph}?.isContentEditable`)
      const previewRequests = `performance.getEntriesByType('resource').filter(entry =>
        entry.initiatorType === 'script' && entry.name.includes('rector-renderer-paragraph')
      ).length`
      assert.equal(await page.evaluate(previewRequests), 0)
      await page.evaluate(paragraph + '.focus()')
      await page.send('Input.insertText', { text: 'Ready to edit' })
      await waitFor(page, paragraph + ".textContent.includes('Ready to edit')")
      const select = mode => page.evaluate(`document.querySelector('.live-demo [role="tab"][data-value="${mode}"]').click()`)
      await verifyLinkShortcut(page)
      await page.evaluate(`(() => {
        let first = true
        Object.defineProperty(navigator, 'clipboard', { configurable: true, value: {
          async writeText(value) {
            if (value !== '#4357b4') throw new Error('Unexpected color')
            if (first) {
              first = false
              throw new DOMException('Denied', 'NotAllowedError')
            }
          },
        } })
      })()`)
      await select('preview')
      await waitFor(page, "document.querySelector('.ld-preview')?.textContent.includes('Ready to edit')")
      assert.ok(await page.evaluate(previewRequests) > 0)
      await verifyPreviewColor(page, path === 'ru/demo' ? 'ru' : 'en')
      await pressDemoKey(page, 'k', 75, { code: 'KeyK', modifiers: 2 })
      await waitFor(page, "document.activeElement?.matches('.VPLocalSearchBox input')")
      await pressDemoKey(page, 'Escape', 27)
      await waitFor(page, "!document.querySelector('.VPLocalSearchBox')")
      await select('editor')
      await waitFor(page, paragraph + '.offsetHeight > 0')
      assert.equal(await page.evaluate("document.querySelector('.ld-preview').childElementCount"), 0)
      await verifyBlockAddition(page)
    }
  })
})

async function pressDemoKey(page, key, keyCode, { code = key, modifiers = 0, text } = {}) {
  const event = { key, code, windowsVirtualKeyCode: keyCode, modifiers }
  const down = text === undefined ? { type: 'rawKeyDown' } : { type: 'keyDown', text }
  await page.send('Input.dispatchKeyEvent', { ...event, ...down })
  await page.send('Input.dispatchKeyEvent', { ...event, type: 'keyUp' })
}

async function verifyBlockAddition(page) {
  const snapshot = () => page.evaluate(`Array.from(
    document.querySelectorAll('.ld-editor .oe-block[data-block-id]'),
    block => [block.dataset.blockId, block.dataset.blockType],
  )`)
  const paragraph = '.ld-editor .oe-paragraph'
  await click(page, paragraph)
  const anchor = await page.evaluate("document.querySelector('.ld-editor .oe-paragraph').closest('.oe-block').dataset.blockId")
  let previous = await snapshot()
  let index = previous.findIndex(([id]) => id === anchor)
  assert.ok(index >= 0)
  for (const type of ['paragraph', 'paragraph', 'heading', 'embed', 'delimiter', 'paragraph']) {
    await click(page, '.ld-editor .oe-toolbar__add')
    await click(page, '.ld-editor .oe-toolbox [data-plugin-type="' + type + '"]')
    if (type === 'heading') await click(page, '.ld-editor .oe-toolbox [data-toolbox-item="h3"]')
    const after = await snapshot()
    index++
    assert.equal(after.length, previous.length + 1, 'Adding ' + type + ' must preserve every existing block')
    assert.equal(after[index][1], type)
    assert.deepEqual(after.filter((_, position) => position !== index), previous)
    if (type === 'embed') {
      assert.equal(await page.evaluate("document.activeElement?.matches('.ld-editor .oe-embed input[type=url]')"), true)
    }
    if (type === 'heading') {
      await pressDemoKey(page, 'z', 90, { code: 'KeyZ', modifiers: 2 })
      assert.deepEqual(await snapshot(), previous)
      await pressDemoKey(page, 'z', 90, { code: 'KeyZ', modifiers: 10 })
      assert.deepEqual(await snapshot(), after)
    }
    previous = after
  }
}

async function verifyLinkShortcut(page) {
  await page.evaluate(`(() => {
    const field = document.querySelector('.ld-editor [contenteditable="true"]')
    field.focus()
    window.getSelection().selectAllChildren(field)
  })()`)
  await pressDemoKey(page, 'k', 75, { code: 'KeyK', modifiers: 2 })
  await waitFor(page, "document.activeElement?.matches('.ld-editor input[type=url], .VPLocalSearchBox input')")
  assert(await page.evaluate("document.activeElement.matches('.ld-editor input[type=url]') && !document.querySelector('.VPLocalSearchBox')"),
    'Ctrl+K on selected text should focus the link input')
  await pressDemoKey(page, 'Escape', 27)
}

async function verifyPreviewColor(page, language) {
  const [action, denied, copied] = language === 'ru'
    ? ['Скопировать цвет', 'Не удалось скопировать цвет', 'Цвет скопирован']
    : ['Copy color', 'Could not copy color', 'Color copied']
  const swatch = "document.querySelector('.ld-preview button[aria-label*=\"#4357b4\"]')"
  await waitFor(page, swatch + '?.checkVisibility()')
  assert(await page.evaluate(swatch + ".getAttribute('aria-label')") === action + ' #4357b4',
    language + ' preview should announce a localized copy action')
  await page.evaluate(swatch + '.focus()')
  for (const status of [denied, copied]) {
    await pressDemoKey(page, 'Enter', 13, { text: '\r' })
    await waitFor(page, swatch + ".querySelector('[role=status]')?.textContent === " + JSON.stringify(status))
  }
}

async function click(page, selector) {
  const point = await page.evaluate('(' + (query => {
    const control = document.querySelector(query)
    control.scrollIntoView({ behavior: 'instant', block: 'center' })
    const bounds = control.getBoundingClientRect()
    return { x: bounds.left + bounds.width / 2, y: bounds.top + bounds.height / 2 }
  }) + ')(' + JSON.stringify(selector) + ')')
  const event = { ...point, button: 'left', clickCount: 1 }
  await page.send('Input.dispatchMouseEvent', { ...event, type: 'mousePressed' })
  await page.send('Input.dispatchMouseEvent', { ...event, type: 'mouseReleased' })
}

test('installer keeps the latest clipboard result and focus when an older request is rejected', async t => {
  const profile = await mkdtemp(join(tmpdir(), 'rector-install-copy-'))
  t.after(() => rm(profile, { recursive: true, force: true, maxRetries: 5 }))
  const server = await createServer(fileURLToPath(new URL('../', import.meta.url)), {
    host: '127.0.0.1',
    port: 0,
  })
  t.after(() => server.close())
  await server.listen()
  const origin = 'http://127.0.0.1:' + server.httpServer.address().port + server.config.base
  await withChromiumFixture(profile, 'void 0', async page => {
    await page.send('Page.enable')
    await page.send('Page.addScriptToEvaluateOnNewDocument', {
      source: '(' + (() => {
        window.installCopies = []
        Object.defineProperty(navigator.clipboard, 'writeText', {
          value: text => new Promise((resolve, reject) => installCopies.push({ text, resolve, reject })),
        })
      }) + ')()',
    })
    await page.send('Network.enable')
    await page.send('Network.setBlockedURLs', { urls: ['*://fonts.googleapis.com/*', '*://fonts.gstatic.com/*'] })
    await page.send('Page.navigate', { url: origin })
    const copy = '.package-builder__copy'
    const status = "document.querySelector('.package-builder__status').textContent.trim()"
    const summary = '.package-builder__summary'
    await waitFor(page, 'location.href === ' + JSON.stringify(origin) + ' && document.readyState === "complete" && Boolean(document.querySelector(' + JSON.stringify(copy) + '))')
    await click(page, copy)
    await waitFor(page, 'installCopies.length === 1')
    await click(page, copy)
    await waitFor(page, 'installCopies.length === 2')
    const expected = 'npm install @shelamkoff/rector-core @shelamkoff/rector-plugin-paragraph'
    assert.deepEqual(await page.evaluate('installCopies.map(request => request.text)'), [expected, expected])
    await page.evaluate('installCopies[1].resolve()')
    await waitFor(page, status + ' === "Command copied."')
    await click(page, summary)
    const hasSummaryFocus = 'document.activeElement.matches(' + JSON.stringify(summary) + ')'
    assert.equal(await page.evaluate(hasSummaryFocus), true)
    await page.evaluate('(' + (async () => {
      installCopies[0].reject(new DOMException('Denied', 'NotAllowedError'))
      await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))
    }) + ')()')
    assert.equal(await page.evaluate(status), 'Command copied.')
    assert.equal(await page.evaluate(hasSummaryFocus), true)

    await click(page, copy)
    await waitFor(page, 'installCopies.length === 3')
    await page.evaluate("installCopies[2].reject(new DOMException('Denied', 'NotAllowedError'))")
    await waitFor(page, status + ' === "Command selected. Copy it using your keyboard or menu."')
    assert.equal(await page.evaluate('window.getSelection().toString()'), expected)
  })
})
