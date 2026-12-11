import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import test from 'node:test'

for (const name of ['renderer', 'inline-tools']) {
  test('the published Rector ' + name + ' manifest points to its source repository', async () => {
    const directory = 'packages/' + name
    const location = new URL('../' + directory + '/package.json', import.meta.url)
    const manifest = JSON.parse(await readFile(location, 'utf8'))
    assert.deepEqual(manifest.repository, {
      type: 'git',
      url: 'git+https://github.com/Shelamkoff/rector-distribution.git',
      directory,
    })
  })
}
