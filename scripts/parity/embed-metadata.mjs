// Public toolbar action differential. Production bytes are served from exact
// Git objects; one fixed fixture and trusted input bridge serve every source.
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { execFileSync } from 'node:child_process'
import { mkdtemp,readFile,writeFile,rm,mkdir } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { createServer } from 'node:http'
import { extname, join, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const repo=fileURLToPath(new URL('../../',import.meta.url))
const digest = bytes => createHash('sha256').update(bytes).digest('hex')
const git = (...args) => execFileSync('git', args, { cwd: repo, maxBuffer: 64 * 1024 * 1024 })
const headBefore = git('rev-parse', 'HEAD').toString().trim()
const startedAt = new Date().toISOString()
const group = 'embed-metadata'
const runnerBytes = await readFile(fileURLToPath(import.meta.url))


const fixturePath='tests/browser/embed-metadata-fixture.js',fixture=git('show',headBefore+':'+fixturePath)
assert.deepEqual(fixture,await readFile(join(repo,fixturePath)),'Fixture differs from committed source')
assert.deepEqual(runnerBytes,git('show',headBefore+':scripts/parity/embed-metadata.mjs'),'Runner differs from committed source')
const dependencyRoot = resolve(process.env.EDITOR_DEPENDENCIES_ROOT ?? join(repo, 'node_modules'))
const { chromium } = await import(process.env.EDITOR_PLAYWRIGHT_PATH
  ? pathToFileURL(resolve(process.env.EDITOR_PLAYWRIGHT_PATH)).href : 'playwright')
const sources = [
  { label: 'v1', sha: '5e5c7f8d2d9e9a6cf2f95cfb7fd67aba227fa340', legacy: true, loaded: {} },
  { label: 'spec-baseline', sha: 'e981ff308000c1d92d7e820df95113c1e19bcee8', legacy: false, loaded: {} },
  { label: 'candidate', sha: headBefore, legacy: false, loaded: {} },
].map(source => ({ ...source, tree: git('rev-parse', `${source.sha}^{tree}`).toString().trim() }))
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
      response.end('<!doctype html><meta charset="utf-8"><title>Tool action comparison</title>'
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
const fileDirectory=await mkdtemp(join(tmpdir(),'rector-embed-metadata-'));let fileSequence=0
const results = []
try {
  browser = await chromium.launch({ ...(process.env.EDITOR_CHROME_PATH ? { executablePath: process.env.EDITOR_CHROME_PATH } : {}),
    headless: true, args: ['--no-sandbox', '--disable-dev-shm-usage'] })
  for (const source of sources) { for(const trustedPolicy of (source.label==='candidate'?[false,true]:[false])) {
    const page = await browser.newPage({ viewport: { width: 1300, height: 1000 } })
    const pageErrors = [], inputErrors = [],mediaRequests=[],externalRequests=[],environmentRequests=[]
    page.on('filechooser',()=>{})
    page.on('pageerror', error => pageErrors.push(error.stack ?? String(error)))
    await page.route('**/*',route=>{const request=route.request(),url=new URL(request.url()),origin='http://127.0.0.1:'+server.address().port;if(['http:','https:'].includes(url.protocol)&&url.origin!==origin){const entry={url:url.href,type:request.resourceType()};if((url.hostname==='www.youtube.com'&&url.pathname.startsWith('/embed/')||url.hostname==='player.vimeo.com'&&url.pathname.startsWith('/video/'))&&entry.type==='document'){mediaRequests.push({...entry,fulfilled:true});return route.fulfill({contentType:'text/html',body:'<!doctype html><title>Controlled player</title>Controlled player'})}if(url.hostname==='img.youtube.com'&&entry.type==='image'){mediaRequests.push({...entry,fulfilled:true});return route.fulfill({contentType:'image/png',body:Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jH1sAAAAASUVORK5CYII=','base64')})}if(url.hostname==='gc.kis.v2.scr.kaspersky-labs.com'&&url.pathname==='/FD126C42-EBFA-4E12-B309-BB3FDD723AC1/main.js'&&entry.type==='script')environmentRequests.push({...entry,blocked:true});else externalRequests.push({...entry,blocked:true});return route.abort()}return route.continue()})
    const cdp = await page.context().newCDPSession(page)
    await page.exposeFunction('__basicMarkInput', async (method, params) => {
      try {
        if(method==='Input.chooseFiles'){
          const choosing=page.waitForEvent('filechooser',{timeout:10000})
          await cdp.send('Input.dispatchMouseEvent',{type:'mousePressed',button:'left',clickCount:1,x:params.x,y:params.y})
          await cdp.send('Input.dispatchMouseEvent',{type:'mouseReleased',button:'left',clickCount:1,x:params.x,y:params.y})
          const chooser=await choosing
          await chooser.element().evaluate(input=>{input.__embedFileChange=null;input.addEventListener('change',event=>{input.__embedFileChange={type:'change',trusted:event.isTrusted,name:input.files[0]?.name,mimeType:input.files[0]?.type,size:input.files[0]?.size,multiple:input.multiple}},{once:true,capture:true})})
          assert.equal(params.name,'cover.png');assert.equal(params.mimeType,'image/png')
          const directory=join(fileDirectory,String(++fileSequence));await mkdir(directory);const path=join(directory,params.name);await writeFile(path,Buffer.from(params.base64,'base64'));await chooser.setFiles(path)
          return chooser.element().evaluate(input=>input.__embedFileChange)
        }
        if(method==='Input.prompt'){
          const response=new Promise(resolve=>page.once('dialog',async dialog=>{const observed={type:dialog.type(),message:dialog.message(),value:params.value};await dialog.accept(params.value);resolve(observed)}))
          await cdp.send('Input.dispatchMouseEvent',{type:'mousePressed',button:'left',clickCount:1,x:params.x,y:params.y})
          await cdp.send('Input.dispatchMouseEvent',{type:'mouseReleased',button:'left',clickCount:1,x:params.x,y:params.y})
          return response
        }
        if (method === 'Input.click') {
          await cdp.send('Input.dispatchMouseEvent', { type: 'mousePressed', button: 'left', clickCount: 1, ...params })
          await cdp.send('Input.dispatchMouseEvent', { type: 'mouseReleased', button: 'left', clickCount: 1, ...params })
        } else if (method === 'Input.insertText' || method === 'Input.dispatchKeyEvent') await cdp.send(method, params)
        else throw new Error('Unsupported native input: ' + method)
      } catch (error) { inputErrors.push(String(error)); throw error }
    })
    await page.goto(`http://127.0.0.1:${server.address().port}/${trustedPolicy?'trusted':''}`)
    const policyEnforced=await page.evaluate(()=>{try{document.createElement('div').innerHTML='<b>untrusted control</b>';return false}catch(error){return error instanceof TypeError}})
    const cases = JSON.parse(await page.evaluate(async source => {
      const { embedMetadataCases, runEmbedMetadataCase } = await import('/fixture.js')
      const results = []
      const cases = embedMetadataCases
      for (const spec of cases.filter(value => ((!source.legacy&&source.label!=='candidate')||value.method!=='button')&&(!source.filter||value.id.includes(source.filter)))) results.push(await runEmbedMetadataCase({ sourceBase: `/${source.label}/`,
        legacy: source.legacy, spec, nativeInput: window.__basicMarkInput }))
      return JSON.stringify(results)
    }, { label: source.label, legacy: source.legacy, group, filter: process.env.EDITOR_EMBED_METADATA_FILTER ?? '' }))
    await page.waitForTimeout(50);results.push({ source: source.label, trustedPolicy, policyEnforced, cases, unavailable:(source.legacy||source.label==='candidate')?(await import(pathToFileURL(resolve(repo,fixturePath)).href)).embedMetadataCases.filter(s=>s.method==='button').map(s=>({id:s.id,port:'URL Insert button',reason:'This version accepts a video URL directly from its field by pressing Enter.'})):[], pageErrors, inputErrors,mediaRequests,externalRequests,environmentRequests })
    await page.close()
  }}
  const headAfter = git('rev-parse', 'HEAD').toString().trim()
  assert.equal(headAfter, headBefore, 'HEAD changed during comparison')
  assert.equal(git('diff', '--name-only', 'HEAD').toString().trim(), '', 'Tracked source changed during comparison')
  assert.deepEqual(await readFile(fileURLToPath(import.meta.url)), runnerBytes, 'Runner changed during comparison')
  const passed = row => row.policyEnforced===row.trustedPolicy && !row.externalRequests.length && !row.pageErrors.length && !row.inputErrors.length && row.cases.length > 0 && row.cases.every(value =>
    !value.error && value.planned.length > 0
      && JSON.stringify(value.completedPhases) === JSON.stringify(value.planned)
      && (row.source !== 'candidate' || !value.unsupported.length)
      && value.observations.length > 0 && value.observations.every(observation => observation.status === 'PASS'))
  const candidate = results.filter(row => row.source === 'candidate')
  const candidatePass = !serverErrors.length && candidate.length===2 && candidate.every(passed)
  console.log(JSON.stringify({ startedAt, finishedAt: new Date().toISOString(), node: process.version,
    browser: browser.version(), platform: `${process.platform} ${process.arch}`, headBefore, headAfter,
    runnerSha256: digest(runnerBytes), fixtureSha256: digest(fixture),
    packageLockSha256: digest(await readFile(join(repo, 'package-lock.json'))),
    sourceIdentity: 'Every production module is served unchanged from its exact Git object. Fixed fixtures adapt public API/wire spelling only.',
    filter: process.env.EDITOR_EMBED_METADATA_FILTER ?? '',
    group,
    scope: `Public Embed author metadata, cover source completion, failure and cancellation, trusted controls, exact author data and replay. Controlled external player documents are fulfilled with inert test content; no real provider is contacted.`,
    sources, dependencyVersions, dependencyFiles, results, serverErrors, candidatePass,
    note: 'Historical defects remain raw FAIL observations. Unsupported legacy observation APIs are explicitly recorded and never inferred as passes.',
  }, null, 2))
  if (!candidatePass || results.some(row => !passed(row))) process.exitCode = 1
} finally {
  await browser?.close()
  await new Promise(resolve => server.close(resolve))
  await rm(fileDirectory,{recursive:true,force:true})
}
