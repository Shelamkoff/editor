// Run with node --test tests/static-assets.mjs after building the docs.
import assert from 'node:assert/strict'
import { readFile, stat } from 'node:fs/promises'
import test from 'node:test'

const output = new URL('../.vitepress/dist/', import.meta.url)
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
