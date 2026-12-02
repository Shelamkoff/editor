export function viewportBounds(view: Window) {
  const viewport = view.visualViewport
  return {
    width: viewport?.width ?? view.innerWidth,
    height: viewport?.height ?? view.innerHeight,
    left: viewport?.offsetLeft ?? 0,
    top: viewport?.offsetTop ?? 0,
  }
}

export function listenToViewport(view: Window, resize: () => void, scroll: (event: Event) => void, visualScroll?: () => void) {
  const visual = view.visualViewport
  view.addEventListener('resize', resize)
  view.addEventListener('scroll', scroll, true)
  visual?.addEventListener('resize', resize)
  if (visualScroll) visual?.addEventListener('scroll', visualScroll)
  return () => {
    view.removeEventListener('resize', resize)
    view.removeEventListener('scroll', scroll, true)
    visual?.removeEventListener('resize', resize)
    if (visualScroll) visual?.removeEventListener('scroll', visualScroll)
  }
}

export function observeAnchorVisibility(anchor: HTMLElement, onHidden: () => void) {
  const Observer = anchor.ownerDocument.defaultView?.IntersectionObserver
  if (!Observer) return
  const observer = new Observer(([entry]) => {
    if (entry && !entry.isIntersecting) onHidden()
  })
  observer.observe(anchor)
  return () => observer.disconnect()
}
