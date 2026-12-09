import assert from 'node:assert/strict'

const read = page => page.evaluate(() => window.__selectionAudit.read())
const before = ['Alpha', 'Bravo']
const after = ['A<b>lpha</b>', '<b>Brav</b>o']
const text = state => state.blocks.map(block => block.data.text)
const history = state => [state.undo, state.redo]
async function awaitText(page, expected) {
  await page.waitForFunction(expected => JSON.stringify(window.__selectionAudit.read().blocks.map(block => block.data.text)) === JSON.stringify(expected),
    expected, { timeout: 5000 })
}

/** Real drag and toolbar actions; never install a substitute Selection or Range. */
export async function runPortableNativeSelection(browser, origin) {
  const results = []
  for (const backward of [false, true]) {
    const result = { name: `Native ${backward ? 'backward' : 'forward'} cross-host drag formats both blocks and replays one history action`,
      status: 'FAIL', pageErrors: [], selected: null, observations: null, error: null }
    let context, page
    try {
      context = await browser.newContext({ viewport: { width: 1400, height: 1000 } })
      page = await context.newPage()
      page.on('pageerror', error => result.pageErrors.push(String(error)))
      const url = origin + '/tests/browser/portable-native-selection.html'
      const response = await page.goto(url, { waitUntil: 'load', timeout: 30000 })
      assert.ok(response?.ok() && page.url() === url, 'Native selection fixture navigation failed')
      await page.waitForFunction(() => Boolean(window.__selectionAudit), null, { timeout: 30000 })
      await page.evaluate(() => window.__selectionAudit.ready())
      const points = await page.evaluate(() => ({ start: window.__selectionAudit.point('a', 1), end: window.__selectionAudit.point('b', 4) }))
      const [from, to] = backward ? [points.end, points.start] : [points.start, points.end]
      await page.mouse.move(from.x, from.y)
      await page.mouse.down()
      await page.mouse.move(to.x, to.y, { steps: 16 })
      await page.mouse.up()
      await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))))
      result.selected = await read(page)
      assert.deepEqual(result.selected.selected, ['a', 'b'], 'Native drag lost a logical selection owner')
      assert.deepEqual(text(result.selected), before, 'Selection gesture changed the authored document')
      assert.deepEqual(history(result.selected), [false, false], 'Selection gesture entered history')
      assert.ok(result.selected.events.some(event => event.type === 'mousedown' && event.trusted && event.blockId === (backward ? 'b' : 'a')))
      assert.ok(result.selected.events.some(event => event.type === 'mousemove' && event.trusted))
      assert.ok(result.selected.events.some(event => event.type === 'mouseup' && event.trusted))
      assert.deepEqual(result.selected.highlight, [{ start: { id: 'a', offset: 1, text: 'Alpha' },
        end: { id: 'b', offset: 4, text: 'Bravo' }, text: 'lphaBrav' }], 'Visible logical highlight does not cover the requested interval')
      const bold = page.locator('#selection-owner .oe-inline-toolbar [data-tool="bold"]')
      await bold.click({ timeout: 5000 })
      await awaitText(page, after)
      const formatted = await read(page)
      assert.ok(formatted.events.some(event => event.type === 'mousedown' && event.trusted && event.tool === 'bold'), 'Formatting did not receive a trusted pointer action')
      assert.deepEqual(history(formatted), [true, false])
      await page.keyboard.press('Control+z')
      await awaitText(page, before)
      assert.deepEqual(history(await read(page)), [false, true])
      await page.keyboard.press('Control+Shift+z')
      await awaitText(page, after)
      assert.deepEqual(history(await read(page)), [true, false])
      result.status = 'PASS'
    } catch (error) { result.error = error?.stack || String(error) }
    finally {
      try {
        if (page && await page.evaluate(() => Boolean(window.__selectionAudit))) {
          result.observations = await read(page)
          await page.evaluate(() => window.__selectionAudit.destroy())
        }
      } catch (error) { result.status = 'FAIL'; result.error = [result.error, 'Fixture disposal: ' + String(error)].filter(Boolean).join('\n') }
      try { await context?.close() }
      catch (error) { result.status = 'FAIL'; result.error = [result.error, 'Context disposal: ' + String(error)].filter(Boolean).join('\n') }
      if (result.pageErrors.length) { result.status = 'FAIL'; result.error = [result.error, 'Uncaught browser errors: ' + JSON.stringify(result.pageErrors)].filter(Boolean).join('\n') }
      results.push(result)
      console.log('Native selection: ' + result.name + ': ' + result.status)
      if (result.status !== 'PASS') console.error(result.error)
    }
  }
  return { planned: 2, completed: results.length === 2, results,
    passed: results.length === 2 && results.every(result => result.status === 'PASS') }
}
