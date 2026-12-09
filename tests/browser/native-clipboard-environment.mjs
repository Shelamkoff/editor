import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { inspectClipboardTransport } from './native-clipboard-contract.mjs'

// Exercise the same native transport without any Rector code in the page.
// This diagnostic must never turn a failed private-fragment test into a pass.
export async function probeNativeClipboardTransport(browser, origin) {
  const text = 'Independent clipboard witness ' + randomUUID()
  const payload = { text, html: '<b>' + text + '</b>', fragment: JSON.stringify({ witness: text }) }
  const context = await browser.newContext()
  const pageErrors = []
  try {
    const page = await context.newPage()
    page.on('pageerror', error => pageErrors.push(String(error)))
    const url = origin + '/tests/browser/native-clipboard-environment.html'
    const response = await page.goto(url, { waitUntil: 'load', timeout: 30_000 })
    assert.ok(response?.ok() && page.url() === url, 'Independent clipboard fixture navigation failed')
    await page.evaluate(payload => {
      const mime = 'application/x-rector-fragment'
      const source = document.querySelector('#probe-source')
      source.value = payload.text
      source.addEventListener('copy', event => {
        event.clipboardData.setData('text/plain', payload.text)
        event.clipboardData.setData('text/html', payload.html)
        event.clipboardData.setData(mime, payload.fragment)
        event.preventDefault()
      })
      const events = []
      for (const type of ['copy', 'paste']) document.addEventListener(type, event => {
        events.push({ type, target: event.target.id, trusted: event.isTrusted, prevented: event.defaultPrevented,
          text: event.clipboardData?.getData('text/plain') ?? null,
          html: event.clipboardData?.getData('text/html') ?? null,
          fragment: event.clipboardData?.getData(mime) ?? null })
      })
      window.__nativeClipboardTransport = events
    }, payload)
    await page.locator('#probe-source').click()
    await page.keyboard.press('Control+a')
    await page.keyboard.press('Control+c')
    await page.waitForFunction(() => window.__nativeClipboardTransport.length >= 1, null, { timeout: 5000 })
    await page.locator('#probe-destination').click()
    await page.keyboard.press('Control+v')
    await page.waitForFunction(() => window.__nativeClipboardTransport.length >= 2, null, { timeout: 5000 })
    const events = await page.evaluate(() => window.__nativeClipboardTransport)
    assert.equal(await page.locator('#probe-destination').inputValue(), payload.text, 'Independent native paste did not update the destination')
    assert.deepEqual(pageErrors, [], 'Independent native transport raised browser errors')
    return { ...inspectClipboardTransport(events, payload), events, verified: true }
  } finally { await context.close() }
}
