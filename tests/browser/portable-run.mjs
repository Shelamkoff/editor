import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { createServer } from 'vite'
import { editorRoot } from './environment.mjs'
import { portableBrowserPages, trustedTypesPages } from './ordinary-pages.mjs'
import { validatePortableResult } from './portable-result.mjs'
import { formatBrowserFailure } from './failure-report.mjs'
import { inspectNativeSelectionEnvironment } from './selection-environment.mjs'
import { runPortableNativeClipboard } from './portable-native-clipboard.mjs'
import { runPortableNativeSelection } from './portable-native-selection.mjs'
import { runPortableNativeToolbar } from './portable-native-toolbar.mjs'
import { validateToolbarKey } from './toolbar-keyboard-input.mjs'

const engine = process.argv[2]
if (!['firefox', 'webkit'].includes(engine)) throw new Error('Select firefox or webkit')
const selection = process.env.EDITOR_BROWSER_PAGE
const pages = selection ? portableBrowserPages.filter(page => page === selection) : portableBrowserPages
if (!pages.length) throw new Error('No matching portable browser page: ' + selection)
const playwright = await import(process.env.EDITOR_PLAYWRIGHT_PATH
  ? pathToFileURL(resolve(process.env.EDITOR_PLAYWRIGHT_PATH)).href : 'playwright')
const root = fileURLToPath(editorRoot)
const directory = resolve(process.env.EDITOR_RESULTS_DIR || join(root, 'test-results'))
await mkdir(directory, { recursive: true })
const profile = await mkdtemp(join(tmpdir(), 'rector-portable-'))
const report = { engine, browserVersion: null, planned: [...pages], excludedTrustedTypes: [...trustedTypesPages], pages: [], completed: false }
let server, browser
try {
  server = await createServer({ root, configFile: false, logLevel: 'error', cacheDir: join(profile, 'vite-cache'),
    server: { host: '127.0.0.1', port: 0, strictPort: true } })
  await server.listen()
  const address = server.httpServer?.address()
  if (!address || typeof address === 'string') throw new Error('Vite did not bind a TCP port')
  const origin = 'http://127.0.0.1:' + address.port
  browser = await playwright[engine].launch({ headless: true })
  report.browserVersion = browser.version()
  console.log('Portable browser: ' + JSON.stringify({ engine, version: report.browserVersion, pages: pages.length }))
  // Probe the platform without Rector before running the unchanged fixtures.
  // Save the observations separately; never turn a clipped native range or a
  // failed diagnostic into a passing editor regression.
  let diagnosticContext
  try {
    diagnosticContext = await browser.newContext()
    const diagnosticPage = await diagnosticContext.newPage()
    report.nativeSelectionEnvironment = await diagnosticPage.evaluate(inspectNativeSelectionEnvironment)
    console.log('Native selection environment: ' + JSON.stringify(report.nativeSelectionEnvironment))
  } catch (error) {
    report.nativeSelectionDiagnosticError = String(error)
    console.error('Native selection environment failed: ' + String(error))
  } finally { await diagnosticContext?.close() }
  for (const label of pages) {
    const result = { page: label, status: 'fail', summary: null, pageErrors: [], error: null, elapsedMs: null }
    const started = performance.now()
    let context
    try {
      context = await browser.newContext({ viewport: { width: 1400, height: 1000 } })
      const page = await context.newPage()
      page.on('pageerror', error => result.pageErrors.push(String(error)))
      const url = origin + '/tests/browser/' + label
      const response = await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 120_000 })
      if (!response?.ok() || page.url() !== url) throw new Error('Fixture navigation failed: ' + page.url())
      const keyboardFixture = label === 'toolbar-keyboard.html'
      const deadline = performance.now() + 120_000
      let terminal
      while (true) {
        const remaining = deadline - performance.now()
        if (remaining <= 0) throw new Error('Fixture did not finish within its time budget')
        await page.waitForFunction(keyboard => {
          const status = document.body?.dataset.status
          const summary = document.querySelector('#result')?.textContent
          return ((status === 'pass' || status === 'fail') && Boolean(summary?.trim()) && summary.trim() !== 'running')
            || (keyboard && Boolean(window.__toolbarKeyRequest))
        }, keyboardFixture, { timeout: remaining })
        terminal = await page.evaluate(() => ({ url: location.href, status: document.body.dataset.status,
          summary: document.querySelector('#result')?.textContent, progress: window.__auditProgress ?? null,
          toolbarKey: window.__toolbarKeyRequest ?? null }))
        if (terminal.url !== url) throw new Error('Fixture navigated away before completing')
        if (['pass', 'fail'].includes(terminal.status) && terminal.summary?.trim() && terminal.summary.trim() !== 'running') break
        if (!keyboardFixture || !terminal.toolbarKey) continue
        const request = terminal.toolbarKey
        await page.keyboard.press(validateToolbarKey(request))
        if (!await page.evaluate(({ url, id }) => location.href === url && window.__resolveToolbarKey(id, null), { url, id: request.id })) {
          throw new Error('Native toolbar key was not acknowledged by its owning fixture')
        }
      }
      result.summary = terminal.summary
      result.progress = terminal.progress
      validatePortableResult(terminal.status, terminal.summary, { page: label, progress: terminal.progress, pageErrors: result.pageErrors })
      result.status = 'pass'
    } catch (error) {
      result.error = error?.stack || String(error)
    } finally {
      try { await context?.close() } catch (error) {
        result.status = 'fail'
        result.error = (result.error ?? '') + '\nContext cleanup: ' + String(error)
      }
      if (result.status === 'pass' && result.pageErrors.length) {
        result.status = 'fail'
        result.error = 'Uncaught browser errors: ' + JSON.stringify(result.pageErrors)
      }
      result.elapsedMs = Math.round(performance.now() - started)
      report.pages.push(result)
      await writeFile(join(directory, 'portable-' + engine + '-' + label + '.json'), JSON.stringify(result, null, 2) + '\n')
    }
    console.log(engine + ' ' + label + ': ' + result.status + ' (' + result.elapsedMs + ' ms)')
    if (result.status !== 'pass') console.error(result.error + '\n' + formatBrowserFailure(result.summary))
  }
  if (!selection) {
    report.nativeClipboard = await runPortableNativeClipboard(browser, origin)
    await writeFile(join(directory, 'native-clipboard-' + engine + '.json'), JSON.stringify(report.nativeClipboard, null, 2) + '\n')
    report.nativeSelection = await runPortableNativeSelection(browser, origin)
    await writeFile(join(directory, 'native-selection-' + engine + '.json'), JSON.stringify(report.nativeSelection, null, 2) + '\n')
    report.nativeToolbar = await runPortableNativeToolbar(browser, origin)
    await writeFile(join(directory, 'native-toolbar-' + engine + '.json'), JSON.stringify(report.nativeToolbar, null, 2) + '\n')
  }
  report.completed = report.pages.length === pages.length && (Boolean(selection)
    || (report.nativeClipboard?.completed === true && report.nativeSelection?.completed === true && report.nativeToolbar?.completed === true))
  if (!report.completed || report.pages.some(result => result.status !== 'pass')
    || (!selection && (!report.nativeClipboard?.passed || !report.nativeSelection?.passed || !report.nativeToolbar?.passed))) process.exitCode = 1
} catch (error) {
  report.fatalError = error?.stack || String(error)
  process.exitCode = 1
  console.error(report.fatalError)
} finally {
  try { await browser?.close() } finally {
    try { await server?.close() } finally {
      await rm(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 })
      await writeFile(join(directory, 'portable-' + engine + '.json'), JSON.stringify(report, null, 2) + '\n')
    }
  }
}
