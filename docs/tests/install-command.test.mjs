import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import test from 'node:test'
import {
  allPackages, corePackage, defaultPackages, extensions, inlineToolsPackage,
  installationCommand, modelPackage, rendererPackage, resolveSelection, tocPackage,
} from '../.vitepress/theme/packages.mjs'

const image = extensions.find(extension => extension.slug === 'image')
const toc = extensions.find(extension => extension.slug === 'toc')

test('a minimal editor includes its paragraph plugin', () => {
  assert.equal(installationCommand(defaultPackages), 'npm install ' + defaultPackages.join(' '))
})

test('plugins and renderers add their respective runtimes', () => {
  assert.deepEqual(resolveSelection([image.plugin]), [corePackage, image.plugin])
  assert.deepEqual(resolveSelection([image.renderer]), [rendererPackage, image.renderer])
  assert.deepEqual(resolveSelection([image.renderer, image.plugin, corePackage]), [
    corePackage, rendererPackage, image.plugin, image.renderer,
  ])
  assert.deepEqual(resolveSelection([inlineToolsPackage, tocPackage]), [corePackage, inlineToolsPackage, tocPackage])
  assert.deepEqual(resolveSelection([toc.plugin]), [corePackage, tocPackage])
  assert.deepEqual(resolveSelection([toc.renderer]), [rendererPackage, toc.renderer])
})

test('an empty or unrecognized selection does not generate a shell command', () => {
  assert.equal(installationCommand([]), '')
  assert.equal(installationCommand(['unknown']), '')
  assert.equal(installationCommand([modelPackage, modelPackage]), 'npm install ' + modelPackage)
})

test('the entire package catalog matches the registry dependencies of the demo', async () => {
  assert.equal(extensions.length, 24)
  assert.equal(new Set(allPackages).size, allPackages.length)
  assert.deepEqual(resolveSelection([...allPackages].reverse()), allPackages)
  const manifest = JSON.parse(await readFile(new URL('../package.json', import.meta.url), 'utf8'))
  assert.deepEqual(
    Object.keys(manifest.dependencies).filter(name => name.startsWith('@shelamkoff/rector')).sort(),
    [...allPackages].sort(),
  )
})
