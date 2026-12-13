// Run with node --test tests/demo-production.mjs after building the docs.
import assert from 'node:assert/strict'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import { preview } from 'vite'
import { withChromiumFixture } from '../../tests/browser/chromium-debugging.mjs'
import { click, pressDemoKey, waitFor } from './demo-browser.mjs'

test('the built demo preserves focus and edits while optional modules load', async t => {
  const output = new URL('../.vitepress/dist/', import.meta.url)
  const html = await readFile(new URL('demo.html', output), 'utf8')
  const base = html.match(/<script type="module" src="([^"]*\/)assets\/app\./)?.[1]
  assert.ok(base)
  const requests = []
  let releaseSelect, releaseLanguages
  const select = new Promise(resolve => { releaseSelect = resolve })
  const languages = new Promise(resolve => { releaseLanguages = resolve })
  const server = await preview({
    configFile: false, base, build: { outDir: fileURLToPath(output) },
    preview: { host: '127.0.0.1', port: 0 },
    plugins: [{
      name: 'delay-optional-modules',
      configurePreviewServer({ middlewares }) {
        middlewares.use(async (req, res, next) => {
          requests.push(req.url)
          if (req.url.includes('/Select.')) await select
          if (req.url.includes('/highlight-')) await languages
          next()
        })
      },
    }],
  })
  t.after(() => {
    releaseSelect()
    releaseLanguages()
    return server.close()
  })
  const profile = await mkdtemp(join(tmpdir(), 'rector-production-'))
  t.after(() => rm(profile, { recursive: true, force: true, maxRetries: 5 }))
  const requested = name => requests.some(url => url.includes('/' + name))
  await withChromiumFixture(profile, 'void 0', async page => {
    await page.send('Network.enable')
    await page.send('Network.setBlockedURLs', { urls: ['*://fonts.googleapis.com/*', '*://fonts.gstatic.com/*'] })
    await page.send('Page.navigate', { url: 'http://127.0.0.1:' + server.httpServer.address().port + base + 'demo.html' })
    const paragraph = '.ld-editor .oe-paragraph'
    await waitFor(page, `document.querySelector('${paragraph}')?.isContentEditable`)
    assert.ok(requested('demo-editor.'))
    assert.ok(!requested('demo-preview.') && !requested('Select.') && !requested('avatarCropper.'))

    const toc = '.ld-editor [data-block-type="toc"]'
    await page.evaluate(`document.querySelector('${toc} .oe-plugin-settings-bar__trigger').click()`)
    const native = "document.querySelector('.rector-toc__setting select')"
    await waitFor(page, native + '?.checkVisibility()')
    await page.evaluate(native + '.focus()')
    releaseSelect()
    const combo = "document.querySelector('.rector-toc__setting [role=combobox]')"
    await waitFor(page, combo + '?.checkVisibility()')
    assert.equal(await page.evaluate('document.activeElement === ' + combo), true)

    await click(page, paragraph)
    await click(page, '.ld-editor .oe-toolbar__add')
    await click(page, '.ld-editor .oe-toolbox [data-plugin-type="code"]')
    const textarea = '.ld-editor .oe-code-wrap textarea'
    await waitFor(page, `document.querySelector('${textarea}')?.isConnected`)
    const previewTab = '.live-demo [role="tab"][data-value="preview"]'
    const editorTab = '.live-demo [role="tab"][data-value="editor"]'
    const chooseLanguage = async name => {
      await click(page, '.oe-code-dropdown__trigger')
      await waitFor(page, "document.activeElement?.matches('.oe-code-dropdown input')")
      await page.send('Input.insertText', { text: name })
      await pressDemoKey(page, 'Enter', 13)
      assert.equal(await page.evaluate("document.querySelector('.oe-code-dropdown__item[aria-selected=true]').dataset.value"), name)
    }
    await click(page, previewTab)
    await waitFor(page, "!!document.querySelector('.ld-preview pre code')")
    assert.ok(requested('demo-preview.'))
    assert.ok(!requested('highlight-'), 'An empty Code block and preview must not request the grammars')
    await click(page, editorTab)
    await chooseLanguage('plaintext')
    await page.evaluate(`document.querySelector('${textarea}').focus()`)
    await page.send('Input.insertText', { text: 'function fn()' })
    await click(page, previewTab)
    await waitFor(page, "document.querySelector('.ld-preview pre code')?.textContent === 'function fn()'")
    assert.ok(!requested('highlight-'), 'Plain text should remain readable without the syntax engine')
    await click(page, editorTab)
    await chooseLanguage('javascript')
    await page.evaluate(`(() => {
      const input = document.querySelector('${textarea}')
      input.focus()
      input.setSelectionRange(input.value.length, input.value.length)
    })()`)
    await page.send('Input.insertText', { text: ' { return 73 }' })
    const code = 'function fn() { return 73 }'
    assert.equal(await page.evaluate(`document.querySelector('${textarea}').value`), code)
    releaseLanguages()
    await waitFor(page, "!!document.querySelector('.oe-code-wrap code span')")
    assert.ok(requested('highlight-'))
    await click(page, previewTab)
    await waitFor(page, "!!document.querySelector('.ld-preview pre code span')")
    assert.equal(await page.evaluate("document.querySelector('.ld-preview pre code').textContent"), code)
  })
})
