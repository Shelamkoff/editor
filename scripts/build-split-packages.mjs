import { cp, lstat, mkdir, readFile, readdir, realpath, rm, writeFile } from 'node:fs/promises'
import { dirname, join, posix, relative, resolve } from 'node:path'
import ts from 'typescript'

const slash = file => file.replaceAll('\\', '/')

function exportTargets(value) {
  if (typeof value === 'string') return [value]
  return Object.values(value ?? {}).flatMap(exportTargets)
}

function entryPoints(manifest, files) {
  const entries = new Set()
  for (const target of exportTargets(manifest.exports)) {
    if (!target.startsWith('./dist/')) throw new Error('Unsupported export target: ' + target)
    const file = target.slice('./dist/'.length)
    const [prefix, suffix] = file.split('*')
    const matches = suffix === undefined
      ? (files.has(file) ? [file] : [])
      : [...files].filter(path => path.startsWith(prefix) && path.endsWith(suffix))
    if (matches.length === 0) throw new Error(manifest.name + ' export has no files: ' + target)
    for (const match of matches) entries.add(match)
  }
  return entries
}

function references(file, source) {
  if (file.endsWith('.css')) {
    return [...source.matchAll(/@import\s+(?:url\(\s*)?(['"])([^'"]+)\1/g)]
      .map(([, , specifier]) => ({ specifier }))
  }

  const parsed = ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true)
  const result = []
  function add(node, rewrite = true) {
    if (!node || !ts.isStringLiteralLike(node)) return
    result.push({
      specifier: node.text,
      range: rewrite ? [node.getStart(parsed) + 1, node.getEnd() - 1] : undefined,
    })
  }
  function visit(node) {
    if (ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) {
      add(node.moduleSpecifier)
    } else if (ts.isImportTypeNode(node) && ts.isLiteralTypeNode(node.argument)) {
      add(node.argument.literal)
    } else if (ts.isModuleDeclaration(node) && ts.isStringLiteral(node.name) && node.name.text.startsWith('.')) {
      add(node.name)
    } else if (ts.isCallExpression(node) && node.expression.kind === ts.SyntaxKind.ImportKeyword) {
      add(node.arguments[0])
    } else if (ts.isNewExpression(node) && ts.isIdentifier(node.expression) && node.expression.text === 'URL') {
      const [asset, base] = node.arguments ?? []
      if (base?.getText(parsed) === 'import.meta.url') add(asset, false)
    }
    ts.forEachChild(node, visit)
  }
  visit(parsed)
  return result
}

function resolveReference(file, specifier, files) {
  const path = posix.join(posix.dirname(file), specifier.split(/[?#]/, 1)[0])
  if (file.endsWith('.d.ts') && path.endsWith('.js')) {
    const declaration = path.slice(0, -3) + '.d.ts'
    if (files.has(declaration)) return declaration
  }
  if (files.has(path)) return path
  throw new Error(file + ' references a missing package file: ' + specifier)
}

function sourceGraph(sourceRoot, files) {
  const parsed = new Map()
  function get(file) {
    if (!parsed.has(file)) {
      parsed.set(file, readFile(join(sourceRoot, file), 'utf8').then(source => ({
        source,
        references: references(file, source).map(reference => ({
          ...reference,
          file: reference.specifier.startsWith('.') ? resolveReference(file, reference.specifier, files) : undefined,
        })),
      })))
    }
    return parsed.get(file)
  }
  async function trace(roots, target, owners = new Map()) {
    const reached = new Set(roots)
    for (const file of reached) {
      const { references } = await get(file)
      for (const reference of references) {
        if (reference.file && !otherOwner(reference, target, owners)) reached.add(reference.file)
      }
    }
    return reached
  }
  return { get, trace }
}

function isModelModule(file) {
  // The editor and Raw use this sanitizer. The lightweight viewer does not.
  if (/^shared\/sanitize\/sanitizeRawHtml\.(js|d\.ts)$/.test(file)) return false
  return file.startsWith('shared/') || file.startsWith('plugin-kit/')
    || file.startsWith('plugins/shared/') || file === 'renderer/bundledStyles.js'
    || file === 'renderer/bundledStyles.d.ts'
}

function dependencyName(specifier) {
  if (/^[a-z][a-z+.-]*:|^#/.test(specifier)) return null
  return specifier.split('/').slice(0, specifier.startsWith('@') ? 2 : 1).join('/')
}

function otherOwner(reference, name, owners) {
  const owner = reference.range && owners.get(reference.file)
  return owner && owner.name !== name ? owner : null
}

async function prepareFiles(graph, files, manifest, owners) {
  const output = new Map()
  const dependencies = new Set()
  for (const file of files) {
    const declarationOwner = file.endsWith('.d.ts') ? owners.get(file) : undefined
    if (declarationOwner && declarationOwner.name !== manifest.name && !files.has(file.replace(/\.d\.ts$/, '.js'))) {
      // A shared type-only entry must keep the original declaration identity.
      dependencies.add(declarationOwner.name)
      output.set(file, `export * from '${declarationOwner.target}'\n`)
      continue
    }
    const parsed = await graph.get(file)
    const changes = []
    for (const reference of parsed.references) {
      const owner = otherOwner(reference, manifest.name, owners)
      if (owner) {
        dependencies.add(owner.name)
        changes.push({ range: reference.range, value: owner.target })
      } else if (!reference.file) {
        const dependency = dependencyName(reference.specifier)
        if (dependency) dependencies.add(dependency)
      }
    }

    let content = parsed.source
    for (const { range: [start, end], value } of changes.sort((a, b) => b.range[0] - a.range[0])) {
      content = content.slice(0, start) + value + content.slice(end)
    }
    output.set(file, content)
  }
  return { output, dependencies: [...dependencies].sort() }
}

function registerOwner(owners, file, name, target) {
  const existing = owners.get(file)
  if (existing && existing.name !== name) throw new Error(file + ' is exported by both ' + existing.name + ' and ' + name)
  owners.set(file, { name, target })
}

async function clearOutput(packageRoot) {
  const dist = resolve(packageRoot, 'dist')
  if (relative(packageRoot, dist) !== 'dist') throw new Error('Invalid package output: ' + dist)
  const existing = await lstat(dist).catch(error => {
    if (error.code !== 'ENOENT') throw error
  })
  if (existing?.isSymbolicLink()) throw new Error('Package output is a symbolic link: ' + dist)
  await rm(dist, { recursive: true, force: true })
  await mkdir(dist, { recursive: true })
  return dist
}

export async function planSplitPackages(editorRoot, sourceRoot) {
  const packagesRoot = await realpath(join(editorRoot, 'packages'))
  if (relative(await realpath(editorRoot), packagesRoot) !== 'packages') throw new Error('Invalid packages directory')
  const files = new Set((await readdir(sourceRoot, { recursive: true }))
    .map(slash).filter(file => ['.js', '.d.ts', '.css'].some(extension => file.endsWith(extension))))
  const graph = sourceGraph(sourceRoot, files)
  const packages = new Map()
  const directories = await readdir(packagesRoot, { withFileTypes: true })
  for (const { name } of directories.filter(entry => entry.isDirectory())) {
    const root = await realpath(join(packagesRoot, name))
    if (relative(packagesRoot, root) !== name) throw new Error('Package resolves outside its workspace: ' + root)
    const manifest = JSON.parse(await readFile(join(root, 'package.json'), 'utf8'))
    const entries = name === 'model'
      ? new Set(['plugin-kit/index.js', 'plugin-kit/index.d.ts', 'plugin-kit/types.d.ts', 'core/types.d.ts'])
      : entryPoints(manifest, files)
    packages.set(name, { root, manifest, entries })
  }

  const model = packages.get('model')
  const editor = packages.get('core')
  const renderer = packages.get('renderer')
  const baseFiles = await graph.trace([...editor.entries, ...renderer.entries])
  const baseHelpers = [...baseFiles].filter(isModelModule)
  const schemaFiles = [...files].filter(file => file.startsWith('shared/blockSchemas/')
    || ['shared/inlineSchemas/mention.js', 'shared/inlineSchemas/mention.d.ts'].includes(file))
  const modelModules = await graph.trace(new Set([...model.entries, ...baseHelpers, ...schemaFiles, 'renderer/runtimeTypes.d.ts']))
  // The model exposes each runtime file via ./*.js, including modules only reached by JavaScript.
  const declarations = [...modelModules].filter(file => file.endsWith('.js')).map(file => file.slice(0, -3) + '.d.ts')
  const modelFiles = await graph.trace([...modelModules, ...declarations])
  const owners = new Map()
  for (const file of modelFiles) {
    if (!file.endsWith('.css')) {
      registerOwner(owners, file, model.manifest.name, model.manifest.name + '/' + (file.endsWith('.d.ts') ? file.slice(0, -5) + '.js' : file))
    }
  }

  for (const [name, { manifest }] of packages) {
    if (name === 'model') continue
    for (const [key, spec] of Object.entries(manifest.exports)) {
      if (key.includes('*') || typeof spec !== 'object') continue
      const target = manifest.name + (key === '.' ? '' : key.slice(1))
      for (const entry of exportTargets(spec)) {
        const file = entry.slice('./dist/'.length)
        // The model's type modules remain shareable even when an engine exposes the same declarations.
        if (!modelFiles.has(file)) registerOwner(owners, file, manifest.name, target)
      }
    }
  }

  const plans = new Map()
  for (const [name, target] of packages) {
    const files = name === 'model' ? modelFiles : await graph.trace(target.entries, target.manifest.name, owners)
    plans.set(name, { ...target, ...await prepareFiles(graph, files, target.manifest, owners) })
  }
  return plans
}

export async function buildSplitPackages(editorRoot, sourceRoot) {
  const packages = await planSplitPackages(editorRoot, sourceRoot)
  for (const { manifest, dependencies } of packages.values()) {
    const declared = Object.keys(manifest.dependencies ?? {}).sort()
    if (declared.join(',') !== dependencies.join(',')) {
      throw new Error(manifest.name + ' dependency list should be: ' + dependencies.join(', '))
    }
  }

  for (const { root, output } of packages.values()) {
    const dist = await clearOutput(root)
    for (const [file, content] of output) {
      const destination = join(dist, file)
      await mkdir(dirname(destination), { recursive: true })
      await writeFile(destination, content)
    }
    for (const metadata of ['LICENSE', 'NOTICE', 'THIRD_PARTY_LICENSES.txt']) {
      await cp(join(editorRoot, metadata), join(dist, metadata))
    }
  }
}
