import assert from 'node:assert/strict'
import { assertClipboardEvent, assertRectorRichTextExport, assertStandardHtmlOnly } from './native-clipboard-contract.mjs'
import { probeNativeClipboardTransport } from './native-clipboard-environment.mjs'

const sourceText = '<b>Alpha</b> Bravo'
const visibleSource = 'Alpha Bravo'
const source = '#source [contenteditable="true"]'
const destination = '#destination [contenteditable="true"]'
const read = page => page.evaluate(() => window.__clipboardAudit.read())
const text = state => state.blocks.map(block => block.data.text)
const history = state => [state.undo, state.redo]
async function awaitText(page, owner, expected) {
  await page.waitForFunction(({ owner, expected }) => JSON.stringify(window.__clipboardAudit.read()[owner].blocks.map(block => block.data.text)) === JSON.stringify(expected),
    { owner, expected }, { timeout: 5000 })
}
async function selectSource(page) {
  await page.locator(source).click()
  await page.keyboard.press('Home')
  await page.keyboard.press('Shift+End')
  assert.equal((await read(page)).selection, visibleSource, 'Native selection did not cover the author text')
}
async function clipboardAction(page, shortcut, expected) {
  const count = (await read(page)).events.length
  await page.keyboard.press(shortcut)
  await page.waitForFunction(count => window.__clipboardAudit.read().events.length > count, count, { timeout: 5000 })
  return assertClipboardEvent((await read(page)).events, count, expected)
}
async function undoRedo(page, owner, before, after) {
  await page.keyboard.press('Control+z')
  await awaitText(page, owner, before)
  assert.deepEqual(history((await read(page))[owner]), [false, true], 'Undo must restore the whole action')
  await page.keyboard.press('Control+Shift+z')
  await awaitText(page, owner, after)
  assert.deepEqual(history((await read(page))[owner]), [true, false])
}

const cases = [
  ['external text copied into Rector through trusted keyboard events', async page => {
    await page.locator('#outside-source').click()
    await page.keyboard.press('Control+a')
    await clipboardAction(page, 'Control+c', { type: 'copy', target: 'outside-source', prevented: false })
    await page.locator(destination).click()
    await clipboardAction(page, 'Control+v', { type: 'paste', target: 'destination', prevented: true, text: 'External text' })
    await awaitText(page, 'destination', ['External text'])
    const state = await read(page)
    assert.deepEqual(history(state.destination), [true, false])
    assert.deepEqual(text(state.source), [sourceText])
    await undoRedo(page, 'destination', [''], ['External text'])
  }],
  ['external standard HTML imports formatting through trusted keyboard events without private MIME', async page => {
    const expected = '<b>External bold</b> and <i>italic</i>'
    await page.locator('#outside-html-source').click()
    await page.keyboard.press('Control+a')
    const copied = await clipboardAction(page, 'Control+c', {
      type: 'copy', target: 'outside-html-source', prevented: true, text: 'External bold and italic',
    })
    assertStandardHtmlOnly(copied)
    assert.equal(copied.html, expected, 'Independent application published unexpected HTML')
    await page.locator(destination).click()
    const pasted = await clipboardAction(page, 'Control+v', {
      type: 'paste', target: 'destination', prevented: true, text: 'External bold and italic',
    })
    assertStandardHtmlOnly(pasted)
    await awaitText(page, 'destination', [expected])
    const state = await read(page)
    assert.deepEqual(history(state.destination), [true, false])
    assert.deepEqual(text(state.source), [sourceText], 'Standard HTML paste changed the other editor')
    assert.deepEqual(history(state.source), [false, false])
    await undoRedo(page, 'destination', [''], [expected])
  }],
  ...['copy', 'cut'].map(operation => [`Rector ${operation} transfers text into an independent textarea`, async page => {
    await selectSource(page)
    const copied = await clipboardAction(page, operation === 'copy' ? 'Control+c' : 'Control+x',
      { type: operation, target: 'source', prevented: true, text: visibleSource })
    assertRectorRichTextExport(copied, sourceText, { standardHtml: sourceText })
    await awaitText(page, 'source', [operation === 'copy' ? sourceText : ''])
    assert.deepEqual(history((await read(page)).source), operation === 'copy' ? [false, false] : [true, false])
    await page.locator('#outside-destination').click()
    await clipboardAction(page, 'Control+v', { type: 'paste', target: 'outside-destination', prevented: false, text: visibleSource })
    await page.waitForFunction(expected => document.querySelector('#outside-destination').value === expected, visibleSource, { timeout: 5000 })
    if (operation === 'cut') {
      await page.locator(source).click()
      await undoRedo(page, 'source', [sourceText], [''])
    } else assert.deepEqual(text((await read(page)).source), [sourceText])
  }]),
  ['native clipboard preserves the private fragment between Rector instances', async page => {
    await selectSource(page)
    const copied = await clipboardAction(page, 'Control+c', { type: 'copy', target: 'source', prevented: true, text: visibleSource })
    assertRectorRichTextExport(copied, sourceText, { standardHtml: sourceText })
    await page.locator(destination).click()
    const pasted = await clipboardAction(page, 'Control+v', { type: 'paste', target: 'destination', prevented: true, text: visibleSource })
    await awaitText(page, 'destination', [sourceText])
    assert.deepEqual(text((await read(page)).source), [sourceText])
    assert.deepEqual(history((await read(page)).source), [false, false])
    await undoRedo(page, 'destination', [''], [sourceText])
    // Check the user-visible transfer and history before reporting the exact
    // private-format failure. HTML fallback must not count as private transfer.
    assert.equal(pasted.fragment, copied.fragment, 'Native private clipboard format was lost')
    assertRectorRichTextExport(pasted, sourceText)
  }],
]

/** Native clipboard coverage is separate from the synthetic DOM fixture inventory. */
export async function runPortableNativeClipboard(browser, origin) {
  let transport
  try { transport = await probeNativeClipboardTransport(browser, origin) }
  catch (error) { transport = { verified: false, customMime: 'unknown', error: error?.stack || String(error) } }
  console.log('Independent native clipboard transport: ' + JSON.stringify(transport))
  const results = []
  for (const [name, run] of cases) {
    const result = { name, status: 'FAIL', pageErrors: [], observations: null, error: null }
    let context, page
    try {
      context = await browser.newContext({ viewport: { width: 1400, height: 1000 } })
      page = await context.newPage()
      page.on('pageerror', error => result.pageErrors.push(String(error)))
      const url = origin + '/tests/browser/portable-native-clipboard.html'
      const response = await page.goto(url, { waitUntil: 'load', timeout: 30_000 })
      assert.ok(response?.ok() && page.url() === url, 'Native clipboard fixture navigation failed')
      await page.waitForFunction(() => Boolean(window.__clipboardAudit), null, { timeout: 30_000 })
      await run(page)
      result.status = 'PASS'
    } catch (error) { result.error = error?.stack || String(error) }
    finally {
      try {
        if (page && await page.evaluate(() => Boolean(window.__clipboardAudit))) {
          result.observations = await read(page)
          await page.evaluate(() => window.__clipboardAudit.destroy())
        }
      } catch (error) { result.status = 'FAIL'; result.error = [result.error, 'Fixture disposal: ' + String(error)].filter(Boolean).join('\n') }
      try { await context?.close() }
      catch (error) { result.status = 'FAIL'; result.error = [result.error, 'Context disposal: ' + String(error)].filter(Boolean).join('\n') }
      if (result.pageErrors.length) { result.status = 'FAIL'; result.error = [result.error, 'Uncaught browser errors: ' + JSON.stringify(result.pageErrors)].filter(Boolean).join('\n') }
      results.push(result)
      console.log('Native clipboard: ' + name + ': ' + result.status)
      if (result.status !== 'PASS') console.error(result.error)
    }
  }
  return { planned: cases.length, completed: results.length === cases.length, transport, results,
    passed: transport.verified === true && results.length === cases.length && results.every(result => result.status === 'PASS') }
}
