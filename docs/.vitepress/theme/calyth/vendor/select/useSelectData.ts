import { computed, onScopeDispose, shallowRef, toValue, watch, type MaybeRefOrGetter } from 'vue'
import type { AsyncOptionsFn, SelectProps, SelectValue } from './types'

/** Owns one query's request/cursor chain. It never owns DOM or selection. */
export function useSelectData<T extends Record<string, unknown>>(
  props: SelectProps<T>,
  active: MaybeRefOrGetter<boolean>,
  query: MaybeRefOrGetter<string>,
  valueOf: (option: T) => SelectValue,
) {
  const items = shallowRef<T[]>([])
  const loading = shallowRef(false)
  const loadingMore = shallowRef(false)
  const error = shallowRef<Error | null>(null)
  const revision = shallowRef(0)
  const next = shallowRef<AsyncOptionsFn<T> | null>(null)
  let controller: AbortController | undefined
  let timer: ReturnType<typeof setTimeout> | undefined
  let failed: { loader: AsyncOptionsFn<T>; append: boolean } | undefined
  let disposed = false

  // The remote/local decision stays stable when a cursor reaches its last page.
  const remoteSearch = computed(() => !props.groups?.length && !props.cascade && props.searchable !== false && !!props.searchAsync &&
    (props.searchAsyncAlways || typeof props.options === 'function' || !props.search))
  const useSearch = computed(() => remoteSearch.value && (toValue(query) !== '' ||
    (typeof props.options !== 'function' && (props.searchAsyncAlways || !props.options?.length))))
  const remote = computed(() => useSearch.value || typeof props.options === 'function')

  function merge(previous: T[], incoming: T[]): T[] {
    const unique = new Map<SelectValue, T>()
    for (const option of [...previous, ...incoming]) unique.set(valueOf(option), option)
    return [...unique.values()]
  }

  const current = (version: number) => !disposed && toValue(active) && version === revision.value

  async function request(loader: AsyncOptionsFn<T>, append: boolean, version = revision.value): Promise<void> {
    if (!current(version) || loadingMore.value || (append && loading.value)) return
    controller = new AbortController()
    const signal = controller.signal
    if (append) loadingMore.value = true
    else loading.value = true
    error.value = null
    failed = undefined
    try {
      const result = await loader({ signal })
      if (!current(version)) return
      items.value = merge(append ? items.value : [], result.data ?? [])
      // A valid continuation can follow an empty or duplicate-only page.
      next.value = result.next ?? null
    } catch (cause) {
      if (!current(version) || signal.aborted) return
      error.value = cause instanceof Error ? cause : new Error(String(cause))
      failed = { loader, append }
      // Keep both previously loaded options and the failed cursor for retry.
    } finally {
      if (current(version)) {
        loading.value = false
        loadingMore.value = false
      }
    }
  }

  function cancel(): void {
    revision.value++
    if (timer !== undefined) clearTimeout(timer)
    timer = undefined
    controller?.abort()
    controller = undefined
    loading.value = false
    loadingMore.value = false
    next.value = null
    failed = undefined
    error.value = null
  }

  function reset(): void {
    cancel()
    items.value = remote.value ? [] : merge([], Array.isArray(props.options) ? props.options : [])
    if (!toValue(active) || !remote.value || disposed) return
    const search = props.searchAsync
    const source = props.options
    const searchText = toValue(query)
    const loader: AsyncOptionsFn<T> | undefined = useSearch.value && search
      ? context => search(searchText, context)
      : typeof source === 'function' ? source : undefined
    if (!loader) return
    const version = revision.value
    loading.value = true
    const delay = searchText && useSearch.value ? Math.max(0, props.debounceMs ?? 300) : 0
    if (delay) timer = setTimeout(() => { timer = undefined; void request(loader, false, version) }, delay)
    else void request(loader, false, version)
  }

  // Synchronous invalidation closes the race window before the debounce begins.
  watch([
    () => props.options,
    () => props.searchAsync,
    () => props.search,
    () => props.searchable,
    () => props.searchAsyncAlways,
    () => props.valueKey,
    () => toValue(active),
    () => remoteSearch.value ? toValue(query) : '',
  ], reset, { immediate: true, flush: 'sync' })
  onScopeDispose(() => { disposed = true; cancel() })

  function loadMore(): Promise<void> {
    if (!next.value || error.value || loading.value || loadingMore.value) return Promise.resolve()
    return request(next.value, true)
  }
  function retry(): Promise<void> {
    if (!failed || loading.value || loadingMore.value) return Promise.resolve()
    return request(failed.loader, failed.append)
  }

  return {
    items: computed(() => !remote.value && Array.isArray(props.options) ? merge([], props.options) : items.value),
    isLoading: computed(() => loading.value),
    isLoadingMore: computed(() => loadingMore.value),
    error: computed(() => error.value),
    hasMore: computed(() => next.value !== null),
    revision: computed(() => revision.value),
    remote: computed(() => remote.value),
    remoteSearch: computed(() => remoteSearch.value),
    loadMore, retry,
  }
}
