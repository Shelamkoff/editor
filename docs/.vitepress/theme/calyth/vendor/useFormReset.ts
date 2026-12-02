import { toValue, watchEffect, type MaybeRefOrGetter } from 'vue'

/** Follow the native form owner and wait until every listener can cancel reset. */
export function useFormReset(
  control: MaybeRefOrGetter<HTMLElement | null>,
  reset: () => void,
  owner: MaybeRefOrGetter<string | undefined> = undefined,
) {
  watchEffect(onCleanup => {
    // An explicit form prop can change while the control element stays mounted.
    const id = toValue(owner), element = toValue(control)
    const candidate = id !== undefined ? element?.ownerDocument.getElementById(id)
      : element && 'form' in element ? (element as HTMLInputElement).form : element?.closest('form')
    const form = candidate?.tagName === 'FORM' ? candidate as HTMLFormElement : null
    if (!form) return
    let active = true
    const listener = (event: Event) => queueMicrotask(() => {
      if (active && !event.defaultPrevented) reset()
    })
    form.addEventListener('reset', listener)
    onCleanup(() => { active = false; form.removeEventListener('reset', listener) })
  }, { flush: 'post' })
}
