import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import test from 'node:test'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { preview } from 'vite'
import { createServer } from 'vitepress'

const playwright = process.env.RECTOR_TEST_PLAYWRIGHT
const { firefox } = await import(playwright ? pathToFileURL(playwright).href : 'playwright')

async function openGuide(t, browser, root) {
  const page = await browser.newPage({ viewport: { width: 1366, height: 890 } })
  t.after(() => page.close())
  const issues = []
  page.on('pageerror', error => issues.push(error.message))
  page.on('console', message => {
    if (['warning', 'error'].includes(message.type())) issues.push(message.text())
  })
  await page.route('https://fonts.googleapis.com/**', route => route.fulfill({ contentType: 'text/css', body: '' }))
  const response = await page.goto(root + 'guide/getting-started')
  assert.equal(response.status(), 200, response.url())
  assert.deepEqual(issues, [])
  await page.locator('.VPDocAsideOutline a').first().waitFor()
  return { page, issues }
}

function waitForMarker(page, position) {
  return page.waitForFunction(position => {
    const outline = document.querySelector('.VPDocAsideOutline')
    const marker = outline.querySelector('.outline-marker')
    const active = outline.querySelectorAll('a.active')
    const opacity = Number(getComputedStyle(marker).opacity)
    if (position === 'top') return scrollY === 0 && !active.length && opacity === 0
    if (active.length !== 1 || opacity !== 1) return false
    const links = outline.querySelectorAll('a')
    if ((active[0] === links[links.length - 1]) !== (position === 'end')) return false
    const link = active[0].getBoundingClientRect()
    const bar = marker.getBoundingClientRect()
    return bar.height > 0 && Math.abs(link.top + link.height / 2 - bar.top - bar.height / 2) < 1
  }, position)
}

test('Firefox keeps the guide outline aligned without scroll-linked positioning warnings', async t => {
  const browser = await firefox.launch()
  t.after(() => browser.close())

  // Vite preview sets NODE_ENV to production. Start the development server first.
  await t.test('the development server handles leaving the guide mid-scroll', async t => {
    const dev = await createServer(fileURLToPath(new URL('../', import.meta.url)), {
      host: '127.0.0.1', port: 0,
    })
    t.after(() => dev.close())
    await dev.listen()
    const root = 'http://127.0.0.1:' + dev.httpServer.address().port + dev.config.base
    const { page, issues } = await openGuide(t, browser, root)
    await page.keyboard.press('End')
    await waitForMarker(page, 'end')
    await page.evaluate(async () => {
      // Navigate while the last scroll update is still pending.
      window.scrollTo(0, 500)
      await new Promise(requestAnimationFrame)
      window.scrollTo(0, 950)
      await new Promise(requestAnimationFrame)
      document.querySelector('.rector-calyth-nav a.locus-top-menu__brand').click()
    })
    await page.waitForURL(root)
    await page.locator('.VPDocAsideOutline').waitFor({ state: 'detached' })
    await page.goBack()
    await page.locator('.VPDocAsideOutline a').first().waitFor()
    await page.keyboard.press('End')
    await waitForMarker(page, 'end')
    assert.deepEqual(issues, [])
  })

  const output = new URL('../.vitepress/dist/', import.meta.url)
  const html = await readFile(new URL('guide/getting-started.html', output), 'utf8')
  const base = html.match(/<script type="module" src="([^"]*\/)assets\/app\./)?.[1]
  assert.ok(base)
  const server = await preview({
    configFile: false, base, build: { outDir: fileURLToPath(output) },
    preview: { host: '127.0.0.1', port: 0 },
  })
  t.after(() => server.close())
  const origin = 'http://127.0.0.1:' + server.httpServer.address().port

  for (const prefix of ['', 'ru/']) {
    await t.test(prefix ? 'Russian' : 'English', async t => {
      const root = origin + base + prefix
      const { page, issues } = await openGuide(t, browser, root)
      await page.keyboard.press('End')
      await waitForMarker(page, 'end')
      await page.keyboard.press('Home')
      await waitForMarker(page, 'top')
      await page.mouse.move(680, 450)
      await page.mouse.wheel(0, 1250)
      await waitForMarker(page, 'middle')
      await page.locator('main a[href$="/reference/editor/plugins/index"]').click()
      await page.waitForURL(root + 'reference/editor/plugins/**')
      assert.deepEqual(issues, [])
    })
  }
})
