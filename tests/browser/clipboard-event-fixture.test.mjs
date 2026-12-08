import test from 'node:test'
import assert from 'node:assert/strict'
import { createClipboardFixture } from './clipboard-event-fixture.mjs'

function realm(supportsTransfer) {
  class Transfer {
    #values = new Map()
    files = []
    items = { add: file => this.files.push(file) }
    setData(type, value) { this.#values.set(type, value) }
    getData(type) { return this.#values.get(type) ?? '' }
  }
  class Clipboard extends Event {
    constructor(type, options = {}) {
      super(type, options)
      Object.defineProperty(this, 'clipboardData', {
        configurable: true,
        value: supportsTransfer ? options.clipboardData ?? null : new Transfer(),
      })
    }
  }
  return { ClipboardEvent: Clipboard, DataTransfer: Transfer, EventTarget, File }
}

for (const supported of [true, false]) {
  test('synthetic clipboard fixture preserves event and transfer contract / native=' + supported, async () => {
    const owner = realm(supported)
    const fixture = createClipboardFixture(owner)
    for (const type of ['paste', 'copy', 'cut']) {
      const probe = fixture.probe(type)
      assert.equal(probe.usable, supported)
      assert.equal(fixture.probe(type), probe, 'probe should be cached')
      const data = new owner.DataTransfer()
      data.setData('text/plain', 'Author text')
      data.setData('text/html', '<b>Author</b>')
      const file = new File(['payload'], 'author.txt')
      data.items.add(file)
      const event = fixture.createEvent(type, { clipboardData: data, bubbles: true, cancelable: true })
      assert.ok(event instanceof owner.ClipboardEvent)
      assert.equal(event.isTrusted, false)
      assert.equal(event.bubbles, true)
      assert.equal(event.cancelable, true)
      const target = new EventTarget()
      target.addEventListener(type, received => {
        assert.equal(received.clipboardData, data)
        assert.equal(received.clipboardData.getData('text/html'), '<b>Author</b>')
        assert.equal(received.clipboardData.files[0], file)
        if (type !== 'paste') received.clipboardData.setData('application/x-rector-fixture', 'written')
        received.preventDefault()
      }, { once: true })
      assert.equal(target.dispatchEvent(event), false)
      assert.equal(event.defaultPrevented, true)
      assert.equal(data.getData('application/x-rector-fixture'), type === 'paste' ? '' : 'written')
      assert.equal(await data.files[0].text(), 'payload')
    }
  })
}
