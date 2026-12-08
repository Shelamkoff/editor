import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'

// Shared CI runners can take tens of seconds merely to schedule Chrome's
// startup processes. Keep a finite startup deadline independent of the page
// test deadline, and still report process exit immediately.
export async function waitForChromePage(profile, child, selectTarget, output = () => '', { timeoutMs = 60_000 } = {}) {
  if (!Number.isFinite(timeoutMs) || timeoutMs <= 0) throw new RangeError('Chrome startup timeout must be positive and finite')
  const portFile = join(profile, 'DevToolsActivePort')
  const deadline = performance.now() + timeoutMs
  let spawnError
  let origin
  let detail = 'DevToolsActivePort has not been written'
  const onError = error => { spawnError = error }
  child.once('error', onError)

  try {
    while (performance.now() < deadline) {
      if (spawnError) throw spawnError
      const exit = child.exitCode ?? child.signalCode
      if (exit !== null) throw new Error(`Chrome exited: ${exit}\n${output()}`)

      if (!origin) {
        // Chrome holds the port it advertises in this run's fresh profile.
        const contents = await readFile(portFile, 'utf8').catch(error => {
          if (error.code !== 'ENOENT') throw new Error(`Could not read ${portFile}\n${output()}`, { cause: error })
        })
        if (contents !== undefined) {
          const [port, endpoint] = contents.trim().split(/\r?\n/, 2)
          if (/^[1-9]\d{0,4}$/.test(port) && Number(port) <= 65535 && /^\/devtools\/browser\/[^/\s]+$/.test(endpoint)) {
            origin = `http://127.0.0.1:${port}`
          } else {
            detail = 'DevToolsActivePort is incomplete or invalid'
          }
        }
      }

      if (origin) {
        const listUrl = `${origin}/json/list`
        const remaining = Math.max(1, Math.ceil(deadline - performance.now()))
        try {
          const response = await fetch(listUrl, { signal: AbortSignal.timeout(Math.min(1000, remaining)) })
          detail = `${listUrl} returned HTTP ${response.status}`
          if (response.ok) {
            const target = selectTarget(await response.json())
            if (target?.webSocketDebuggerUrl) return { origin, target }
            detail = `${listUrl} has no matching page target`
          }
        } catch (error) {
          detail = `${listUrl}: ${error.cause?.code ?? error.message}`
        }
      }

      const remaining = deadline - performance.now()
      if (remaining > 0) await delay(Math.min(100, remaining))
    }
    throw new Error(`Timed out waiting for Chrome debugger: ${detail}\n${output()}`)
  } finally {
    child.off('error', onError)
  }
}
