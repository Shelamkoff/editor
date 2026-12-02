import { assert } from './harness.js'

export function positionTransformedHolder(holder) {
  Object.assign(holder.style, {
    position: 'fixed',
    top: '62vh',
    right: '12px',
    width: 'min(340px, calc(100vw - 32px))',
    transform: 'translateZ(0)',
  })
}

export function assertPopupFitsViewport(popup) {
  assert(popup, 'Expected the inline popup to be mounted')
  const bounds = popup.getBoundingClientRect()
  const width = Math.min(innerWidth, document.documentElement.clientWidth)
  assert(bounds.width > 0 && bounds.height > 0 && bounds.left >= 0 && bounds.top >= 0
    && bounds.right <= width + 1 && bounds.bottom <= innerHeight + 1,
  'Inline popup escaped the viewport under a transformed host: ' + JSON.stringify(bounds.toJSON()))
}
