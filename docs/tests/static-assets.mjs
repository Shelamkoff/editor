// Run with node --test tests/static-assets.mjs after building the docs.
import assert from 'node:assert/strict'
import { readdir, readFile, stat } from 'node:fs/promises'
import { join } from 'node:path'
import test from 'node:test'
import { gzipSync } from 'node:zlib'

const output = new URL('../.vitepress/dist/', import.meta.url)

test('every production script stays within the 500 kB Vite budget', async () => {
  const files = await readdir(new URL('assets/', output), { recursive: true, withFileTypes: true })
  const oversized = []
  for (const file of files) {
    if (!file.isFile() || !file.name.endsWith('.js')) continue
    const { size } = await stat(join(file.parentPath, file.name))
    if (size > 500_000) oversized.push({ file: file.name, size })
  }
  assert.deepEqual(oversized, [])
})

for (const path of ['demo.html', 'ru/demo.html']) {
  test(path + ' preloads at most 400 kB of gzipped JavaScript', async () => {
    const html = await readFile(new URL(path, output), 'utf8')
    const scripts = new Set()
    for (const [tag] of html.matchAll(/<(?:script|link)\b[^>]*>/g)) {
      if (tag.startsWith('<link') && !tag.includes('rel="modulepreload"')) continue
      const asset = tag.match(/(?:src|href)="[^"]*\/(assets\/[^"]+\.js)"/)?.[1]
      if (asset) scripts.add(asset)
    }
    assert.ok(scripts.size, 'Expected the demo entry and its module preloads')
    let bytes = 0
    for (const asset of scripts) bytes += gzipSync(await readFile(new URL(asset, output))).length
    assert.ok(bytes <= 400_000, 'Initial JavaScript weighs ' + bytes + ' bytes after gzip')
  })
}

for (const path of ['index.html', 'ru/demo.html']) {
  test(path + ' loads the theme and favicon from the same base as VitePress', async () => {
    const html = await readFile(new URL(path, output), 'utf8')
    const entry = html.match(/<script\b[^>]*\bsrc="([^"]*\/assets\/app\.[^"]+\.js)"/)?.[1]
    assert.ok(entry, 'The built page needs an application entry point')
    const base = entry.slice(0, entry.lastIndexOf('/assets/') + 1)
    for (const asset of ['assets/site.css', 'favicon.ico']) {
      assert.ok(html.includes('href="' + base + asset + '"'), 'Missing link to ' + base + asset)
      assert.ok((await stat(new URL(asset, output))).size > 0, 'Empty ' + asset)
    }
    const blocking = [...html.matchAll(/<link\b[^>]*rel="[^"]*stylesheet[^"]*"[^>]*href="([^"]+)"/g)]
      .map(([, href]) => href).filter(href => href.startsWith(base + 'assets/'))
    assert.deepEqual(blocking, [base + 'assets/site.css'], 'Only the site theme should block the first paint')
    const theme = await readFile(new URL('assets/site.css', output))
    assert.ok(gzipSync(theme).length <= 45_000, 'Defer editor and preview styles until needed')
  })
}

test('the initial paragraph selection locks the required editor core in the installer', async () => {
  const html = await readFile(new URL('index.html', output), 'utf8')
  const core = [...html.matchAll(/<label\b[^>]*>([\s\S]*?)<\/label>/g)]
    .find(([, label]) => label.includes('Editor core'))?.[1]
  const input = core?.match(/<input\b[^>]*>/)?.[0]
  assert.ok(input, 'The installer needs an Editor core checkbox')
  assert.match(input, /\bchecked\b/)
  assert.match(input, /\bdisabled\b/, 'A required core cannot be toggled while the paragraph is selected')
})
