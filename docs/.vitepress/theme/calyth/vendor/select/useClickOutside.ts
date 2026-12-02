import { onBeforeUnmount, onMounted, type Ref } from 'vue'

/**
 * Detects pointerdown events outside the target element and invokes the
 * handler. Pointerdown covers both mouse and touch with a single listener.
 *
 * Capturing phase is used so the handler runs before the event reaches the
 * eventual target — this is what lets dropdown closers run before a sibling
 * dropdown's open-toggle would otherwise fire.
 *
 * Own implementation — no @vueuse dependency.
 */
export function useClickOutside(
  target: Ref<HTMLElement | null>,
  handler: (event: PointerEvent) => void,
): void {
  const listener = (event: PointerEvent): void => {
    const el = target.value
    if (!el || el.contains(event.target as Node)) return
    handler(event)
  }

  onMounted(() => {
    document.addEventListener('pointerdown', listener, true)
  })

  onBeforeUnmount(() => {
    document.removeEventListener('pointerdown', listener, true)
  })
}
