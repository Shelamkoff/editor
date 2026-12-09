import { describeBrowserError } from './describe-error.mjs'

// Preserve the browser's real errors. This observer is deliberately passive:
// it neither replaces native observers nor cancels or retries a failed event.
export function createBrowserErrorLedger() {
  let phase = 'initialization', disposed = false
  const records = [], owners = new Map()
  return {
    phase(name) { phase = name },
    observe(view, realm) {
      if (disposed || owners.has(view)) return
      const capture = event => {
        if (disposed) return
        const cause = event.type === 'unhandledrejection' ? event.reason : event.error ?? event.message
        records.push({
          phase, realm, type: event.type,
          message: describeBrowserError(cause),
          ...(event.filename ? { filename: event.filename, line: event.lineno, column: event.colno } : {}),
        })
      }
      view.addEventListener('error', capture)
      view.addEventListener('unhandledrejection', capture)
      owners.set(view, capture)
    },
    snapshot() { return records.map(record => ({ ...record })) },
    dispose() {
      if (disposed) return
      disposed = true
      for (const [view, capture] of owners) {
        view.removeEventListener('error', capture)
        view.removeEventListener('unhandledrejection', capture)
      }
      owners.clear()
    },
  }
}
