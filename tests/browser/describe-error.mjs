/** Keep the diagnostic message on engines whose Error.stack contains only frames. */
export function describeBrowserError(error) {
  const message = String(error)
  const stack = typeof error?.stack === 'string' ? error.stack : ''
  if (!stack) return message
  if (stack === message || stack.startsWith(message + '\n')) return stack
  return message + '\n' + stack
}
