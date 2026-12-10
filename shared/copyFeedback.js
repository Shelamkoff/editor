// @ts-check

/** Own the transient success feedback for a single copy control.
 * @param {Pick<Window, 'setTimeout' | 'clearTimeout'>} host
 * @param {()=>boolean} owns
 * @param {(active:boolean)=>void} setFeedback
 * @param {number} delay
 */
export function createCopyFeedback(host, owns, setFeedback, delay) {
  /** @type {{id:number|null}|null} */
  let pending = null
  let retired = false
  return {
    show() {
      if (retired || !owns() || retired) return
      const previous = pending
      const reservation = { id: /** @type {number|null} */ (null) }
      // Publish the replacement before cancellation can deliver the old
      // callback. A returned timer handle remains provisional until admitted.
      pending = reservation
      const current = () => pending === reservation && owns() && pending === reservation
      try {
        if (previous?.id != null) host.clearTimeout(previous.id)
        if (!current()) return
        setFeedback(true)
        if (!current()) return
        const id = host.setTimeout(() => {
          if (pending !== reservation) return
          const accepted = current()
          if (pending !== reservation) return
          pending = null
          if (accepted) setFeedback(false)
        }, delay)
        if (pending === reservation) reservation.id = id
        else host.clearTimeout(id)
      } finally {
        if (pending === reservation && reservation.id === null) pending = null
      }
    },
    destroy() {
      if (retired) return
      retired = true
      const reservation = pending
      pending = null
      if (reservation?.id != null) host.clearTimeout(reservation.id)
    },
  }
}
