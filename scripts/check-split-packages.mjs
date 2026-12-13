import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { copyFile, mkdir, mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join, relative, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { BLOCK_TYPES } from '../shared/blockTypes.js'

const editorRoot = fileURLToPath(new URL('../', import.meta.url))
const npm = process.env.npm_execpath
const node = process.execPath
const tsc = resolve(editorRoot, 'node_modules/typescript/bin/tsc')
const scope = '@shelamkoff/rector-'
const slugs = [...BLOCK_TYPES.map(type => type === 'linkPreview' ? 'link-preview' : type), 'mention', 'color']
const extensions = slugs.flatMap(slug => ['plugin-' + slug, 'renderer-' + slug])
const names = ['model', 'core', 'renderer', 'inline-tools', ...extensions]
assert.ok(npm, 'Run the split package gate through npm run test:package')

function run(script, args, cwd, capture = false, env = process.env) {
  return execFileSync(node, [script, ...args], {
    cwd,
    encoding: 'utf8',
    stdio: capture ? 'pipe' : 'inherit',
    windowsHide: true,
    env,
  })
}

const profiles = [
  {
    name: 'editor',
    packages: ['model', 'plugin-paragraph', 'core'],
    forbidden: ['rector-renderer', 'rector-renderer-paragraph', 'rector-plugin-gallery', 'carousel', 'expose', 'masonry', 'cropper', 'color-picker'],
    runtime: [
      "import { createEditor, createParagraphPlugin } from '@shelamkoff/rector-core'",
      "assert.equal(typeof createEditor, 'function')",
      "const paragraph = createParagraphPlugin()",
      "assert.equal(paragraph.type, 'paragraph')",
      "await access(new URL(paragraph.styles[0]))",
      "await access(new URL(import.meta.resolve('@shelamkoff/rector-core/styles.css')))",
    ],
    types: [
      "import { createEditor, createParagraphPlugin } from '@shelamkoff/rector-core'",
      "import type { EditorConfig, IEditor } from '@shelamkoff/rector-core/types'",
      "import english from '@shelamkoff/rector-core/locale/en'",
      'declare const config: EditorConfig',
      'export const addLabel: string = english["toolbar.add"]',
      'export const editor: IEditor = createEditor({ ...config, plugins: [createParagraphPlugin()] })',
    ],
  },
  {
    name: 'viewer',
    packages: ['model', 'renderer-paragraph', 'renderer'],
    forbidden: ['rector-core', 'rector-plugin-paragraph', 'rector-renderer-gallery', 'event-bus', 'carousel', 'expose', 'masonry', 'cropper', 'color-picker'],
    runtime: [
      "import { EditorRenderer, createParagraphRenderer } from '@shelamkoff/rector-renderer'",
      'const renderer = new EditorRenderer({ injectStyles: false })',
      "assert.deepEqual(renderer.getRegisteredTypes(), ['paragraph'])",
      "await access(new URL(createParagraphRenderer('editor', {}).styles[0]))",
      "await access(new URL(import.meta.resolve('@shelamkoff/rector-renderer/styles.css')))",
      "assert.throws(() => import.meta.resolve('highlight.js'), { code: 'ERR_MODULE_NOT_FOUND' })",
      "assert.throws(() => import.meta.resolve('dompurify'), { code: 'ERR_MODULE_NOT_FOUND' })",
      'renderer.destroy()',
    ],
    types: [
      "import { EditorRenderer, createParagraphRenderer } from '@shelamkoff/rector-renderer'",
      "import type { BlockRendererDefinition, RendererConfig } from '@shelamkoff/rector-renderer/types'",
      "import type { EditorOutputData } from '@shelamkoff/rector-model/types'",
      'declare const config: RendererConfig, data: EditorOutputData, holder: HTMLElement',
      "const paragraph: BlockRendererDefinition = createParagraphRenderer('editor', {})",
      'new EditorRenderer(config).registerRenderer(paragraph).renderTo(data, holder)',
    ],
  },
  {
    name: 'heading-plugin',
    packages: ['model', 'plugin-heading'],
    forbidden: ['rector-core', 'rector-renderer', 'rector-renderer-heading', 'rector-plugin-gallery', 'carousel'],
    runtime: [
      "import { createHeadingPlugin } from '@shelamkoff/rector-plugin-heading'",
      "assert.equal(createHeadingPlugin().type, 'heading')",
    ],
    types: [
      "import { createHeadingPlugin } from '@shelamkoff/rector-plugin-heading'",
      "import type { BlockPluginDefinition } from '@shelamkoff/rector-model/plugin-kit/types'",
      'export const heading: BlockPluginDefinition = createHeadingPlugin()',
    ],
  },
  {
    name: 'gallery-renderer',
    packages: ['model', 'renderer-gallery'],
    forbidden: ['rector-core', 'rector-renderer', 'rector-plugin-gallery', 'rector-renderer-heading', 'cropper', 'carousel'],
    runtime: [
      "import { createGalleryRenderer } from '@shelamkoff/rector-renderer-gallery'",
      "assert.equal(createGalleryRenderer('editor', {}).type, 'gallery')",
      "await access(new URL(import.meta.resolve('@shelamkoff/rector-renderer-gallery/styles.css')))",
    ],
    types: [
      "import { createGalleryRenderer } from '@shelamkoff/rector-renderer-gallery'",
      "export const gallery = createGalleryRenderer('editor', {})",
    ],
  },
  {
    name: 'extensions',
    packages: ['model', 'core', 'renderer', 'plugin-paragraph', 'renderer-paragraph', 'plugin-heading', 'renderer-heading',
      'plugin-mention', 'renderer-mention', 'plugin-color', 'renderer-color', 'inline-tools'],
    forbidden: ['rector-plugin-gallery', 'rector-renderer-gallery', 'carousel', 'cropper'],
    runtime: [
      "import { createParagraphPlugin } from '@shelamkoff/rector-core'",
      "import { EditorRenderer, createParagraphRenderer } from '@shelamkoff/rector-renderer'",
      "import { createHeadingPlugin } from '@shelamkoff/rector-plugin-heading'",
      "import { createHeaderRenderer } from '@shelamkoff/rector-renderer-heading'",
      "import { createMentionPlugin } from '@shelamkoff/rector-plugin-mention'",
      "import { createMentionRenderer } from '@shelamkoff/rector-renderer-mention'",
      "import { createColorSwatchPlugin } from '@shelamkoff/rector-plugin-color'",
      "import { createColorSwatchRenderer } from '@shelamkoff/rector-renderer-color'",
      "import { createDefaultInlineTools } from '@shelamkoff/rector-inline-tools'",
      "import { usesBundledRendererStyles } from '@shelamkoff/rector-model/renderer/bundledStyles.js'",
      "const heading = createHeaderRenderer('editor', {})",
      "assert.equal(createParagraphPlugin().schema, createParagraphRenderer('editor', {}).schema)",
      'assert.equal(createHeadingPlugin().schema, heading.schema)',
      'assert.equal(createMentionPlugin().schema, createMentionRenderer().schema)',
      'assert.equal(createColorSwatchPlugin().schema, createColorSwatchRenderer().schema)',
      "assert.ok(createDefaultInlineTools({ types: ['bold'] }).length === 1)",
      'assert.ok(usesBundledRendererStyles(heading.styles))',
      "await access(new URL(import.meta.resolve('@shelamkoff/rector-renderer-heading/styles.css')))",
      'const renderer = new EditorRenderer().registerRenderer(heading)',
      "assert.deepEqual(renderer.getRegisteredTypes(), ['paragraph', 'heading'])",
      'renderer.destroy()',
    ],
    types: [
      "import { createHeadingPlugin } from '@shelamkoff/rector-plugin-heading'",
      "import { createHeaderRenderer } from '@shelamkoff/rector-renderer-heading'",
      "import { createEditor, createParagraphPlugin } from '@shelamkoff/rector-core'",
      "import { EditorRenderer } from '@shelamkoff/rector-renderer'",
      "import { createMentionPlugin, type MentionPluginOptions } from '@shelamkoff/rector-plugin-mention'",
      "import { createDefaultInlineTools } from '@shelamkoff/rector-inline-tools'",
      "import type { InlineSelectionBookmark, InlineTool } from '@shelamkoff/rector-inline-tools/types'",
      "import type { InlineSelectionBookmark as ModelBookmark } from '@shelamkoff/rector-model/inline-tools/types.js'",
      'declare const holder: HTMLElement, options: MentionPluginOptions',
      'declare const modelBookmark: ModelBookmark',
      'export const bookmark: InlineSelectionBookmark = modelBookmark',
      "const tool: InlineTool = createDefaultInlineTools({ types: ['bgcolor'] })[0]",
      'export const styles: readonly string[] | undefined = tool.styles',
      'const editor = createEditor({',
      '  holder,',
      '  plugins: [createParagraphPlugin(), createHeadingPlugin()],',
      '  inlinePlugins: [createMentionPlugin(options)],',
      '  inlineTools: [tool],',
      '})',
      "new EditorRenderer().registerRenderer(createHeaderRenderer('editor', {})).renderTo(editor.save(), holder)",
    ],
  },
]

const browserPage = 'public-extension-contracts.html'

const tempParent = await realpath(tmpdir())
const temporary = await mkdtemp(join(tempParent, 'rector-split-packages-'))
try {
  const packed = run(npm, ['pack', '--ignore-scripts', '--json', '--pack-destination', temporary,
    ...names.flatMap(name => ['--workspace', scope + name])], editorRoot, true)
  const archives = new Map(JSON.parse(packed).map(archive => [archive.name.slice(scope.length), archive]))
  assert.deepEqual([...archives.keys()].sort(), [...names].sort())
  for (const name of extensions) {
    const archive = archives.get(name)
    const manifest = JSON.parse(await readFile(join(editorRoot, 'packages', name, 'package.json'), 'utf8'))
    const entry = manifest.exports['.'].import.slice(2)
    assert.ok(archive.files.some(file => file.path === entry), name + " is missing its public entry")
    const features = archive.files.filter(file => /^dist\/(?:plugins|renderer\/renderers)\/[^/]+\/index\.js$/.test(file.path))
    assert.deepEqual(features.map(file => file.path), entry.startsWith('dist/inline-plugins/') ? [] : [entry])
  }

  const modelArchive = archives.get('model')
  // Every runtime subpath exported by the model wildcard also promises a declaration.
  const modelImports = modelArchive.files
    .filter(({ path }) => path.startsWith('dist/') && path.endsWith('.js'))
    .map(({ path }, index) => "import type * as model" + index + " from '@shelamkoff/rector-model/" + path.slice(5) + "'")
  assert.ok(modelImports.length > 0)

  for (const profile of profiles) {
    const cwd = join(temporary, profile.name)
    await mkdir(cwd)
    await writeFile(join(cwd, 'package.json'), '{"private":true,"type":"module"}\n')
    run(npm, ['install', '--ignore-scripts', '--no-audit', '--no-fund',
      ...profile.packages.map(name => join(temporary, archives.get(name).filename))], cwd)
    await writeFile(join(cwd, 'runtime.mjs'), [
      "import assert from 'node:assert/strict'",
      "import { access } from 'node:fs/promises'",
      'for (const name of ' + JSON.stringify(profile.forbidden) + ') {',
      "  assert.throws(() => import.meta.resolve('@shelamkoff/' + name + '/package.json'), { code: 'ERR_MODULE_NOT_FOUND' })",
      '}',
      ...profile.runtime,
      '',
    ].join('\n'))
    run('runtime.mjs', [], cwd)
    const types = profile.name === 'editor' ? [...modelImports, ...profile.types] : profile.types
    await writeFile(join(cwd, 'consumer.ts'), types.join('\n') + '\n')
    run(tsc, ['--noEmit', '--strict', '--module', 'NodeNext', '--target', 'ES2022', 'consumer.ts'], cwd)
    if (profile.name === 'extensions') {
      run(tsc, ['--noEmit', '--strict', '--module', 'ESNext', '--moduleResolution', 'Bundler', '--target', 'ES2022', 'consumer.ts'], cwd)
      const browserRoot = join(cwd, 'tests/browser')
      await mkdir(browserRoot, { recursive: true })
      await copyFile(join(editorRoot, 'tests/browser/split-package-roundtrip.html'), join(browserRoot, browserPage))
      run(join(editorRoot, 'tests/browser/run.mjs'), [], cwd, false, {
        ...process.env,
        EDITOR_BROWSER_ROOT: cwd,
        EDITOR_BROWSER_PAGE: browserPage,
        EDITOR_RESULTS_DIR: join(process.env.EDITOR_RESULTS_DIR ?? temporary, 'split-packages'),
      })
    }
    console.log('Verified split Rector package: ' + profile.name)
  }
} finally {
  const resolved = await realpath(temporary)
  assert.equal(dirname(resolved), tempParent)
  assert.match(relative(tempParent, resolved), /^rector-split-packages-/)
  await rm(resolved, { recursive: true, force: true })
}
