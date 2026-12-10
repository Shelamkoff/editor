// @ts-check

/** Own the deferred measurement of one embedded document.
 * @param {Pick<Window, 'setTimeout' | 'clearTimeout'>} host
 * @param {()=>boolean} owns
 * @param {()=>void} measure
 */
export function createEmbeddedMeasureScheduler(host, owns, measure) {
  /** @type {{id:number|null}|null} */
  let pending = null
  let retired = false
  return {
    request() {
      if (retired || pending !== null || !owns()) return
      // Reserve before entering the host timer port. Its return value may
      // arrive after disposal, and old deliveries cannot release a successor.
      const reservation = { id: /** @type {number|null} */ (null) }
      pending = reservation
      try {
        const id = host.setTimeout(() => {
          if (pending !== reservation) return
          pending = null
          if (owns()) measure()
        }, 0)
        if (pending === reservation) reservation.id = id
        else host.clearTimeout(id)
      } catch (error) {
        if (pending === reservation) pending = null
        throw error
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
