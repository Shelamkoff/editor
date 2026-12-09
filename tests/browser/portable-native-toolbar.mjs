import assert from 'node:assert/strict'

const read = page => page.evaluate(() => window.__toolbarAudit.read())
const history = state => [state.undo, state.redo]
async function awaitDocument(page, blocks) {
  await page.waitForFunction(expected => {
    const state = window.__toolbarAudit.read()
    return JSON.stringify(state.blocks) === JSON.stringify(expected) && state.authorFocused
  }, blocks, { timeout: 5000 })
}
const menuLevels = [
  { id: 'h2', checked: 'true' },
  ...['h3', 'h4', 'h5', 'h6'].map(id => ({ id, checked: 'false' })),
]
const endpoints = state => [state.native.anchor, state.native.focus]

function assertInterval(state, expected, message) {
  assert.ok(state.authorFocused, message + ': author field is not focused')
  assert.deepEqual(endpoints(state), expected, message + ': directed endpoints changed')
  assert.equal(state.native.text, 'Alpha bravo'.slice(Math.min(...expected), Math.max(...expected)),
    message + ': selected text changed')
}

async function nativePartialSelection(page, backward) {
  // Select offsets 1..7 using only the actual browser keyboard. Never set
  // Selection or emulate a successful keyboard focus handoff in the fixture.
  await page.keyboard.press('Home')
  for (let count = 0; count < (backward ? 7 : 1); count++) await page.keyboard.press('ArrowRight')
  for (let count = 0; count < 6; count++) await page.keyboard.press(backward ? 'Shift+ArrowLeft' : 'Shift+ArrowRight')
}

const cases = [
  ...[false, true].flatMap(cancelFirst => [false, true].map(backward => ({ operation: 'heading', cancelFirst, backward }))),
  ...[false, true].map(backward => ({ operation: 'last-level', cancelFirst: false, backward })),
  ...['bold', 'align'].flatMap(operation => [false, true].map(backward => ({ operation, cancelFirst: true, backward }))),
]


/** Real Tab/Arrow/Enter input. No focus(), synthetic Selection or event patch. */
export async function runPortableNativeToolbar(browser, origin) {
  const results = []
  for (const { operation, cancelFirst, backward } of cases) {
    const direction = backward ? 'backward' : 'forward'
    const name = operation === 'heading'
      ? `Native Tab reaches Heading controls${cancelFirst ? ', cancels and reopens' : ''} and applies one ${direction} selection action`
      : operation === 'last-level'
        ? `Native ArrowUp and Enter select the last Heading level for a ${direction} partial selection`
        : `Native keyboard ${operation} after Heading Escape preserves a ${direction} partial selection and one history action`
    const result = { name,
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
      if (operation === 'heading') {
        await page.keyboard.press(backward ? 'End' : 'Home')
        await page.keyboard.press(backward ? 'Shift+Home' : 'Shift+End')
      } else await nativePartialSelection(page, backward)
      const trigger = page.locator('#toolbar-owner .oe-inline-toolbar__level-select')
      await trigger.waitFor({ state: 'visible', timeout: 5000 })
      await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))))
      const initial = await read(page)
      const expected = operation === 'heading' ? (backward ? [11, 0] : [0, 11]) : (backward ? [7, 1] : [1, 7])
      assertInterval(initial, expected, 'Native initial selection')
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
        assert.deepEqual(opened.levels, menuLevels, 'Heading choices or radio state changed')
        assert.deepEqual(opened.blocks, initial.blocks)
        assert.deepEqual(history(opened), [false, false])
        await page.keyboard.press('Escape')
        await page.waitForFunction(() => {
          const state = window.__toolbarAudit.read()
          return state.expanded === 'false' && state.levelFocused
        }, null, { timeout: 5000 })
        const cancelled = state = await read(page)
        assert.deepEqual(cancelled.blocks, initial.blocks, 'Escape changed authored content')
        assert.deepEqual(history(cancelled), [false, false], 'Escape created history')
        if (cancelled.native.rangeCount !== 0) {
          assert.deepEqual([cancelled.native.anchor, cancelled.native.focus], expected,
            'Escape changed the retained native range')
        }
        // On browsers clearing Selection for menu focus, reopening and the
        // subsequent committed action must still prove the entire interval.
      }
      const keys = ['Tab', 'Enter']
      if (cancelFirst) keys.push('ArrowUp', 'Escape')
      let expectedBlocks
      if (operation === 'heading' || operation === 'last-level') {
        const last = operation === 'last-level'
        await page.keyboard.press(last ? 'ArrowUp' : 'ArrowDown')
        keys.push(last ? 'ArrowUp' : 'ArrowDown')
        state = await read(page)
        assert.equal(state.expanded, 'true', 'Keyboard focus transfer lost the admitted heading selection')
        assert.equal(state.actionFocused, last ? 'h6' : 'h2')
        assert.deepEqual(state.levels, menuLevels, 'Heading choices or radio state changed')
        if (!last) {
          await page.keyboard.press('ArrowDown')
          assert.equal((await read(page)).actionFocused, 'h3')
        }
        await page.keyboard.press('Enter')
        expectedBlocks = [{ ...initial.blocks[0], data: { ...initial.blocks[0].data, level: last ? 6 : 3 } }]
      } else {
        // Escape has returned focus to the Heading trigger. Real Tab must
        // continue the admitted interval to the next formatting control.
        for (let count = 0; count < 4 && state.toolFocused !== operation; count++) {
          await page.keyboard.press('Tab')
          state = await read(page)
          result.focusPath.push({ focus: state.focus, native: state.native, toolFocused: state.toolFocused })
        }
        assert.equal(state.toolFocused, operation, 'Native Tab failed to reach the requested formatting control')
        assert.deepEqual(state.blocks, initial.blocks, 'Navigation changed authored content')
        assert.deepEqual(history(state), [false, false])
        await page.keyboard.press('Enter')
        if (operation === 'align') {
          const panel = page.locator('#toolbar-owner .oe-inline-toolbar__align-panel')
          await panel.waitFor({ state: 'visible', timeout: 5000 })
          state = await read(page)
          assert.deepEqual(state.blocks, initial.blocks, 'Opening alignment changed authored content')
          assert.deepEqual(history(state), [false, false])
          for (let count = 0; count < 5 && state.alignFocused !== 'Align center'; count++) {
            await page.keyboard.press('Tab')
            state = await read(page)
          }
          assert.equal(state.alignFocused, 'Align center', 'Native Tab did not reach the alignment action')
          await page.keyboard.press('Enter')
          expectedBlocks = [{ ...initial.blocks[0], tunes: { textAlign: 'center' } }]
        } else expectedBlocks = [{ ...initial.blocks[0], data: { ...initial.blocks[0].data, text: 'A<b>lpha b</b>ravo' } }]
      }
      await awaitDocument(page, expectedBlocks)
      const after = await read(page)
      assert.deepEqual(after.blocks, expectedBlocks)
      assert.deepEqual(history(after), [true, false])
      assertInterval(after, expected, 'Accepted action')
      for (const key of keys) {
        assert.ok(after.events.some(event => event.type === 'keydown' && event.trusted && event.key === key), 'Missing trusted keyboard input: ' + key)
      }
      await page.keyboard.press('Control+z')
      await awaitDocument(page, initial.blocks)
      state = await read(page)
      assert.deepEqual(state.blocks, initial.blocks)
      assert.deepEqual(history(state), [false, true])
      assertInterval(state, expected, 'Undo')
      await page.keyboard.press('Control+Shift+z')
      await awaitDocument(page, expectedBlocks)
      state = await read(page)
      assert.deepEqual(state.blocks, expectedBlocks)
      assert.deepEqual(history(state), [true, false])
      assertInterval(state, expected, 'Redo')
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
  const planned = cases.length
  return { planned, completed: results.length === planned, results,
    passed: results.length === planned && results.every(result => result.status === 'PASS') }
}
