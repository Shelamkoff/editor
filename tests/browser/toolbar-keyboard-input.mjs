// A narrow test-only port. The fixture asks its browser runner for an actual
// keyboard gesture; it cannot ask the host to evaluate code or issue arbitrary
// CDP commands. In particular, never synthesize an isTrusted value in the DOM.
const codes = Object.freeze({ Tab: 9, Enter: 13, Escape: 27, ArrowUp: 38, ArrowDown: 40 })

export function validateToolbarKey(request) {
  if (!Number.isSafeInteger(request?.id) || request.id < 1 || typeof request.key !== 'string' || !Object.hasOwn(codes, request.key)) {
    throw new TypeError('Invalid native toolbar key request')
  }
  return request.key
}

export async function dispatchToolbarCdpKey(client, request) {
  const key = validateToolbarKey(request), code = codes[key]
  const params = { key, code: key, windowsVirtualKeyCode: code, nativeVirtualKeyCode: code }
  // Enter has a native carriage-return keypress/default activation. A raw
  // keydown alone can reach a button's listener without activating it.
  const down = key === 'Enter'
    ? { ...params, type: 'keyDown', text: '\r', unmodifiedText: '\r' }
    : { ...params, type: 'rawKeyDown' }
  await client.send('Input.dispatchKeyEvent', down)
  await client.send('Input.dispatchKeyEvent', { ...params, type: 'keyUp' })
}

// One outstanding request, scoped to this page's global. The runners service
// it only on toolbar-keyboard.html and only while that navigation is current.
export function createToolbarKeyboard(view) {
  let serial = 0, pending = null
  view.__resolveToolbarKey = (id, error) => {
    if (!pending || pending.id !== id) return false
    const request = pending
    pending = null
    view.__toolbarKeyRequest = null
    if (error === null) request.resolve()
    else request.reject(new Error(error))
    return true
  }
  return key => {
    const request = { id: ++serial, key }
    validateToolbarKey(request)
    if (pending) throw new Error('Native toolbar gesture is already pending')
    return new Promise((resolve, reject) => {
      pending = { id: request.id, resolve, reject }
      view.__toolbarKeyRequest = request
    })
  }
}
