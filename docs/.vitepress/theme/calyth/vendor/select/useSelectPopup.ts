import { nextTick, onScopeDispose, shallowRef, toValue, watch, type CSSProperties, type MaybeRefOrGetter } from 'vue'
import { listenToViewport, observeAnchorVisibility, viewportBounds } from '../floatingViewport'

/** Owns viewport listeners and popup anchoring, including the mobile keyboard. */
export function useSelectPopup(anchor: MaybeRefOrGetter<HTMLElement | null>, open: MaybeRefOrGetter<boolean>, popupElement: MaybeRefOrGetter<HTMLElement | null>, options: MaybeRefOrGetter<{ alignSelected?: boolean; fitContent?: boolean; onAnchorHidden?: () => void }> = {}) {
  const style = shallowRef<CSSProperties>({})
  const placement = shallowRef<'bottom' | 'top'>('bottom')
  let observer: ResizeObserver | undefined
  let stop: (() => void) | undefined
  let disposed = false
  let alignedOffset: number | undefined
  let alignedMaxHeight: number | undefined

  function update(): void {
    const element = toValue(anchor)
    const view = element?.ownerDocument.defaultView
    if (!element || !view || !toValue(open)) return
    const rect = element.getBoundingClientRect()
    const { width, height, top: viewportTop, left: viewportLeft } = viewportBounds(view)
    const margin = 12
    const gap = 8
    const config = toValue(options)
    if (config.onAnchorHidden && (rect.bottom <= viewportTop || rect.top >= viewportTop + height || rect.right <= viewportLeft || rect.left >= viewportLeft + width)) {
      config.onAnchorHidden()
      return
    }
    const popup = toValue(popupElement)
    const below = viewportTop + height - rect.bottom - margin
    const above = rect.top - viewportTop - margin
    const top = below < 180 && above > below
    let popupHeight = Math.max(0, Math.min(config.fitContent ? 384 : 400, height * .6, config.alignSelected ? height - margin * 2 : (top ? above : below) - gap))
    const popupWidth = Math.min(Math.max(rect.width, config.fitContent ? popup?.getBoundingClientRect().width ?? 0 : 0), Math.max(0, width - margin * 2))
    const selected = config.alignSelected ? popup?.querySelector<HTMLElement>('[role="option"][aria-selected="true"]') : undefined
    let popupTop = top ? rect.top - gap : rect.bottom + gap
    let transform = top ? 'translateY(-100%)' : undefined
    let scrollTarget: { list: HTMLElement; top: number } | undefined
    if (selected && popup) {
      const row = selected.getBoundingClientRect()
      const menu = popup.getBoundingClientRect()
      const list = popup.querySelector<HTMLElement>('[role="listbox"]')
      const center = rect.top + rect.height / 2
      const contentCenter = row.top - menu.top + (list?.scrollTop ?? 0) + row.height / 2
      const contentHeight = list ? popup.offsetHeight - list.clientHeight + list.scrollHeight : popup.scrollHeight
      popupHeight = Math.max(0, Math.min(popupHeight,
        viewportTop + height - margin - center + contentCenter,
        center - viewportTop - margin + contentHeight - contentCenter))
      const effectiveHeight = Math.min(popup.offsetHeight, popupHeight)
      // Balance the available rows around the field, then constrain the scroll offset
      // for the first/last option and viewport edges without moving the selected row.
      const firstTop = Math.max(viewportTop + margin, center - contentCenter)
      const lastTop = Math.min(viewportTop + height - margin - effectiveHeight,
        center - contentCenter + Math.max(0, contentHeight - effectiveHeight))
      popupTop = Math.max(firstTop, Math.min(center - effectiveHeight / 2, lastTop))
      if (list) scrollTarget = { list, top: Math.max(0, contentCenter + popupTop - center) }
      alignedOffset = popupTop - rect.top
      alignedMaxHeight = popupHeight
      transform = undefined
    } else if (config.alignSelected && alignedOffset !== undefined) {
      popupHeight = Math.min(popupHeight, alignedMaxHeight ?? popupHeight)
      popupTop = Math.max(viewportTop + margin, Math.min(rect.top + alignedOffset, viewportTop + height - margin - Math.min(popup?.offsetHeight ?? popupHeight, popupHeight)))
      transform = undefined
    }
    placement.value = top ? 'top' : 'bottom'
    style.value = {
      top: `${popupTop}px`, transform,
      left: `${Math.max(viewportLeft + margin, Math.min(rect.left, viewportLeft + width - margin - popupWidth))}px`,
      width: `${popupWidth}px`, maxHeight: `${popupHeight}px`,
    }
    if (scrollTarget) void nextTick(() => {
      if (!disposed && toValue(open) && popup === toValue(popupElement) && scrollTarget.list.isConnected) scrollTarget.list.scrollTop = scrollTarget.top
    })
  }
  function cleanup(): void {
    stop?.()
    stop = undefined
    observer?.disconnect()
    observer = undefined
    alignedOffset = undefined
    alignedMaxHeight = undefined
  }
  watch([() => toValue(open), () => toValue(popupElement), () => toValue(anchor)], async ([visible, popup, element], _, onCleanup) => {
    cleanup()
    let cancelled = false
    onCleanup(() => { cancelled = true; cleanup() })
    if (!visible) { style.value = {}; return }
    const view = element?.ownerDocument.defaultView
    if (!element || !view) return
    await nextTick()
    if (cancelled || disposed || !toValue(open)) return
    update()
    const onScroll = (event: Event) => {
      if (event.target instanceof view.Node && popup?.contains(event.target)) return
      update()
    }
    const stopViewport = listenToViewport(view, update, onScroll, update)
    const stopVisibility = observeAnchorVisibility(element, () => {
      if (!cancelled && toValue(open)) toValue(options).onAnchorHidden?.()
    })
    observer = new view.ResizeObserver(update)
    observer.observe(element)
    if (popup) observer.observe(popup)
    stop = () => {
      stopVisibility?.()
      stopViewport()
    }
  }, { flush: 'post' })
  onScopeDispose(() => { disposed = true; cleanup() })
  return { style, placement, update }
}
