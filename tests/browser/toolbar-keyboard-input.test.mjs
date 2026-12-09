import test from 'node:test'
import assert from 'node:assert/strict'
import { setImmediate } from 'node:timers/promises'
import { createToolbarKeyboard, dispatchToolbarCdpKey, validateToolbarKey } from './toolbar-keyboard-input.mjs'

test('native toolbar input sends a paired key gesture to the browser and awaits both deliveries', async () => {
  const calls = []
  const releases = []
  const client = { send(method, params) {
    calls.push([method, params])
    return new Promise(resolve => releases.push(resolve))
  } }
  let settled = false
  const pending = dispatchToolbarCdpKey(client, { id: 1, key: 'Tab' }).then(() => { settled = true })
  const down = { key: 'Tab', code: 'Tab', windowsVirtualKeyCode: 9, nativeVirtualKeyCode: 9, type: 'rawKeyDown' }
  assert.deepEqual(calls, [['Input.dispatchKeyEvent', down]])
  releases[0]()
  await setImmediate()
  assert.deepEqual(calls, [['Input.dispatchKeyEvent', down], ['Input.dispatchKeyEvent', { ...down, type: 'keyUp' }]])
  assert.equal(settled, false, 'keydown alone must not acknowledge the gesture')
  releases[1]()
  await pending
  assert.equal(settled, true)
})

test('native toolbar input admits only the documented key gestures and positive integer request ids', async () => {
  for (const [key, code] of [['Tab', 9], ['Enter', 13], ['Escape', 27], ['ArrowUp', 38], ['ArrowDown', 40]]) {
    const request = { id: 2, key }, calls = []
    assert.equal(validateToolbarKey(request), key)
    await dispatchToolbarCdpKey({ async send(method, params) { calls.push([method, params]) } }, request)
    const params = { key, code: key, windowsVirtualKeyCode: code, nativeVirtualKeyCode: code }
    const down = key === 'Enter'
      ? { ...params, type: 'keyDown', text: '\r', unmodifiedText: '\r' }
      : { ...params, type: 'rawKeyDown' }
    assert.deepEqual(calls, [
      ['Input.dispatchKeyEvent', down],
      ['Input.dispatchKeyEvent', { ...params, type: 'keyUp' }],
    ])
  }
  const invalid = [null, {}, { id: 0, key: 'Tab' }, { id: 1.5, key: 'Tab' }, { id: '1', key: 'Tab' },
    { id: 1, key: ['Tab'] }, { id: 1, key: 'constructor' }, { id: 1, key: 'Control+a' }, { id: 1, key: 'Input.insertText' }]
  for (const request of invalid) {
    const calls = []
    assert.throws(() => validateToolbarKey(request), TypeError)
    await assert.rejects(dispatchToolbarCdpKey({ async send(...args) { calls.push(args) } }, request), TypeError)
    assert.deepEqual(calls, [])
  }
})

test('the page admits one outstanding gesture and ignores a stale acknowledgement', async () => {
  const view = {}, press = createToolbarKeyboard(view)
  const first = press('Tab')
  assert.deepEqual(view.__toolbarKeyRequest, { id: 1, key: 'Tab' })
  assert.throws(() => press('Enter'), /already pending/)
  assert.equal(view.__resolveToolbarKey(2, null), false)
  assert.deepEqual(view.__toolbarKeyRequest, { id: 1, key: 'Tab' })
  assert.equal(view.__resolveToolbarKey(1, null), true)
  await first
  assert.equal(view.__toolbarKeyRequest, null)
  const second = press('Enter'), id = view.__toolbarKeyRequest.id
  assert.ok(id > 1)
  assert.equal(view.__resolveToolbarKey(1, null), false)
  assert.deepEqual(view.__toolbarKeyRequest, { id, key: 'Enter' })
  assert.equal(view.__resolveToolbarKey(id, 'Host refused the key'), true)
  await assert.rejects(second, /Host refused the key/)
  assert.equal(view.__toolbarKeyRequest, null)
  const next = press('Escape')
  assert.equal(view.__resolveToolbarKey(view.__toolbarKeyRequest.id, null), true)
  await next
})

for (const failedStage of ['keyDown', 'keyUp']) {
  test(`failed ${failedStage} delivery cannot acknowledge a native Enter gesture`, async () => {
    const failure = new Error(`Browser refused ${failedStage}`)
    const delivered = []
    const client = { async send(method, params) {
      assert.equal(method, 'Input.dispatchKeyEvent')
      delivered.push(params.type)
      if (params.type === failedStage) throw failure
    } }
    await assert.rejects(dispatchToolbarCdpKey(client, { id: 1, key: 'Enter' }), error => error === failure)
    assert.deepEqual(delivered, failedStage === 'keyDown' ? ['keyDown'] : ['keyDown', 'keyUp'])
  })
}
