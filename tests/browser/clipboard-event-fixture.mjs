// Synthetic fixture transport only. Native keyboard/clipboard tests do not use
// this adapter. Firefox may discard the supplied DataTransfer (Mozilla 2027025).
// Probe a separate transfer before constructing events with actual fixture data.
export function createClipboardFixture(realm = globalThis) {
  const probes = new Map()
  function probe(type) {
    if (probes.has(type)) return probes.get(type)
    const result = { type, sameTransfer: false, text: false, html: false, privateFormat: false, file: false, writable: false, usable: false, error: null }
    try {
      const transfer = new realm.DataTransfer()
      transfer.setData('text/plain', 'fixture text')
      transfer.setData('text/html', '<b>fixture HTML</b>')
      transfer.setData('application/x-rector-fixture', 'fixture private')
      transfer.items.add(new realm.File(['probe'], 'probe.txt', { type: 'text/plain' }))
      const target = new realm.EventTarget()
      const event = new realm.ClipboardEvent(type, { clipboardData: transfer, bubbles: true, cancelable: true })
      target.addEventListener(type, received => {
        try {
          const data = received.clipboardData
          result.sameTransfer = data === transfer
          result.text = data?.getData('text/plain') === 'fixture text'
          result.html = data?.getData('text/html') === '<b>fixture HTML</b>'
          result.privateFormat = data?.getData('application/x-rector-fixture') === 'fixture private'
          result.file = data?.files?.length === 1 && data.files[0].name === 'probe.txt' && data.files[0].size === 5
          if (type !== 'paste') data?.setData('text/plain', 'fixture output')
        } catch (error) { result.error = String(error) }
      }, { once: true })
      target.dispatchEvent(event)
      result.writable = type === 'paste' || transfer.getData('text/plain') === 'fixture output'
      result.usable = !result.error && result.sameTransfer && result.text && result.html && result.privateFormat && result.file && result.writable
    } catch (error) { result.error = String(error) }
    const observation = Object.freeze(result)
    probes.set(type, observation)
    return observation
  }

  function createEvent(type, init) {
    if (init?.clipboardData == null || probe(type).usable) return new realm.ClipboardEvent(type, init)
    const { clipboardData, ...options } = init
    const event = new realm.ClipboardEvent(type, options)
    // Keep an actual untrusted ClipboardEvent, with its normal dispatch,
    // cancellation and propagation semantics. Adapt only fixture data delivery.
    Object.defineProperty(event, 'clipboardData', { value: clipboardData, configurable: true })
    return event
  }

  return { probe, createEvent }
}

const fixture = createClipboardFixture()
export const createSyntheticClipboardEvent = fixture.createEvent
export const probeSyntheticClipboardEvent = fixture.probe
