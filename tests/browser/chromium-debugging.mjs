import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'

async function findDebugger(profile, browser, pageUrl) {
  const started = Date.now()
  while (Date.now() - started < 30_000) {
    if (browser.exitCode !== null || browser.signalCode !== null) {
      throw new Error('Chromium exited before opening ' + pageUrl)
    }
    const contents = await readFile(join(profile, 'DevToolsActivePort'), 'utf8').catch(error => {
      if (error.code !== 'ENOENT') throw error
      return ''
    })
    const [port] = contents.trim().split(/\r?\n/)
    if (/^[1-9]\d{0,4}$/.test(port) && Number(port) <= 65535) {
      const response = await fetch('http://127.0.0.1:' + port + '/json/list', {
        signal: AbortSignal.timeout(1000),
      }).catch(() => null)
      if (response?.ok) {
        const targets = await response.json()
        const target = targets.find(candidate => candidate.type === 'page' && candidate.url === pageUrl)
        if (target?.webSocketDebuggerUrl) return target.webSocketDebuggerUrl
      }
    }
    await delay(50)
  }
  throw new Error('Timed out waiting for the Chromium page debugger')
}

export async function connectToChromiumPage(profile, browser, pageUrl) {
  const socket = new WebSocket(await findDebugger(profile, browser, pageUrl))
  try {
    await new Promise((resolve, reject) => {
      const timeout = setTimeout(() => reject(new Error('Timed out connecting to Chromium')), 5000)
      socket.addEventListener('open', () => { clearTimeout(timeout); resolve() }, { once: true })
      socket.addEventListener('error', () => {
        clearTimeout(timeout)
        reject(new Error('Could not connect to Chromium'))
      }, { once: true })
    })
  } catch (error) {
    socket.close()
    throw error
  }

  let nextId = 0

  function send(method, params = {}) {
    const id = ++nextId
    const listeners = new AbortController()
    return new Promise((resolve, reject) => {
      const timeout = setTimeout(() => reject(new Error('Chromium command timed out: ' + method)), 5000)
      const options = { signal: listeners.signal }
      listeners.signal.addEventListener('abort', () => clearTimeout(timeout), { once: true })
      socket.addEventListener('message', event => {
        const message = JSON.parse(event.data)
        if (message.id !== id) return
        if (message.error) reject(new Error(message.error.message))
        else resolve(message.result)
      }, options)
      socket.addEventListener('close', () => reject(new Error('Chromium debugger disconnected')), options)
      socket.send(JSON.stringify({ id, method, params }))
    }).finally(() => listeners.abort())
  }

  return {
    send,
    async evaluate(expression) {
      const result = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true })
      if (result.exceptionDetails) {
        throw new Error(result.exceptionDetails.exception?.description ?? result.exceptionDetails.text)
      }
      return result.result.value
    },
    close() { socket.close() },
  }
}
