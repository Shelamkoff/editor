// Internal transaction contract comparison against immutable Git objects.
// Controlled projector faults exercise atomicity; no native gestures are claimed.
import assert from 'node:assert/strict'
import { inspectTransactionAtomicityCandidate } from './transaction-atomicity-evidence.mjs'
import { createHash } from 'node:crypto'
import { execFileSync } from 'node:child_process'
import { readFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import { extname, join, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const repo=fileURLToPath(new URL('../../',import.meta.url))
const digest = bytes => createHash('sha256').update(bytes).digest('hex')
const git = (...args) => execFileSync('git', args, { cwd: repo, maxBuffer: 64 * 1024 * 1024 })
const headBefore = git('rev-parse', 'HEAD').toString().trim()
const startedAt = new Date().toISOString()
const group = 'transaction-atomicity'
const runnerBytes = await readFile(fileURLToPath(import.meta.url))
assert.deepEqual(runnerBytes,git('show',headBefore+':scripts/parity/transaction-atomicity.mjs'),'Runner differs from committed source')
const evidencePath = 'scripts/parity/transaction-atomicity-evidence.mjs'
const evidenceBytes = git('show', headBefore + ':' + evidencePath)
assert.deepEqual(await readFile(join(repo, evidencePath)), evidenceBytes, 'Evidence validator differs from committed source')






const fixturePath='tests/browser/transaction-atomicity-fixture.js',fixture=git('show',headBefore+':'+fixturePath)
assert.deepEqual(fixture,await readFile(join(repo,fixturePath)),'Fixture differs from committed source')

const dependencyRoot = resolve(process.env.EDITOR_DEPENDENCIES_ROOT ?? join(repo, 'node_modules'))
const { chromium } = await import(process.env.EDITOR_PLAYWRIGHT_PATH
  ? pathToFileURL(resolve(process.env.EDITOR_PLAYWRIGHT_PATH)).href : 'playwright')
const sources = [
  { label: 'v1', sha: '5e5c7f8d2d9e9a6cf2f95cfb7fd67aba227fa340', legacy: true, loaded: {} },
  { label: 'spec-baseline', sha: 'e981ff308000c1d92d7e820df95113c1e19bcee8', legacy: false, loaded: {} },
  { label: 'parent', sha: '3eb22d771af04371de65c87de8cd4746f33cf45e', legacy: false, loaded: {} },
  { label: 'candidate', sha: headBefore, legacy: false, loaded: {} },
].map(source => ({ ...source, tree: git('rev-parse', `${source.sha}^{tree}`).toString().trim(), transactionEnginePresent:git('ls-tree','--name-only',source.sha,'core/TransactionEngine.js').toString().trim()!=='' }))
const imports = { dompurify: '/dependencies/dompurify/dist/purify.es.mjs' }
const dependencyVersions = { dompurify: JSON.parse(await readFile(join(dependencyRoot, 'dompurify/package.json'), 'utf8')).version }
const manifest = JSON.parse(await readFile(join(repo, 'package.json'), 'utf8'))
const pending = Object.keys(manifest.dependencies).filter(name => name.startsWith('@shelamkoff/'))
const packages = new Set()
while (pending.length) {
  const name = pending.shift()
  if (packages.has(name)) continue
  packages.add(name)
  const dependency = JSON.parse(await readFile(join(dependencyRoot, name, 'package.json'), 'utf8'))
  const entry = dependency.exports?.['.']
  const imported = typeof entry === 'string' ? entry : entry?.import
  assert.equal(typeof imported, 'string', `No public ESM entry for ${name}`)
  imports[name] = `/dependencies/${name}/${imported.replace(/^\.\//, '')}`
  dependencyVersions[name] = dependency.version
  pending.push(...Object.keys(dependency.dependencies ?? {}).filter(id => id.startsWith('@shelamkoff/')))
}

const cache = new Map(), dependencyFiles = {}, serverErrors = []
const server = createServer(async (request, response) => {
  try {
    const pathname = new URL(request.url, 'http://localhost').pathname
    if (pathname === '/favicon.ico') { response.statusCode = 204; response.end(); return }
    if (pathname === '/' || pathname === '/trusted') {
      if(pathname==='/trusted')response.setHeader('content-security-policy',"require-trusted-types-for 'script'; trusted-types rector dompurify")
      response.setHeader('content-type', 'text/html')
      response.end('<!doctype html><meta charset="utf-8"><title>Transaction atomicity comparison</title>'
        + '<script type="importmap">' + JSON.stringify({ imports }) + '</script><body></body>')
      return
    }
    response.setHeader('content-type', extname(pathname) === '.css' ? 'text/css' : 'text/javascript')
    if (pathname === '/fixture.js') { response.end(fixture); return }
    if (!cache.has(pathname)) {
      const source = sources.find(value => pathname.startsWith(`/${value.label}/`))
      assert(source || pathname.startsWith('/dependencies/'), `Unexpected source URL: ${pathname}`)
      const relative = pathname.slice(source ? source.label.length + 2 : '/dependencies/'.length)
      assert(relative && !relative.split('/').includes('..'), 'Invalid source path')
      const bytes = source ? git('show', `${source.sha}:${relative}`) : await readFile(join(dependencyRoot, relative))
      if (source) source.loaded[relative] = digest(bytes)
      else dependencyFiles[relative] = digest(bytes)
      cache.set(pathname, bytes)
    }
    response.end(cache.get(pathname))
  } catch (error) {
    serverErrors.push(String(error)); response.statusCode = 500; response.end(String(error))
  }
})
await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
let browser
const results = []
try {
  browser = await chromium.launch({ ...(process.env.EDITOR_CHROME_PATH ? { executablePath: process.env.EDITOR_CHROME_PATH } : {}),
    headless: true, args: ['--no-sandbox', '--disable-dev-shm-usage'] })
  for (const source of sources) { for(const trustedPolicy of (source.label==='candidate'?[false,true]:[false])) {
    const page = await browser.newPage({ viewport: { width: 1300, height: 1000 } })
    const pageErrors = [], inputErrors = [],mediaRequests=[],externalRequests=[],environmentRequests=[]
    page.on('pageerror', error => pageErrors.push(error.stack ?? String(error)))
    await page.route('**/*',route=>{const request=route.request(),url=new URL(request.url()),origin='http://127.0.0.1:'+server.address().port;if(['http:','https:'].includes(url.protocol)&&url.origin!==origin){const entry={url:url.href,type:request.resourceType()};if(url.hostname==='gc.kis.v2.scr.kaspersky-labs.com'&&url.pathname==='/FD126C42-EBFA-4E12-B309-BB3FDD723AC1/main.js'&&entry.type==='script')environmentRequests.push({...entry,blocked:true});else externalRequests.push({...entry,blocked:true});return route.abort()}return route.continue()})
    await page.goto(`http://127.0.0.1:${server.address().port}/${trustedPolicy?'trusted':''}`)
    const policyEnforced=await page.evaluate(()=>{try{document.createElement('div').innerHTML='<b>untrusted control</b>';return false}catch(error){return error instanceof TypeError}})
    const cases = JSON.parse(await page.evaluate(async source => {
      const { transactionAtomicityCases, runTransactionAtomicityCase } = await import('/fixture.js')
      const results = []
      const cases = transactionAtomicityCases
      for (const spec of cases.filter(value => (!source.filter||value.id.includes(source.filter)))) results.push(await runTransactionAtomicityCase({ sourceBase: `/${source.label}/`,
        legacy: source.legacy, spec }))
      return JSON.stringify(results)
    }, { label: source.label, legacy: source.legacy, group, filter: process.env.EDITOR_TRANSACTION_ATOMICITY_FILTER ?? '' }))
    await page.waitForTimeout(50);results.push({ source: source.label, trustedPolicy, policyEnforced, cases, unavailable:[], pageErrors, inputErrors,mediaRequests,externalRequests,environmentRequests })
    await page.close()
  }}
  const headAfter = git('rev-parse', 'HEAD').toString().trim()
  assert.equal(headAfter, headBefore, 'HEAD changed during comparison')
  assert.equal(git('diff', '--name-only', 'HEAD').toString().trim(), '', 'Tracked source changed during comparison')
  assert.deepEqual(await readFile(fileURLToPath(import.meta.url)), runnerBytes, 'Runner changed during comparison')
  assert.deepEqual(await readFile(join(repo, evidencePath)), evidenceBytes, 'Evidence validator changed during comparison')
  const evidence = inspectTransactionAtomicityCandidate(results, { serverErrors, filter: process.env.EDITOR_TRANSACTION_ATOMICITY_FILTER ?? '' })
  const candidatePass = evidence.passed
  console.log(JSON.stringify({ startedAt, finishedAt: new Date().toISOString(), node: process.version,
    browser: browser.version(), platform: `${process.platform} ${process.arch}`, headBefore, headAfter,
    runnerSha256: digest(runnerBytes), fixtureSha256: digest(fixture), evidenceSha256: digest(evidenceBytes),
    packageLockSha256: digest(await readFile(join(repo, 'package-lock.json'))),
    sourceIdentity: 'Every production module is served unchanged from its exact Git object. The same internal contract actor runs on each source where the module exists.',
    filter: process.env.EDITOR_TRANSACTION_ATOMICITY_FILTER ?? '',
    group,
    scope: `Internal DocumentStore/HistoryStore/TransactionEngine fault contracts: poisoned nested falsy throws, projection prepare/apply/recovery failures and synchronous-only writes. V1 lacks the module; its scenario bodies are unexecuted.`,
    sources, dependencyVersions, dependencyFiles, results, serverErrors, candidatePass, candidateEvidenceErrors: evidence.errors,
    note: 'Historical defects remain raw FAIL observations. Unsupported legacy observation APIs are explicitly recorded and never inferred as passes.',
  }))
  if (!candidatePass) process.exitCode = 1
} finally {
  await browser?.close()
  await new Promise(resolve => server.close(resolve))
}
