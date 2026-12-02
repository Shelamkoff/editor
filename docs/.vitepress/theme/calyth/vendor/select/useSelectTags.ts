import { nextTick, onMounted, onScopeDispose, shallowRef, toValue, watch, type MaybeRefOrGetter } from 'vue'

/** Measures a prefix of chips with the counter inside its last chip. */
export function useSelectTags(
  container: MaybeRefOrGetter<HTMLElement | null>,
  values: MaybeRefOrGetter<unknown>,
  rows: MaybeRefOrGetter<number>,
  total: MaybeRefOrGetter<number>,
) {
  const hiddenCount = shallowRef(0)
  const lastVisibleIndex = shallowRef(-1)
  let observer: ResizeObserver | undefined
  let frame: number | undefined
  let disposed = false
  function measure(): void {
    const element = toValue(container)
    if (!element || !element.clientWidth) { hiddenCount.value = 0; lastVisibleIndex.value = -1; return }
    const tags = [...element.querySelectorAll<HTMLElement>('.selected-tag')]
    const counters = tags.map(tag => tag.querySelector<HTMLElement>('.tag-overflow'))
    const original = counters.map(counter => ({ hidden: counter?.hidden, text: counter?.textContent }))
    tags.forEach(tag => { tag.hidden = false })
    counters.forEach(counter => { if (counter) counter.hidden = true })
    const raw = toValue(rows)
    const limit = Number.isFinite(raw) ? Math.max(0, Math.floor(raw)) : 1
    const tops = [...new Set(tags.map(tag => tag.offsetTop))]
    let visible = limit ? tags.filter(tag => tops.indexOf(tag.offsetTop) < limit).length : tags.length
    visible = tags.length ? Math.max(1, visible) : 0
    while (visible > 0) {
      tags.forEach((tag, index) => { tag.hidden = index >= visible })
      counters.forEach(counter => { if (counter) counter.hidden = true })
      const counter = counters[visible - 1]
      const count = Math.max(0, toValue(total) - visible)
      if (counter && count) { counter.hidden = false; counter.textContent = '+' + count }
      const visibleTops = [...new Set(tags.slice(0, visible).map(tag => tag.offsetTop))]
      if (!limit || visibleTops.length <= limit || visible === 1) break
      visible--
    }
    // Vue owns the final text. The temporary values above exist only for measurement.
    counters.forEach((counter, index) => {
      if (!counter) return
      counter.hidden = original[index]?.hidden ?? true
      counter.textContent = original[index]?.text ?? ''
    })
    hiddenCount.value = tags.length - visible
    lastVisibleIndex.value = visible - 1
  }
  function scheduleMeasure(): void {
    if (frame !== undefined || disposed) return
    frame = requestAnimationFrame(() => { frame = undefined; if (!disposed) measure() })
  }
  watch([() => toValue(container), () => toValue(values), () => toValue(rows), () => toValue(total)], async () => {
    await nextTick()
    if (disposed) return
    observer?.disconnect()
    const element = toValue(container)
    if (element && observer) observer.observe(element)
    measure()
  }, { flush: 'post' })
  onMounted(() => {
    observer = new ResizeObserver(scheduleMeasure)
    const element = toValue(container)
    if (element) observer.observe(element)
    measure()
  })
  onScopeDispose(() => { disposed = true; observer?.disconnect(); if (frame !== undefined) cancelAnimationFrame(frame) })
  return { hiddenCount, lastVisibleIndex }
}
