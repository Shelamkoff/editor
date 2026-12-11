import { transformWithEsbuild } from 'vite'
import { copyFile, mkdir, mkdtemp, readdir, readFile, realpath, rm, writeFile } from 'node:fs/promises'
import { dirname, join, relative, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { generateDeclarations } from './generate-declarations.mjs'
import { buildSplitPackages } from './build-split-packages.mjs'

const editorRoot = resolve(fileURLToPath(new URL('../', import.meta.url)))
const sourceRoots = ['core', 'inline-tools', 'plugin-kit', 'plugins', 'renderer', 'shared']

async function copyRuntime(output) {
  for (const root of sourceRoots) {
    for (const path of await readdir(join(editorRoot, root), { recursive: true })) {
      if (!/\.(js|css)$/.test(path) || /\.test\.js$/.test(path)) continue
      const source = join(editorRoot, root, path)
      const target = join(output, root, path)
      await mkdir(dirname(target), { recursive: true })
      const content = await readFile(source, 'utf8')
      if (source.endsWith('.css')) {
        const { code } = await transformWithEsbuild(content, source, { loader: 'css', minify: true })
        await writeFile(target, code)
      } else {
        const code = content.replace(
          /new URL\((['"])([^'"]+\.css)\1,\s*import\.meta\.url\)/g,
          (_, quote, url) => 'new URL(' + quote + url + '?no-inline' + quote + ', import.meta.url)',
        )
        await writeFile(target, code)
      }
    }
  }
  await copyFile(join(editorRoot, 'index.js'), join(output, 'index.js'))
  const styles = join(output, 'styles')
  await mkdir(styles, { recursive: true })
  await writeFile(join(styles, 'editor.css'), ['variables', 'light', 'dark', 'graphite']
    .map(theme => "@import '../core/themes/" + theme + ".css';\n").join(''))
}

const temporaryParent = join(editorRoot, '.package-tmp')
await mkdir(temporaryParent, { recursive: true })
const validatedParent = await realpath(temporaryParent)
if (relative(await realpath(editorRoot), validatedParent) !== '.package-tmp') {
  throw new Error('Invalid declaration staging directory')
}
const staging = await mkdtemp(join(validatedParent, 'core-build-'))
try {
  const declarations = await generateDeclarations(staging)
  if (declarations.sourceDiagnostics) throw new Error(declarations.sourceDiagnosticDetails.join('\n'))
  await copyRuntime(staging)
  await buildSplitPackages(editorRoot, staging)
  console.log(JSON.stringify({ runtimeDeclarations: declarations.runtimeDeclarations, packages: ['rector-core', 'rector-model'] }))
} finally {
  if (dirname(await realpath(staging)) !== validatedParent) throw new Error('Invalid staging output')
  await rm(staging, { recursive: true, force: true })
}
