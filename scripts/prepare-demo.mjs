import { execFileSync } from 'node:child_process'
import { lstat, mkdir, readFile, realpath, symlink } from 'node:fs/promises'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = fileURLToPath(new URL('../', import.meta.url))
const docs = join(root, 'docs')
const siblings = resolve(root, '../rector-packages')
const manifest = async dir => JSON.parse(await readFile(join(dir, 'package.json'), 'utf8'))
const demo = await manifest(docs)
const sources = new Map()

for (const [name, spec] of Object.entries(demo.dependencies)) {
  if (!name.startsWith('@shelamkoff/')) continue
  const dir = resolve(docs, spec.slice(5))
  if (!spec.startsWith('file:') || (await manifest(dir)).name !== name) {
    throw new Error('Expected a local repository for ' + name)
  }
  sources.set(name, dir)
}

// Node resolves dependencies relative to the real source directory of a link.
// Share one module directory between sibling checkouts without copying source.
async function link(base, name, source) {
  const target = join(base, 'node_modules', name)
  const existing = await lstat(target).catch(error => {
    if (error.code !== 'ENOENT') throw error
  })
  if (existing) {
    if (await realpath(target) !== await realpath(source)) {
      throw new Error('Unexpected dependency at ' + target)
    }
    return
  }
  await mkdir(dirname(target), { recursive: true })
  await symlink(source, target, 'junction')
}

for (const [name, dir] of sources) await link(siblings, name, dir)
for (const name of ['dompurify', 'entities', 'highlight.js', 'jszip', 'typescript', 'vite']) {
  await link(siblings, name, join(docs, 'node_modules', name))
}
for (const path of ['packages/renderer', 'packages/inline-tools']) {
  for (const name of Object.keys((await manifest(join(root, path))).dependencies)) {
    if (sources.has(name)) await link(root, name, sources.get(name))
  }
}

// Build the standalone runtime dependencies before the editor and VitePress.
for (const [name, cwd] of sources) {
  if (name.startsWith('@shelamkoff/rector-')) continue
  execFileSync(process.execPath, ['scripts/build-package.mjs'], { cwd, stdio: 'inherit' })
}
