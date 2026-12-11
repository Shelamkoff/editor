import { watch, type Ref } from 'vue'

/** Pagination is driven by scrolling, never by rendering a short/empty page. */
export function useSelectScroll(
  listRef: Readonly<Ref<HTMLElement | null>>,
  open: Readonly<Ref<boolean>>,
  canLoad: () => boolean,
  loadMore: () => Promise<void>,
  scrollTop: Ref<number>,
) {
  let ignoredTop: number | undefined
  function loadNearEnd(list: HTMLElement): void {
    if (canLoad() && list.scrollHeight - list.scrollTop - list.clientHeight <= 100) void loadMore()
  }
  function scroll(): void {
    const list = listRef.value
    if (!open.value || !list) return
    const previousTop = scrollTop.value
    scrollTop.value = list.scrollTop
    const silent = ignoredTop === list.scrollTop
    ignoredTop = undefined
    if (!silent && list.scrollTop > previousTop) loadNearEnd(list)
  }
  watch([open, listRef], ([visible, list], _, onCleanup) => {
    if (!visible || !list) return
    ignoredTop = undefined
    // A wheel/swipe at the very end produces no native scroll event, including
    // short lists and continuations containing only duplicates or empty pages.
    const atEnd = () => list.scrollHeight - list.scrollTop - list.clientHeight <= 1
    const wheel = (event: WheelEvent) => {
      if (event.ctrlKey || event.deltaY <= 0 || !atEnd() || !canLoad()) return
      event.preventDefault()
      loadNearEnd(list)
    }
    let touchY: number | undefined
    let touchLoaded = false
    const touchStart = (event: TouchEvent) => {
      touchY = event.touches.length === 1 ? event.touches[0]?.clientY : undefined
      touchLoaded = false
    }
    const touchMove = (event: TouchEvent) => {
      if (event.touches.length !== 1 || touchY === undefined || touchLoaded || !atEnd() || !canLoad()) return
      const currentY = event.touches[0]?.clientY
      if (currentY === undefined || touchY - currentY < 8) return
      event.preventDefault()
      touchLoaded = true
      loadNearEnd(list)
    }
    const touchEnd = () => { touchY = undefined }
    list.addEventListener('scroll', scroll)
    list.addEventListener('wheel', wheel, { passive: false })
    list.addEventListener('touchstart', touchStart, { passive: true })
    list.addEventListener('touchmove', touchMove, { passive: false })
    list.addEventListener('touchend', touchEnd)
    list.addEventListener('touchcancel', touchEnd)
    onCleanup(() => {
      list.removeEventListener('scroll', scroll)
      list.removeEventListener('wheel', wheel)
      list.removeEventListener('touchstart', touchStart)
      list.removeEventListener('touchmove', touchMove)
      list.removeEventListener('touchend', touchEnd)
      list.removeEventListener('touchcancel', touchEnd)
    })
  }, { flush: 'post' })
  function page(direction: 1 | -1): void {
    const list = listRef.value
    if (!open.value || !list) return
    const previousTop = list.scrollTop
    list.scrollTop += direction * list.clientHeight
    scrollTop.value = list.scrollTop
    if (list.scrollTop !== previousTop) ignoredTop = list.scrollTop
    if (direction === 1) loadNearEnd(list)
  }
  return { page }
}
