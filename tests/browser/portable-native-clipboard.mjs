import assert from 'node:assert/strict'
import { assertClipboardEvent, assertRectorHtmlCarrier, assertRectorRichTextExport, assertStandardHtmlOnly } from './native-clipboard-contract.mjs'
import { probeClipboardControls, probeNativeClipboardTransport } from './native-clipboard-environment.mjs'

const sourceText = '<b>Alpha</b> Bravo'
const visibleSource = 'Alpha Bravo'
const source = '#source [contenteditable="true"]'
const destination = '#destination [contenteditable="true"]'
const complexSource = '#complex-source [contenteditable="true"]'
const mime = 'application/x-rector-fragment'
const complexText = '<b>Alpha</b> {{who}} Bravo'
const complexInline = { type: 'mention', dataVersion: 1, data: { id: 'person:42', name: 'Ada' } }
const complexFragment = { version: 2, parts: [{ kind: 'rich-text', html: complexText, inline: { who: complexInline } }] }
const read = page => page.evaluate(() => window.__clipboardAudit.read())
const text = state => state.blocks.map(block => block.data.text)
const history = state => [state.undo, state.redo]
async function awaitText(page, owner, expected) {
  await page.waitForFunction(({ owner, expected }) => JSON.stringify(window.__clipboardAudit.read()[owner].blocks.map(block => block.data.text)) === JSON.stringify(expected),
    { owner, expected }, { timeout: 5000 })
}
async function selectSource(page, selector = source, selected = visibleSource) {
  await page.locator(selector).click()
  await page.keyboard.press('Home')
  await page.keyboard.press('Shift+End')
  if (selected !== null) assert.equal((await read(page)).selection, selected, 'Native selection did not cover the author text')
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

function assertCanonicalTransfer(copied, pasted, expected) {
  assertRectorHtmlCarrier(pasted, expected)
  if (pasted.formats.includes(mime)) {
    assert.equal(pasted.fragment, copied.fragment, 'Present private MIME changed during native transport')
  } else {
    assert.equal(pasted.fragment, '', 'Absent private MIME has contradictory payload evidence')
  }
}
async function assertMentionPaste(page) {
  await page.waitForFunction(() => {
    const blocks = window.__clipboardAudit.read().destination.blocks
    return blocks.length === 1 && Object.keys(blocks[0].inline ?? {}).length === 1
  }, null, { timeout: 5000 })
  const state = (await read(page)).destination
  assert.equal(state.blocks.length, 1)
  const block = state.blocks[0]
  const [id] = Object.keys(block.inline)
  assert.deepEqual(block.inline[id], complexInline, 'Paste lost canonical mention identity')
  assert.equal(block.data.text, '<b>Alpha</b> {{' + id + '}} Bravo', 'Paste lost canonical rich text')
  assert.deepEqual(history(state), [true, false])
  assert.equal(await page.locator(destination).innerText(), 'Alpha @Ada Bravo')
  await undoRedo(page, 'destination', [''], [block.data.text])
  assert.deepEqual((await read(page)).destination.blocks, state.blocks, 'Redo changed canonical mention payload')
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
  ['native clipboard preserves exact canonical content between Rector instances', async page => {
    await selectSource(page)
    const copied = await clipboardAction(page, 'Control+c', { type: 'copy', target: 'source', prevented: true, text: visibleSource })
    assertRectorRichTextExport(copied, sourceText, { standardHtml: sourceText })
    await page.locator(destination).click()
    const pasted = await clipboardAction(page, 'Control+v', { type: 'paste', target: 'destination', prevented: true, text: visibleSource })
    await awaitText(page, 'destination', [sourceText])
    assert.deepEqual(text((await read(page)).source), [sourceText])
    assert.deepEqual(history((await read(page)).source), [false, false])
    await undoRedo(page, 'destination', [''], [sourceText])
    // Raw MIME remains a separately recorded platform diagnostic. The
    // editor contract is exact canonical transfer even when it is stripped.
    assertCanonicalTransfer(copied, pasted, { version: 2, parts: [{ kind: 'rich-text', html: sourceText }] })
  }],
  ['native HTML-only canonical carrier restores mention data without private MIME', async page => {
    await page.locator('#outside-canonical-source').click()
    await page.keyboard.press('Control+a')
    const copied = await clipboardAction(page, 'Control+c', {
      type: 'copy', target: 'outside-canonical-source', prevented: true, text: 'Alpha @Ada Bravo',
    })
    assert.equal(copied.fragment, '')
    assert.ok(!copied.formats.includes(mime))
    assertRectorHtmlCarrier(copied, complexFragment, { standardHtml: '<b>Alpha</b> @Ada Bravo' })
    await page.locator(destination).click()
    const pasted = await clipboardAction(page, 'Control+v', {
      type: 'paste', target: 'destination', prevented: true, text: 'Alpha @Ada Bravo',
    })
    assert.equal(pasted.fragment, '')
    assert.ok(!pasted.formats.includes(mime), 'Forced HTML-only case unexpectedly retained private MIME')
    assertRectorHtmlCarrier(pasted, complexFragment)
    await assertMentionPaste(page)
  }],
  ...['copy', 'cut'].map(operation => ['native ' + operation + '/paste preserves a complete mention between Rector instances', async page => {
    const before = (await read(page)).complex
    assert.deepEqual(before.blocks[0].inline, { who: complexInline })
    assert.equal(before.blocks[0].data.text, complexText)
    await selectSource(page, complexSource, null)
    const copied = await clipboardAction(page, operation === 'copy' ? 'Control+c' : 'Control+x', {
      type: operation, target: 'complex-source', prevented: true, text: 'Alpha @Ada Bravo',
    })
    assert.deepEqual(JSON.parse(copied.fragment), complexFragment)
    assertRectorHtmlCarrier(copied, complexFragment)
    const sourceAfter = (await read(page)).complex
    if (operation === 'copy') assert.deepEqual(sourceAfter, before)
    else {
      assert.deepEqual(text(sourceAfter), [''])
      assert.deepEqual(history(sourceAfter), [true, false])
      assert.ok(!sourceAfter.blocks[0].inline || !Object.keys(sourceAfter.blocks[0].inline).length)
    }
    await page.locator(destination).click()
    const pasted = await clipboardAction(page, 'Control+v', {
      type: 'paste', target: 'destination', prevented: true, text: 'Alpha @Ada Bravo',
    })
    assertCanonicalTransfer(copied, pasted, complexFragment)
    await assertMentionPaste(page)
    if (operation === 'cut') {
      await page.locator(complexSource).click()
      await undoRedo(page, 'complex', [complexText], [''])
      assert.deepEqual((await read(page)).complex.blocks, sourceAfter.blocks)
    }
  }]),
]

/** Native clipboard coverage is separate from the synthetic DOM fixture inventory. */
export async function runPortableNativeClipboard(browser, origin) {
  let transport
  try { transport = await probeNativeClipboardTransport(browser, origin) }
  catch (error) {
    transport = { verified: false, customMime: 'unknown', error: error?.stack || String(error) }
    try { transport.controls = await probeClipboardControls(browser, origin) }
    catch (controlError) { transport.controlError = controlError?.stack || String(controlError) }
  }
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
