import assert from 'node:assert/strict'
import test from 'node:test'
import { setImmediate } from 'node:timers/promises'
import JSZip from 'jszip'
import { createAttachesRenderer } from './index.js'
import { getZipRuntime, setZipRuntime } from '../../../shared/zipRuntime.js'

const settle = async () => { for (let index = 0; index < 30; index++) await Promise.resolve() }

// A small DOM port; archive requests use real AbortSignal and Response objects.
function mount() {
  const requests = [], downloads = [], revoked = [], archives = [], published = []
  let notifyDownload
  const downloaded = new Promise(resolve => { notifyDownload = resolve })
  const errors = []
  let requestWaiter
  const waitForRequests = count => requests.length >= count ? Promise.resolve()
    : new Promise(resolve => { requestWaiter = { count, resolve } })
  const doc = { defaultView: {
    AbortController, Blob,
    fetch(url, { signal }) {
      return new Promise(resolve => {
        requests.push({ url, signal, resolve })
        if (requestWaiter && requests.length >= requestWaiter.count) {
          const { resolve: ready } = requestWaiter
          requestWaiter = undefined
          ready()
        }
      })
    },
    URL: {
      createObjectURL(blob) { archives.push(blob); return 'blob:archive' },
      revokeObjectURL(url) { revoked.push(url) },
    },
    setTimeout(callback) { callback() },
  } }
  doc.createElement = tag => ({
    ownerDocument: doc, tagName: tag, children: [], style: {}, listeners: new Map(), attributes: new Map(),
    setAttribute(name, value) { this.attributes.set(name, String(value)) },
    getAttribute(name) { return this.attributes.get(name) ?? null },
    removeAttribute(name) { this.attributes.delete(name) }, classList: { toggle() {} },
    dispatchEvent(event) { errors.push(event.detail?.error ?? event); return true },
    append(...children) { this.children.push(...children) },
    appendChild(child) { this.children.push(child); return child },
    addEventListener(name, callback) { this.listeners.set(name, callback) },
    removeEventListener(name, callback) { if (this.listeners.get(name) === callback) this.listeners.delete(name) },
    click() {
      if (this.download) {
        downloads.push(this.download)
        published.push({ name: this.download, url: this.attributes.get('href') })
        notifyDownload()
      }
      this.listeners.get('click')?.({ preventDefault() {}, stopPropagation() {} })
    },
  })
  const renderer = createAttachesRenderer('test', {})
  const element = renderer.render({ data: { variant: 'a', files: [
    { id: 'one', url: '/one.txt', name: 'one.txt', size: 1, extension: 'txt' },
    { id: 'two', url: '/two.txt', name: 'two.txt', size: 1, extension: 'txt' },
  ] } }, () => {}, { ownerDocument: doc })
  const find = node => node.className === 'test-attaches__download' ? node : node.children.map(find).find(Boolean)
  const control = find(element)
  return { renderer, element, requests, downloads, revoked, archives, published, downloaded, errors, waitForRequests, click: () => control.click(),
    async complete() {
      for (const request of requests) request.resolve(new Response(new Uint8Array([1])))
      await settle()
    },
  }
}

async function withZip(run) {
  const previous = getZipRuntime()
  setZipRuntime(class {
    file() {}
    async generateAsync() { return new Uint8Array([1]) }
  })
  try { await run() } finally { setZipRuntime(previous) }
}

test('ZIP replacement cannot restart downloads when an abort observer destroys the output', () => withZip(async () => {
  const f = mount()
  try {
    f.click(); await settle()
    assert.equal(f.requests.length, 2)
    f.requests[0].signal.addEventListener('abort', () => f.renderer.destroy(f.element), { once: true })
    f.click(); await settle()
    assert.equal(f.requests.length, 2, 'destroyed output started another archive')
    await f.complete()
    assert.deepEqual(f.downloads, [])
  } finally { f.renderer.destroy(f.element); await f.complete() }
}))

test('ZIP replacement preserves the newer request started by its abort observer', () => withZip(async () => {
  const f = mount()
  try {
    f.click(); await settle()
    f.requests[0].signal.addEventListener('abort', () => f.click(), { once: true })
    f.click(); await settle()
    assert.equal(f.requests.length, 4, 'superseded outer request also fetched attachments')
    assert.equal(f.requests[0].signal.aborted, true)
    assert.equal(f.requests[2].signal.aborted, false)
    f.renderer.destroy(f.element)
    assert.ok(f.requests.every(request => request.signal.aborted), 'successor escaped disposal')
    await f.complete()
    assert.deepEqual(f.downloads, [])
  } finally { f.renderer.destroy(f.element); await f.complete() }
}))

test('ordinary ZIP replacement downloads once and retired controls stay inert', () => withZip(async () => {
  const f = mount()
  try {
    f.click(); await settle()
    f.click(); await settle()
    assert.equal(f.requests.length, 4)
    assert.equal(f.requests[0].signal.aborted, true)
    assert.equal(f.requests[2].signal.aborted, false)
    await f.complete()
    assert.deepEqual(f.downloads, ['files.zip'])
    assert.deepEqual(f.revoked, ['blob:archive'])
    f.renderer.destroy(f.element)
    f.click(); await settle()
    assert.equal(f.requests.length, 4)
  } finally { f.renderer.destroy(f.element); await f.complete() }
}))


// The archive is a public outcome of the renderer's download control. Use
// the actual ZIP runtime here; only the network and browser download ports
// are controlled. Distinct responses expose publication of retired data.
test('ZIP replacement publishes only the current files with their exact names and contents', { timeout: 5000 }, async () => {
  const previous = getZipRuntime()
  setZipRuntime(null)
  const f = mount()
  try {
    f.click()
    await f.waitForRequests(2)
    assert.deepEqual(f.requests.map(request => request.url), ['/one.txt', '/two.txt'])
    const retired = [...f.requests]
    f.click()
    await f.waitForRequests(4)
    assert.deepEqual(f.requests.map(request => request.url), ['/one.txt', '/two.txt', '/one.txt', '/two.txt'])
    const current = f.requests.slice(2)
    assert.ok(retired.every(request => request.signal.aborted))
    assert.ok(current.every(request => !request.signal.aborted))

    for (const request of retired) request.resolve(new Response(Uint8Array.of(99)))
    await setImmediate()
    assert.deepEqual(f.downloads, [], 'a retired request must not publish an archive')
    current[1].resolve(new Response(Uint8Array.of(23, 24)))
    await setImmediate()
    assert.deepEqual(f.downloads, [], 'an incomplete archive must not be published')
    current[0].resolve(new Response(Uint8Array.of(11, 12)))
    await f.downloaded
    await setImmediate()

    assert.deepEqual(f.downloads, ['files.zip'])
    assert.deepEqual(f.published, [{ name: 'files.zip', url: 'blob:archive' }])
    assert.equal(f.archives.length, 1)
    assert.equal(f.archives[0].type, 'application/zip')
    const zip = await JSZip.loadAsync(await f.archives[0].arrayBuffer())
    assert.deepEqual(Object.keys(zip.files).sort(), ['one.txt', 'two.txt'])
    assert.deepEqual([...await zip.file('one.txt').async('uint8array')], [11, 12])
    assert.deepEqual([...await zip.file('two.txt').async('uint8array')], [23, 24])
    assert.deepEqual(f.revoked, ['blob:archive'])
    assert.deepEqual(f.errors, [])
    f.renderer.destroy(f.element)
    f.click()
    await setImmediate()
    assert.equal(f.requests.length, 4)
    assert.deepEqual(f.downloads, ['files.zip'])
  } finally {
    f.renderer.destroy(f.element)
    await f.complete()
    setZipRuntime(previous)
  }
})
