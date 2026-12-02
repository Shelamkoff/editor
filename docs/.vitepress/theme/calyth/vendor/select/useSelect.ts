import { computed, nextTick, onBeforeUnmount, shallowReactive, shallowRef, useId, watch, type Ref } from 'vue'
import { useSelectData } from './useSelectData'
import { useSelectVirtual } from './useSelectVirtual'
import { useSelectScroll } from './useSelectScroll'
import type {
  ModelValue,
  NormalizedOption,
  SelectGroupDef,
  SelectIcon,
  SelectOptionItem,
  SelectProps,
  SelectValue,
  SyncSearchFn,
} from './types'

export function useSelect<T extends Record<string, unknown> = Record<string, unknown>>(
  props: SelectProps<T>,
  emit: {
    (e: 'update:modelValue', value: ModelValue): void
    (e: 'change', value: ModelValue): void
    (e: 'search', query: string): void
    (e: 'open'): void
    (e: 'close'): void
  },
  optionsListRef: Ref<HTMLElement | null>,
  searchInputRef: Ref<HTMLInputElement | null>,
  selectRef: Ref<HTMLElement | null>,
) {
  // ============================================
  // Reactive state
  // ============================================

  const isOpen = shallowRef(false)
  const searchQuery = shallowRef('')
  const highlightedIndex = shallowRef(-1)
  let searchDebounceTimer: ReturnType<typeof setTimeout> | undefined
  let typeahead = ''
  let typeaheadAt = 0
  const scrollTop = shallowRef(0)


  // SSR-stable auto-generated ID (Vue 3.5+)
  const autoId = `locus-selectbox-${useId()}`

  // ============================================
  // Helpers: access nested fields by dot-path
  // ============================================

  // #6: arrays are not traversed — only plain objects
  const getNestedValue = (obj: unknown, key: string): unknown => {
    if (!key) return undefined
    return key.split('.').reduce((acc: unknown, part) => {
      if (
        acc !== null &&
        acc !== undefined &&
        typeof acc === 'object' &&
        !Array.isArray(acc)
      ) {
        return (acc as Record<string, unknown>)[part]
      }
      return undefined
    }, obj)
  }

  // ============================================
  // Option normalization
  // ============================================

  const normalizeOption = (rawOption: T): NormalizedOption<T> => {
    const value = getNestedValue(rawOption, props.valueKey ?? 'value')
    const label = getNestedValue(rawOption, props.labelKey ?? 'label')
    const disabled = getNestedValue(rawOption, props.disabledKey ?? 'disabled') ?? false

    if (value === undefined || value === null) {
      console.warn('Select: option is missing its value field')
    }
    if (label === undefined || label === null) {
      console.warn('Select: option is missing its label field')
    }

    return {
      ...rawOption,
      disabled: Boolean(disabled),
      raw: rawOption,
    }
  }

  const getOptionValue = (option: SelectOptionItem<T>): SelectValue => {
    const v = getNestedValue(option, props.valueKey ?? 'value')
    return (v as SelectValue) ?? ''
  }

  const getOptionLabel = (option: SelectOptionItem<T>): string => {
    const l = getNestedValue(option, props.labelKey ?? 'label')
    return String(l ?? '')
  }

  const getOptionIcon = (option: SelectOptionItem<T>): SelectIcon | undefined => {
    if (!props.iconKey) return undefined
    return getNestedValue(option, props.iconKey) as SelectIcon | undefined
  }

  // ============================================
  // Options source detection
  // ============================================

  const data = useSelectData(props, () => isOpen.value && !props.disabled && !props.cascade && !props.groups?.length, searchQuery,
    option => (getNestedValue(option, props.valueKey ?? 'value') as SelectValue) ?? '')
  const { isLoading, isLoadingMore } = data

  // ============================================
  // Options computation (flat + groups)
  // ============================================

  const allOptions = computed<NormalizedOption<T>[]>(() => {
    if (props.groups && props.groups.length > 0) {
      return flattenGroups(props.groups)
    }

    return data.items.value.map((opt) => normalizeOption(opt))
  })

  // #2: typed group metadata via NormalizedOption
  const flattenGroups = (groups: SelectGroupDef[]): NormalizedOption<T>[] => {
    const result: NormalizedOption<T>[] = []
    for (const group of groups) {
      for (const rawOpt of group.options) {
        const normalized = normalizeOption(rawOpt as T)
        normalized.__group = group.label
        normalized.__groupIcon = group.icon
        result.push(normalized)
      }
    }
    return result
  }

  const groupBoundaries = computed(() => {
    if (!props.groups || props.groups.length === 0) return null

    const boundaries = new Map<string, { label: string; icon?: SelectIcon; startIndex: number }>()
    const opts = filteredOptions.value

    for (let i = 0; i < opts.length; i++) {
      const opt = opts[i]
      if (!opt) continue

      const groupLabel = opt.__group
      if (groupLabel && !boundaries.has(groupLabel)) {
        boundaries.set(groupLabel, {
          label: groupLabel,
          icon: opt.__groupIcon,
          startIndex: i,
        })
      }
    }

    return boundaries
  })

  // ============================================
  // Selection state
  // ============================================

  const selectedValues = computed<SelectValue[]>(() => {
    if (props.modelValue === null || props.modelValue === undefined) return []
    return Array.isArray(props.modelValue)
      ? [...new Set(props.modelValue)]
      : [props.modelValue as SelectValue]
  })

  // O(1) lookup for selection checks
  const selectedValuesSet = computed(() => new Set(selectedValues.value))

  // Cache records actually seen in the source. Initial metadata is a fallback,
  // so closing the list cannot overwrite a newer server label with its seed.
  const selectedCache = shallowReactive(new Map<SelectValue, NormalizedOption<T>>())
  watch([allOptions, selectedValues], ([options, selected]) => {
    const values = new Set(selected)
    for (const value of selectedCache.keys()) if (!values.has(value)) selectedCache.delete(value)
    for (const option of options) if (values.has(getOptionValue(option))) selectedCache.set(getOptionValue(option), option)
  }, { immediate: true, flush: 'sync' })
  const optionsByValue = computed(() => new Map(allOptions.value.map(option => [getOptionValue(option), option])))
  const suppliedByValue = computed(() => new Map((props.selectedOptions ?? []).map(normalizeOption).map(option => [getOptionValue(option), option])))
  const selectedOptions = computed<NormalizedOption<T>[]>(() => selectedValues.value
    .map(value => optionsByValue.value.get(value) ?? selectedCache.get(value) ?? suppliedByValue.value.get(value))
    .filter((option): option is NormalizedOption<T> => !!option))

  const hasSelection = computed(() => selectedValues.value.length > 0)

  // #9: allSelected checks filteredOptions (respects search)
  const allSelected = computed(() => {
    if (!props.multiple || filteredOptions.value.length === 0) return false
    const enabledFiltered = filteredOptions.value.filter((opt) => !opt.disabled)
    return (
      enabledFiltered.length > 0 &&
      enabledFiltered.every((opt) => selectedValuesSet.value.has(getOptionValue(opt)))
    )
  })

  // Async-safe: count from selectedValues (modelValue-derived),
  // not selectedOptions (depends on currently loaded allOptions)
  const displayText = computed(() => {
    if (selectedValues.value.length === 0) return props.placeholder ?? 'Выберите опцию'
    if (props.multiple) {
      const count = selectedValues.value.length
      return props.multipleText ? props.multipleText(count) : `${count} выбрано`
    }
    const first = selectedOptions.value[0]
    if (first) return getOptionLabel(first) || (props.placeholder ?? 'Выберите опцию')
    // Option not in current allOptions (async search replaced loadedRawOptions)
    return String(selectedValues.value[0] ?? '')
  })

  // ============================================
  // Search / filter
  // ============================================

  const defaultSearchFn: SyncSearchFn<T> = (
    query: string,
    options: SelectOptionItem<T>[],
  ): SelectOptionItem<T>[] => {
    const q = query.toLowerCase().trim()
    if (!q) return options
    return options.filter((option) => getOptionLabel(option).toLowerCase().includes(q))
  }

  const filteredOptions = computed<NormalizedOption<T>[]>(() => {
    if (data.remoteSearch.value && searchQuery.value) return allOptions.value
    if (!searchQuery.value || !props.searchable) return allOptions.value

    const searchFn = props.search ?? defaultSearchFn
    return searchFn(searchQuery.value, allOptions.value) as NormalizedOption<T>[]
  })

  // ============================================
  // Virtual scroll
  // ============================================

  const { virtualEnabled, virtualScrollData, itemHeight } = useSelectVirtual(props, filteredOptions, optionsListRef, scrollTop)

  // ============================================
  // Pagination & async
  // ============================================

  const hasMoreData = data.hasMore
  const scrolling = useSelectScroll(optionsListRef, isOpen,
    () => hasMoreData.value && !isLoading.value && !isLoadingMore.value && !data.error.value,
    data.loadMore, scrollTop)
  watch(data.revision, () => { scrollTop.value = 0 }, { flush: 'sync' })

  // ============================================
  // IDs
  // ============================================

  const selectId = computed(() => props.id ?? autoId)
  const listboxId = computed(() => `${selectId.value}-listbox`)
  const activeOptionId = computed(() => {
    const option = filteredOptions.value[highlightedIndex.value]
    return isOpen.value && option && !option.disabled ? `${selectId.value}-option-${highlightedIndex.value}` : undefined
  })

  // ============================================
  // Dropdown toggle
  // ============================================

  const toggleDropdown = async () => {
    if (props.disabled) return

    const willOpen = !isOpen.value
    if (willOpen) searchQuery.value = ''
    isOpen.value = willOpen

    if (willOpen) {
      emit('open')
      searchQuery.value = ''
      highlightedIndex.value = -1
      scrollTop.value = 0

      await nextTick()

      // #1: scroll listener managed by watcher — only focus here
      if (props.searchable && searchInputRef.value) {
        searchInputRef.value.focus()
      }
    } else {
      emit('close')
    }
  }

  // ============================================
  // Selection actions
  // ============================================

  const selectOption = (option: SelectOptionItem<T>) => {
    if (props.disabled || option.disabled) return

    const optionValue = getOptionValue(option)

    if (props.multiple) {
      const values = [...selectedValues.value]
      const idx = values.indexOf(optionValue)

      if (idx > -1) {
        values.splice(idx, 1)
      } else {
        values.push(optionValue)
      }

      emit('update:modelValue', values)
      emit('change', values)

      // Multi: stay open by default, close only if explicitly requested
      if (props.closeOnSelect !== true) return
    } else {
      // Toggle: deselect if clicking the already-selected option
      if (props.toggleSelect !== false && selectedValues.value.includes(optionValue)) {
        emit('update:modelValue', null)
        emit('change', null)
      } else {
        emit('update:modelValue', optionValue)
        emit('change', optionValue)
      }
    }

    // Single: close by default, stay open only if explicitly prevented
    if (props.closeOnSelect !== false) {
      isOpen.value = false
      emit('close')
      void nextTick(() => selectRef.value?.querySelector<HTMLElement>('.locus-selectbox-hitbox')?.focus())
    }
  }

  // #9: selectAll operates on filteredOptions (respects search)
  const selectAll = () => {
    if (props.disabled || !props.multiple) return

    const enabledFiltered = filteredOptions.value.filter((opt) => !opt.disabled)
    const filteredValues = enabledFiltered.map((opt) => getOptionValue(opt))

    if (allSelected.value) {
      const filteredSet = new Set(filteredValues)
      const remaining = selectedValues.value.filter((v) => !filteredSet.has(v))
      emit('update:modelValue', remaining)
      emit('change', remaining)
    } else {
      const merged = [...new Set([...selectedValues.value, ...filteredValues])]
      emit('update:modelValue', merged)
      emit('change', merged)
    }
  }

  const removeOption = (option: SelectOptionItem<T>, event: Event) => {
    event.stopPropagation()
    if (props.disabled || !props.multiple) return

    const values = selectedValues.value.filter((v) => v !== getOptionValue(option))
    emit('update:modelValue', values)
    emit('change', values)
  }

  const clearSelection = (event: Event) => {
    event.stopPropagation()
    if (props.disabled) return
    emit('update:modelValue', props.multiple ? [] : null)
    emit('change', props.multiple ? [] : null)
  }

  const isSelected = (option: SelectOptionItem<T>) => {
    return selectedValuesSet.value.has(getOptionValue(option))
  }

  // ============================================
  // Keyboard navigation
  // ============================================

  // #8: skip disabled options during keyboard navigation
  const findNextEnabledIndex = (from: number, direction: 1 | -1): number => {
    const opts = filteredOptions.value
    let index = (from < 0 && direction === -1 ? opts.length : from) + direction

    while (index >= 0 && index < opts.length) {
      const opt = opts[index]
      if (opt && !opt.disabled) return index
      index += direction
    }

    const previous = opts[from]
    return previous && !previous.disabled ? from : -1
  }

  const handleKeyDown = (event: KeyboardEvent) => {
    if (props.disabled) return
    if (!isOpen.value) {
      if (event.key === 'Enter' || event.key === ' ' || event.key === 'ArrowDown' || event.key === 'ArrowUp') {
        event.preventDefault()
        void toggleDropdown()
      }
      return
    }

    switch (event.key) {
      case 'Escape':
        event.preventDefault()
        isOpen.value = false
        emit('close')
        selectRef.value?.querySelector<HTMLElement>('.locus-selectbox-hitbox')?.focus()
        break

      case 'ArrowDown': {
        event.preventDefault()
        const nextIdx = findNextEnabledIndex(highlightedIndex.value, 1)
        if (nextIdx !== highlightedIndex.value) {
          highlightedIndex.value = nextIdx
          void scrollToHighlighted()
        }
        break
      }

      case 'ArrowUp': {
        event.preventDefault()
        const prevIdx = findNextEnabledIndex(highlightedIndex.value, -1)
        if (prevIdx !== highlightedIndex.value) {
          highlightedIndex.value = prevIdx
          void scrollToHighlighted()
        }
        break
      }

      case 'Enter': {
        event.preventDefault()
        const target = filteredOptions.value[highlightedIndex.value]
        if (highlightedIndex.value >= 0 && target && !target.disabled) {
          selectOption(target)
        }
        break
      }

      case 'Home':
        event.preventDefault()
        highlightedIndex.value = findNextEnabledIndex(-1, 1)
        void scrollToHighlighted()
        break
      case 'PageDown':
      case 'PageUp':
        event.preventDefault()
        scrolling.page(event.key === 'PageDown' ? 1 : -1)
        break
      case 'End':
        event.preventDefault()
        highlightedIndex.value = findNextEnabledIndex(filteredOptions.value.length, -1)
        void scrollToHighlighted()
        break
      default:
        if (!props.searchable && event.key.length === 1 && !event.ctrlKey && !event.metaKey && !event.altKey) {
          const now = Date.now()
          typeahead = now - typeaheadAt > 700 ? event.key : typeahead + event.key
          typeaheadAt = now
          const query = typeahead.toLocaleLowerCase()
          const options = filteredOptions.value
          for (let step = 0; step < options.length; step++) {
            const index = (Math.max(0, highlightedIndex.value) + step) % options.length
            const option = options[index]!
            if (!option.disabled && getOptionLabel(option).toLocaleLowerCase().startsWith(query)) { highlightedIndex.value = index; void scrollToHighlighted(); break }
          }
        }
    }
  }

  const scrollToHighlighted = async () => {
    await nextTick()
    const list = optionsListRef.value
    if (!list) return

    const rowHeight = itemHeight.value

    if (virtualEnabled.value) {
      const targetScrollTop = highlightedIndex.value * rowHeight
      const containerHeight = list.clientHeight

      if (targetScrollTop < list.scrollTop) {
        list.scrollTop = targetScrollTop
      } else if (targetScrollTop + rowHeight > list.scrollTop + containerHeight) {
        list.scrollTop = targetScrollTop + rowHeight - containerHeight
      }
    } else {
      const highlighted = list.querySelector<HTMLElement>(`[data-option-index="${highlightedIndex.value}"]`)
      if (!highlighted) return

      const listRect = list.getBoundingClientRect()
      const itemRect = highlighted.getBoundingClientRect()

      if (itemRect.bottom > listRect.bottom) {
        list.scrollTop += itemRect.bottom - listRect.bottom
      } else if (itemRect.top < listRect.top) {
        list.scrollTop -= listRect.top - itemRect.top
      }
    }
  }

  // ============================================
  // Watchers
  // ============================================

  watch(isOpen, (val) => {
    if (!val) {
      typeahead = ''
      typeaheadAt = 0
      // Cancel pending debounce to avoid stale async search after close
      if (searchDebounceTimer !== undefined) clearTimeout(searchDebounceTimer)
      highlightedIndex.value = -1
      searchQuery.value = ''
      scrollTop.value = 0
    }
  })


  watch(searchQuery, (val) => {
    highlightedIndex.value = -1
    // Skip search when dropdown is closed (e.g. searchQuery reset on close)
    if (isOpen.value) {
      if (searchDebounceTimer !== undefined) clearTimeout(searchDebounceTimer)
      searchDebounceTimer = setTimeout(() => emit('search', val), Math.max(0, props.debounceMs ?? 300))
    }
    scrollTop.value = 0
    if (optionsListRef.value) optionsListRef.value.scrollTop = 0
  })

  // Clamp highlightedIndex when filteredOptions shrinks (e.g. after search)
  watch(filteredOptions, (opts) => {
    if (highlightedIndex.value >= opts.length) {
      highlightedIndex.value = -1
    }
  })

  // ============================================
  // Cleanup
  // ============================================

  onBeforeUnmount(() => {
    if (searchDebounceTimer !== undefined) clearTimeout(searchDebounceTimer)
  })

  return {
    isOpen,
    searchQuery,
    highlightedIndex,
    isLoading,
    isLoadingMore,

    allOptions,
    filteredOptions,
    selectedOptions,
    selectedValues,
    groupBoundaries,

    hasSelection,
    allSelected,
    displayText,
    hasMoreData,
    loadError: data.error,
    retry: data.retry,

    selectId,
    listboxId,
    activeOptionId,

    toggleDropdown,
    selectOption,
    selectAll,
    removeOption,
    clearSelection,
    isSelected,
    getOptionValue,
    getOptionLabel,
    getOptionIcon,
    handleKeyDown,

    virtualEnabled,
    virtualScrollData,
    itemHeight,
    scrollToHighlighted,
  }
}
