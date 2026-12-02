import { onMounted, onScopeDispose, readonly, shallowRef, toValue, watch, type MaybeRefOrGetter } from 'vue'

/** Animate the existing slot DOM; never remount forms or move their focus. */
export function useContentMotion(
  target: MaybeRefOrGetter<HTMLElement | null>,
  value: MaybeRefOrGetter<string>,
  index: MaybeRefOrGetter<number>,
  enabled: MaybeRefOrGetter<boolean>,
  tokenPrefix = 'tabs',
) {
  const animating = shallowRef(false)
  let dispose: (() => void) | undefined
  onMounted(() => {
    const view = toValue(target)?.ownerDocument.defaultView ?? window
    const reducedMotion = view.matchMedia('(prefers-reduced-motion: reduce)')
    let running: Animation | undefined
    const cancel = () => {
      if (running) { running.onfinish = null; running.cancel(); running = undefined }
      animating.value = false
    }
    const stop = watch(
      () => [toValue(target), toValue(value), toValue(index), toValue(enabled)] as const,
      ([element, current, currentIndex, animate], previous) => {
        cancel()
        if (!element || !animate || reducedMotion.matches || currentIndex < 0 || !previous || previous[1] === current || typeof element.animate !== 'function') return
        const css = view.getComputedStyle(element)
        const time = css.getPropertyValue(`--cy-${tokenPrefix}-motion-duration`).trim()
        const duration = Number.parseFloat(time) * (time.endsWith('ms') ? 1 : 1000)
        if (!Number.isFinite(duration) || duration <= 0) return
        const distance = css.getPropertyValue(`--cy-${tokenPrefix}-content-distance`).trim() || '0px'
        const direction = previous[2] < 0 || previous[2] === currentIndex ? 0 : currentIndex > previous[2] ? 1 : -1
        running = element.animate([
          { opacity: 0, transform: `translateX(calc(${distance} * ${direction}))` },
          { opacity: 1, transform: 'translateX(0px)' },
        ], { duration, easing: css.getPropertyValue(`--cy-${tokenPrefix}-motion-easing`).trim() || 'ease-out' })
        animating.value = true
        running.onfinish = () => { running = undefined; animating.value = false }
      },
      { immediate: true, flush: 'post' },
    )
    const preferenceChanged = () => { if (reducedMotion.matches) cancel() }
    reducedMotion.addEventListener('change', preferenceChanged)
    dispose = () => { stop(); cancel(); reducedMotion.removeEventListener('change', preferenceChanged) }
  })
  onScopeDispose(() => dispose?.())
  return { animating: readonly(animating) }
}
