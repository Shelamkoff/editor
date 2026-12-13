import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { copyFile, mkdir, mkdtemp, realpath, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join, relative } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = fileURLToPath(new URL('../', import.meta.url))
const npm = process.env.npm_execpath
assert.ok(npm, 'Run the package check through npm run test:package')

function run(script, args, cwd, capture = false) {
  return execFileSync(process.execPath, [script, ...args], {
    cwd,
    encoding: 'utf8',
    stdio: capture ? 'pipe' : 'inherit',
    windowsHide: true,
  })
}

const parent = await realpath(tmpdir())
const temporary = await mkdtemp(join(parent, 'rector-core-consumer-'))
try {
  const packed = run(npm, ['pack', '--ignore-scripts', '--json', '--pack-destination', temporary,
    '--include-workspace-root', '--workspace', '@shelamkoff/rector-model'], root, true)
  const archives = new Map(JSON.parse(packed).map(archive => [archive.name, archive]))
  assert.deepEqual([...archives.keys()].sort(), ['@shelamkoff/rector-core', '@shelamkoff/rector-model'])
  for (const archive of archives.values()) {
    assert.ok(archive.files.every(file => !/^dist\/(?:renderer\/(?:renderers|EditorRenderer|RendererRuntime)|plugins\/[^/]+\/index\.js)/.test(file.path)),
      archive.name + ' contains code outside its repository boundary')
  }

  const consumer = join(temporary, 'consumer')
  await mkdir(consumer)
  await writeFile(join(consumer, 'package.json'), '{"private":true,"type":"module"}\n')
  run(npm, ['install', '--ignore-scripts', '--no-audit', '--no-fund',
    ...[...archives.values()].map(archive => join(temporary, archive.filename))], consumer)

  await writeFile(join(consumer, 'runtime.mjs'), [
    "import assert from 'node:assert/strict'",
    "import { access, readFile } from 'node:fs/promises'",
    "import { createEditor } from '@shelamkoff/rector-core'",
    "import { normalizeRichText } from '@shelamkoff/rector-model/plugin-kit'",
    "import ru from '@shelamkoff/rector-core/locale/ru'",
    "assert.equal(typeof createEditor, 'function')",
    "assert.equal(ru['toolbar.add'], 'Добавить блок')",
    "assert.equal(typeof normalizeRichText, 'function')",
    "const stylesheet = new URL(import.meta.resolve('@shelamkoff/rector-core/styles.css'))",
    "const css = await readFile(stylesheet, 'utf8')",
    "for (const theme of ['light', 'dark', 'graphite']) {",
    "  const path = new URL(import.meta.resolve('@shelamkoff/rector-core/styles/themes/' + theme + '.css'))",
    "  const themeCss = await readFile(path, 'utf8')",
    "  assert.ok(themeCss.includes('.oe-theme-' + theme), theme)",
    "}",
    "for (const [, , target] of css.matchAll(/@import\\s+(['\"])(\\.\\.?\\/[^'\"]+)\\1/g)) {",
    "  await access(new URL(target, stylesheet))",
    "}",
    "for (const name of ['rector-plugin-paragraph', 'rector-renderer', 'carousel', 'expose', 'masonry']) {",
    "  assert.throws(() => import.meta.resolve('@shelamkoff/' + name + '/package.json'), { code: 'ERR_MODULE_NOT_FOUND' })",
    '}',
    '',
  ].join('\n'))
  run('runtime.mjs', [], consumer)

  const modelTest = 'model-document.mjs'
  await copyFile(join(root, 'tests/package', modelTest), join(consumer, modelTest))
  run(modelTest, [], consumer)

  const modelArchive = archives.get('@shelamkoff/rector-model')
  // Every runtime subpath exported by the model wildcard also promises a declaration.
  const modelImports = modelArchive.files
    .filter(({ path }) => path.startsWith('dist/') && path.endsWith('.js'))
    .map(({ path }, index) => "import type * as model" + index + " from '@shelamkoff/rector-model/" + path.slice(5) + "'")
  assert.ok(modelImports.length > 0)
  await writeFile(join(consumer, 'types.ts'), [
    ...modelImports,
    "import { createEditor } from '@shelamkoff/rector-core'",
    "import type { EditorConfig, IEditor } from '@shelamkoff/rector-core/types'",
    "import type { EditorOutputData } from '@shelamkoff/rector-model/types'",
    'declare const config: EditorConfig',
    'export const editor: IEditor = createEditor(config)',
    'export const data: EditorOutputData = editor.save()',
    '',
  ].join('\n'))
  run(join(root, 'node_modules/typescript/bin/tsc'), ['--strict', '--noEmit', '--target', 'ES2022',
    '--module', 'NodeNext', 'types.ts'], consumer)
  if (process.env.EDITOR_TEST_NATIVE_INSERTION === 'true') {
    run(join(root, 'tests/browser/native-insertion.mjs'), [], consumer)
    run(join(root, 'tests/browser/pre-line-selection.mjs'), [], consumer)
    run(join(root, 'tests/browser/clipboard-paste-ownership.mjs'), [], consumer)
    run(join(root, 'tests/browser/clipboard-carrier-fallback.mjs'), [], consumer)
    run(join(root, 'tests/browser/clipboard-selection.mjs'), [], consumer)
    run(join(root, 'tests/browser/model-inline.mjs'), [], consumer)
    run(join(root, 'tests/browser/html-import.mjs'), [], consumer)
    run(join(root, 'tests/browser/content-styles.mjs'), [], consumer)
    run(join(root, 'tests/browser/clipboard-media-history.mjs'), [], consumer)
    run(join(root, 'tests/browser/inline-action-panel.mjs'), [], consumer)
  }
  console.log('The Rector Core and Rector Model archives install and resolve independently.')
} finally {
  const resolved = await realpath(temporary)
  assert.equal(dirname(resolved), parent)
  assert.match(relative(parent, resolved), /^rector-core-consumer-/)
  await rm(resolved, { recursive: true, force: true })
}
