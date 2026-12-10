import test from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const audit = fileURLToPath(new URL('./plugin-locale-audit.mjs', import.meta.url))

// Exercise the real CLI against a minimal plugin tree, including nested files.
function fixture(t) {
  const root = mkdtempSync(join(tmpdir(), 'rector-locale-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const write = (path, content) => {
    const target = join(root, path)
    mkdirSync(dirname(target), { recursive: true })
    writeFileSync(target, content)
  }
  const plugin = (path, content) => write('plugins/sample/' + path, content)
  write('package.json', '{"type":"module"}')
  plugin('index.js', "runtimeContext.t('title', 'Title')\n")
  plugin('locale/en.js', "export default {'plugin.sample.title':'Title'}\n")
  plugin('locale/ru.js', "export default {'plugin.sample.title':'Название'}\n")
  const run = () => {
    const result = spawnSync(process.execPath, [audit], { cwd: root, encoding: 'utf8' })
    if (result.error) throw result.error
    assert.equal(result.signal, null)
    return result
  }
  return { plugin, run, remove: path => rmSync(join(root, 'plugins/sample', path)) }
}

test('locale audit ignores test-only labels in root and nested test files', t => {
  const h = fixture(t)
  h.plugin('settings-lifecycle.test.js', "inputByLabel('Alternative text')\n")
  h.plugin('nested/settings.test.js', "inputByLabel('Aspect ratio')\n")
  const result = h.run()
  assert.equal(result.status, 0, result.stderr)
  assert.equal(result.stderr, '')
  assert.match(result.stdout, /Plugin locale audit passed/)
})

test('locale audit still reports every missing production key, including nested source files', t => {
  const h = fixture(t)
  h.plugin('settings.test.js', "inputByLabel('Test-only label')\n")
  h.plugin('nested/contest.js', "runtimeContext.t('missingRuntime', 'Runtime')\nsampleLabel('missingLabel', 'Label')\n")
  h.plugin('nested/legacy.js', "this._t('missingLegacy')\n_p('missingPlural')\n")
  const result = h.run()
  assert.equal(result.status, 1, result.stdout)
  assert.equal(result.stdout, '')
  assert.deepEqual(result.stderr.trim().split('\n').sort(), [
    'Plugin locale audit found 4 issue(s):',
    '- sample: source uses missingRuntime, but plugin.sample.missingRuntime is not translated',
    '- sample: source uses missingLabel, but plugin.sample.missingLabel is not translated',
    '- sample: source uses missingLegacy, but plugin.sample.missingLegacy is not translated',
    '- sample: source uses missingPlural, but plugin.sample.missingPlural is not translated',
  ].sort())
})

test('locale audit still rejects missing translations in either language', t => {
  const h = fixture(t)
  h.plugin('locale/en.js', "export default {'plugin.sample.title':'Title','plugin.sample.onlyEnglish':'English'}\n")
  h.plugin('locale/ru.js', "export default {'plugin.sample.title':'Название','plugin.sample.onlyRussian':'Русский'}\n")
  const result = h.run()
  assert.equal(result.status, 1)
  assert.deepEqual(result.stderr.trim().split('\n').sort(), [
    'Plugin locale audit found 2 issue(s):',
    '- sample: Russian locale is missing plugin.sample.onlyEnglish',
    '- sample: English locale is missing plugin.sample.onlyRussian',
  ].sort())
})

test('locale audit rejects an empty locale instead of silently skipping the plugin', t => {
  const h = fixture(t)
  h.plugin('locale/ru.js', 'export default {}\n')
  const result = h.run()
  assert.equal(result.status, 1)
  assert.match(result.stderr, /Russian locale is missing plugin\.sample\.title/)
})

test('locale audit requires both locale files', t => {
  const h = fixture(t)
  h.remove('locale/ru.js')
  const result = h.run()
  assert.equal(result.status, 1)
  assert.deepEqual(result.stderr.trim().split('\n'), [
    'Plugin locale audit found 1 issue(s):',
    '- sample: both locale/en.js and locale/ru.js are required',
  ])
})
