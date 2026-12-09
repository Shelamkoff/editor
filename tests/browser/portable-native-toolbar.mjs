import assert from 'node:assert/strict'

const read = page => page.evaluate(() => window.__toolbarAudit.read())
const history = state => [state.undo, state.redo]
async function awaitLevel(page, level) {
  await page.waitForFunction(level => {
    const state = window.__toolbarAudit.read()
    return state.blocks.length === 1 && state.blocks[0].data.level === level && state.authorFocused
  }, level, { timeout: 5000 })
}

/** Real Tab/Arrow/Enter input. No focus(), synthetic Selection or event patch. */
export async function runPortableNativeToolbar(browser, origin) {
  const results = []
  for (const cancelFirst of [false, true]) for (const backward of [false, true]) {
    const result = { name: `Native Tab reaches Heading controls${cancelFirst ? ', cancels and reopens' : ''} and applies one ${backward ? 'backward' : 'forward'} selection action`,
      status: 'FAIL', pageErrors: [], focusPath: [], observations: null, error: null }
    let context, page
    try {
      context = await browser.newContext({ viewport: { width: 1400, height: 1000 } })
      page = await context.newPage()
      page.on('pageerror', error => result.pageErrors.push(String(error)))
      const url = origin + '/tests/browser/portable-native-toolbar.html'
      const response = await page.goto(url, { waitUntil: 'load', timeout: 30000 })
      assert.ok(response?.ok() && page.url() === url, 'Native toolbar fixture navigation failed')
      await page.waitForFunction(() => Boolean(window.__toolbarAudit), null, { timeout: 30000 })
      await page.evaluate(() => window.__toolbarAudit.ready())
      await page.locator('#toolbar-owner [data-block-id="a"] [contenteditable="true"]').click()
      await page.keyboard.press(backward ? 'End' : 'Home')
      await page.keyboard.press(backward ? 'Shift+Home' : 'Shift+End')
      const trigger = page.locator('#toolbar-owner .oe-inline-toolbar__level-select')
      await trigger.waitFor({ state: 'visible', timeout: 5000 })
      await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))))
      const initial = await read(page)
      const expected = backward ? [11, 0] : [0, 11]
      assert.equal(initial.native.text, 'Alpha bravo', 'Keyboard selection did not cover the heading')
      assert.deepEqual([initial.native.anchor, initial.native.focus], expected)
      assert.deepEqual(history(initial), [false, false])
      // The actual DOM includes the block toolbar buttons. Follow the normal
      // bounded keyboard path without changing the controls' tab indices.
      let state = initial
      for (let count = 0; count < 8 && !state.levelFocused; count++) {
        await page.keyboard.press('Tab')
        state = await read(page)
        result.focusPath.push({ focus: state.focus, native: state.native, levelFocused: state.levelFocused })
      }
      assert.ok(state.levelFocused, 'Native tab order did not reach the Heading level control')
      assert.deepEqual(state.blocks, initial.blocks, 'Keyboard navigation changed authored content')
      assert.deepEqual(history(state), [false, false])
      if (cancelFirst) {
        await page.keyboard.press('ArrowUp')
        const opened = await read(page)
        assert.equal(opened.expanded, 'true')
        assert.equal(opened.actionFocused, 'h6', 'ArrowUp did not focus the last Heading choice')
        assert.deepEqual(opened.blocks, initial.blocks)
        assert.deepEqual(history(opened), [false, false])
        await page.keyboard.press('Escape')
        await page.waitForFunction(() => {
          const state = window.__toolbarAudit.read()
          return state.expanded === 'false' && state.levelFocused
        }, null, { timeout: 5000 })
        const cancelled = await read(page)
        assert.deepEqual(cancelled.blocks, initial.blocks, 'Escape changed authored content')
        assert.deepEqual(history(cancelled), [false, false], 'Escape created history')
        if (cancelled.native.rangeCount !== 0) {
          assert.deepEqual([cancelled.native.anchor, cancelled.native.focus], expected,
            'Escape changed the retained native range')
        }
        // On browsers clearing Selection for menu focus, reopening and the
        // subsequent committed action must still prove the entire interval.
      }
      await page.keyboard.press('ArrowDown')
      state = await read(page)
      assert.equal(state.expanded, 'true', 'Keyboard focus transfer lost the admitted heading selection')
      assert.equal(state.actionFocused, 'h2')
      await page.keyboard.press('ArrowDown')
      assert.equal((await read(page)).actionFocused, 'h3')
      await page.keyboard.press('Enter')
      await awaitLevel(page, 3)
      const after = await read(page)
      assert.deepEqual(after.blocks[0].data, { text: 'Alpha bravo', level: 3 })
      assert.deepEqual(history(after), [true, false])
      assert.deepEqual([after.native.anchor, after.native.focus], expected, 'Accepted action lost the directed author range')
      for (const key of ['Tab', 'ArrowDown', 'Enter', ...(cancelFirst ? ['ArrowUp', 'Escape'] : [])]) {
        assert.ok(after.events.some(event => event.type === 'keydown' && event.trusted && event.key === key), 'Missing trusted keyboard input: ' + key)
      }
      await page.keyboard.press('Control+z')
      await awaitLevel(page, 2)
      state = await read(page)
      assert.deepEqual(state.blocks, initial.blocks)
      assert.deepEqual(history(state), [false, true])
      assert.deepEqual([state.native.anchor, state.native.focus], expected, 'Undo lost the directed author range')
      await page.keyboard.press('Control+Shift+z')
      await awaitLevel(page, 3)
      state = await read(page)
      assert.deepEqual(state.blocks, after.blocks)
      assert.deepEqual(history(state), [true, false])
      assert.deepEqual([state.native.anchor, state.native.focus], expected, 'Redo lost the directed author range')
      result.status = 'PASS'
    } catch (error) { result.error = error?.stack || String(error) }
    finally {
      try {
        if (page && await page.evaluate(() => Boolean(window.__toolbarAudit))) {
          result.observations = await read(page)
          await page.evaluate(() => window.__toolbarAudit.destroy())
        }
      } catch (error) { result.status = 'FAIL'; result.error = [result.error, 'Fixture disposal: ' + String(error)].filter(Boolean).join('\n') }
      try { await context?.close() }
      catch (error) { result.status = 'FAIL'; result.error = [result.error, 'Context disposal: ' + String(error)].filter(Boolean).join('\n') }
      if (result.pageErrors.length) { result.status = 'FAIL'; result.error = [result.error, 'Uncaught browser errors: ' + JSON.stringify(result.pageErrors)].filter(Boolean).join('\n') }
      results.push(result)
      console.log('Native toolbar: ' + result.name + ': ' + result.status)
      if (result.status !== 'PASS') console.error(result.error + '\nFocus path: ' + JSON.stringify(result.focusPath))
    }
  }
  return { planned: 4, completed: results.length === 4, results,
    passed: results.length === 4 && results.every(result => result.status === 'PASS') }
}
