import { execFile } from 'node:child_process'
import { mkdir, readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'

// Only populate a new directory. Existing checkouts may contain uncommitted changes.
const base = fileURLToPath(new URL('../../rector-packages', import.meta.url))
const pins = JSON.parse(await readFile(new URL('../docs/repositories.json', import.meta.url), 'utf8'))
const git = promisify(execFile)
const queue = Object.entries(pins)
await mkdir(base)

async function checkout() {
  while (queue.length) {
    const [name, commit] = queue.shift()
    if (!/^[a-z][a-z0-9-]+$/.test(name) || !/^[a-f0-9]{40}$/.test(commit)) {
      throw new Error('Invalid repository or revision for ' + name)
    }
    const cwd = join(base, name)
    await mkdir(cwd)
    await git('git', ['init', '--quiet'], { cwd })
    await git('git', ['remote', 'add', 'origin', 'https://github.com/Shelamkoff/' + name + '.git'], { cwd })
    await git('git', ['fetch', '--depth=1', '--no-tags', 'origin', commit], { cwd })
    await git('git', ['checkout', '--detach', commit], { cwd })
  }
}

await Promise.all(Array.from({ length: 4 }, checkout))
