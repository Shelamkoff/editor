// Check the browser consumer with strict inference, including its transitive @ts-check sources.
import { readFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import ts from 'typescript'
import { parse } from 'vue/compiler-sfc'

const root = fileURLToPath(new URL('../', import.meta.url))
const component = join(root, 'docs/.vitepress/theme/components/LiveDemo.vue')
const { descriptor, errors } = parse(readFileSync(component, 'utf8'), { filename: component })
if (errors.length) throw new AggregateError(errors, 'LiveDemo.vue did not parse')
if (descriptor.scriptSetup?.lang !== 'ts') throw new Error('Expected the TypeScript setup script in LiveDemo.vue')

// Keep the module next to the SFC so its relative imports resolve exactly as they do in Vite.
const files = new Map([
  [component + '.ts', "import { defineProps } from 'vue'\n" + descriptor.scriptSetup.content],
  [join(dirname(component), 'vue-imports.d.ts'),
    "declare module '*.vue' { import type { Component } from 'vue'; const component: Component; export default component }"],
])
const options = {
  strict: true, noEmit: true, allowJs: true, skipLibCheck: true, resolveJsonModule: true,
  target: ts.ScriptTarget.ESNext, module: ts.ModuleKind.ESNext, moduleResolution: ts.ModuleResolutionKind.Bundler,
  types: [], lib: ['lib.esnext.d.ts', 'lib.dom.d.ts', 'lib.dom.iterable.d.ts'],
}
const host = ts.createCompilerHost(options)
const { fileExists, readFile } = host
host.fileExists = name => files.has(resolve(name)) || fileExists(name)
host.readFile = (name, encoding) => files.get(resolve(name)) ?? readFile(name, encoding)
const program = ts.createProgram([...files.keys()], options, host)
const diagnostics = ts.getPreEmitDiagnostics(program)
if (diagnostics.length) {
  console.error(ts.formatDiagnostics(diagnostics, host))
  process.exitCode = 1
}
console.log('LiveDemo strict type diagnostics', diagnostics.length)
