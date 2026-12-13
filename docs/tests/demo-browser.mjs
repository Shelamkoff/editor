import assert from 'node:assert/strict'
import { setTimeout as delay } from 'node:timers/promises'

export async function pressDemoKey(page, key, keyCode, { code = key, modifiers = 0, text } = {}) {
  const event = { key, code, windowsVirtualKeyCode: keyCode, modifiers }
  const down = text === undefined ? { type: 'rawKeyDown' } : { type: 'keyDown', text }
  await page.send('Input.dispatchKeyEvent', { ...event, ...down })
  await page.send('Input.dispatchKeyEvent', { ...event, type: 'keyUp' })
}

export async function waitFor(page, expression) {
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

export async function click(page, selector) {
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
