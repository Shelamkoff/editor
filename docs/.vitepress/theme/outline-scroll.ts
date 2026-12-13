import { onScopeDispose } from 'vue'
import { throttleAndDebounce as throttle } from 'vitepress/dist/client/theme-default/support/utils.js'

// Keep VitePress's update interval, but measure and position the outline in
// the same animation frame, outside Firefox's scroll event dispatch.
export function throttleAndDebounce(update: () => void, delay: number) {
  let frame: number | undefined
  let disposed = false

  onScopeDispose(() => {
    disposed = true
    if (frame !== undefined) cancelAnimationFrame(frame)
  })

  return throttle(() => {
    // A trailing call can arrive after the guide has been unmounted.
    if (disposed || frame !== undefined) return
    frame = requestAnimationFrame(() => {
      frame = undefined
      update()
    })
  }, delay)
}
