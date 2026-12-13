// @ts-check

/** Reject asynchronous completion without inspecting a caller-owned `then` twice.
 * @template T
 * @param {T} value
 * @param {(error: unknown) => void} [onError]
 * @returns {T}
 */
export function synchronousResult(value, onError = () => {}) {
  if (value !== null && (typeof value === 'object' || typeof value === 'function')) {
    const then = /** @type {{then?: unknown}} */ (value).then
    if (typeof then === 'function') {
      Promise.resolve({
        /** @param {(value: unknown) => void} resolve @param {(reason: unknown) => void} reject */
        then: (resolve, reject) => Reflect.apply(then, value, [resolve, reject]),
      })
        .catch(error => { try { onError(error) } catch {} })
      throw new TypeError('Extension operation must complete synchronously')
    }
  }
  return value
}
