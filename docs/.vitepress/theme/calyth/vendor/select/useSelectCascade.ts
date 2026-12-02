import { computed, nextTick, onBeforeUnmount, ref, watch, type Ref } from 'vue'
import type {
  CascadeConfig,
  CascadeOptionDef,
  ModelValue,
  SelectValue,
} from './types'
import { CASCADE_DEFAULTS } from './types'

export function useSelectCascade(
  cascadeOptions: Ref<CascadeOptionDef[]>,
  modelValue: Ref<ModelValue>,
  config: Ref<CascadeConfig>,
  clearable: Ref<boolean>,
  emit: {
    (e: 'update:modelValue', value: ModelValue): void
    (e: 'change', value: ModelValue): void
    (e: 'close'): void
  },
  isOpen: Ref<boolean>,
  triggerRef: Ref<HTMLElement | null>,
) {
  const expandedPath = ref<SelectValue[]>([])

  // #11: O(1) lookup for expanded state
  const expandedSet = computed(() => new Set(expandedPath.value))

  const resolvedConfig = computed<Required<CascadeConfig>>(() => ({
    ...CASCADE_DEFAULTS,
    ...config.value,
  }))

  // ============================================
  // Path resolution: cached map value → path
  // ============================================

  // Build flat index: value → path from root to node (O(n) once, O(1) lookup)
  const valuePathMap = computed(() => {
    const map = new Map<SelectValue, CascadeOptionDef[]>()

    const walk = (opts: CascadeOptionDef[], path: CascadeOptionDef[]) => {
      for (const opt of opts) {
        const currentPath = [...path, opt]
        map.set(opt.value, currentPath)
        if (opt.children && opt.children.length > 0) {
          walk(opt.children, currentPath)
        }
      }
    }

    walk(cascadeOptions.value, [])
    return map
  })

  const findPathToValue = (value: SelectValue): CascadeOptionDef[] => {
    return valuePathMap.value.get(value) ?? []
  }

  // ============================================
  // Selected path (derived from modelValue)
  // ============================================

  const selectedPath = computed<CascadeOptionDef[]>(() => {
    const val = modelValue.value
    if (val === null || val === undefined || Array.isArray(val)) return []
    return findPathToValue(val as SelectValue)
  })

  // ============================================
  // Display text with auto-sizing
  // ============================================

  const displayMode = ref<'full' | 'last'>('full')

  const fullPathText = computed(() => {
    if (selectedPath.value.length === 0) return ''
    return selectedPath.value.map((o) => o.label).join(resolvedConfig.value.pathSeparator)
  })

  const lastSegmentText = computed(() => {
    const last = selectedPath.value[selectedPath.value.length - 1]
    return last?.label ?? ''
  })

  const displayText = computed(() => {
    const mode = resolvedConfig.value.pathDisplay

    if (mode === 'full') return fullPathText.value
    if (mode === 'last') return lastSegmentText.value

    // 'auto' — determined by measureAndUpdateDisplay
    return displayMode.value === 'full' ? fullPathText.value : lastSegmentText.value
  })

  // Reusable hidden span for text measurement (avoids DOM create/destroy per call)
  let measureSpan: HTMLSpanElement | null = null

  /**
   * Measure trigger width and decide if full path fits.
   * Called after selection changes when pathDisplay === 'auto'.
   */
  const measureAndUpdateDisplay = async () => {
    if (resolvedConfig.value.pathDisplay !== 'auto') return
    if (selectedPath.value.length === 0) return

    await nextTick()
    const trigger = triggerRef.value
    if (!trigger) {
      displayMode.value = 'full'
      return
    }

    // Measure available width: trigger minus icons area and actual padding
    const triggerWidth = trigger.clientWidth
    const iconsEl = trigger.querySelector('.locus-selectbox-icons') as HTMLElement | null
    const iconsWidth = iconsEl ? iconsEl.offsetWidth : 40

    const style = getComputedStyle(trigger)
    const paddingLeft = parseFloat(style.paddingLeft) || 0
    const paddingRight = parseFloat(style.paddingRight) || 0
    const available = triggerWidth - iconsWidth - paddingLeft - paddingRight

    // Lazily create and attach reusable span
    if (!measureSpan) {
      measureSpan = document.createElement('span')
      measureSpan.style.cssText =
        'position:absolute;visibility:hidden;white-space:nowrap;font:inherit;pointer-events:none'
    }
    if (measureSpan.parentNode !== trigger) {
      trigger.appendChild(measureSpan)
    }

    measureSpan.textContent = fullPathText.value
    const fullWidth = measureSpan.offsetWidth

    displayMode.value = fullWidth <= available ? 'full' : 'last'
  }

  // ============================================
  // Navigation: expand / collapse
  // ============================================

  const expandOption = (option: CascadeOptionDef, depth: number) => {
    // Trim path to current depth, then push
    expandedPath.value = [...expandedPath.value.slice(0, depth), option.value]
  }

  const collapseToDepth = (depth: number) => {
    expandedPath.value = expandedPath.value.slice(0, depth)
  }

  const isExpanded = (value: SelectValue): boolean => {
    return expandedSet.value.has(value)
  }

  const isSelected = (value: SelectValue): boolean => {
    const val = modelValue.value
    if (val === null || val === undefined || Array.isArray(val)) return false
    return val === value
  }

  // ============================================
  // Selection logic
  // ============================================

  const canSelect = (option: CascadeOptionDef): boolean => {
    if (option.disabled) return false
    const hasChildren = option.children && option.children.length > 0
    return !hasChildren || resolvedConfig.value.selectAnyLevel
  }

  const toggleOption = (option: CascadeOptionDef, depth: number) => {
    if (option.disabled) return
    const hasChildren = option.children && option.children.length > 0

    // If has children — expand submenu
    if (hasChildren) {
      expandOption(option, depth)

      // Also select if selectAnyLevel is on
      if (resolvedConfig.value.selectAnyLevel) {
        performSelect(option)
      }
      return
    }

    // Leaf node — always select
    performSelect(option)
  }

  const performSelect = (option: CascadeOptionDef) => {
    if (option.disabled) return

    if (isSelected(option.value) && clearable.value) {
      emit('update:modelValue', null)
      emit('change', null)
    } else {
      emit('update:modelValue', option.value)
      emit('change', option.value)
    }

    // Always close after selection (leaf or parent with selectAnyLevel)
    isOpen.value = false
    emit('close')
  }

  const clearSelection = (event: Event) => {
    event.stopPropagation()
    emit('update:modelValue', null)
    emit('change', null)
  }

  // ============================================
  // Children resolution at given depth
  // ============================================

  const getChildrenAtDepth = (depth: number): CascadeOptionDef[] => {
    if (depth === 0) return cascadeOptions.value

    let current: CascadeOptionDef[] = cascadeOptions.value
    for (let i = 0; i < depth; i++) {
      const expandedValue = expandedPath.value[i]
      if (expandedValue === undefined) return []

      const found = current.find((o) => o.value === expandedValue)
      if (!found || !found.children) return []
      current = found.children
    }
    return current
  }

  /**
   * Maximum nesting depth for currently expanded path
   */
  const maxDepth = computed(() => {
    let depth = 0
    let current: CascadeOptionDef[] = cascadeOptions.value
    for (const val of expandedPath.value) {
      const found = current.find((o) => o.value === val)
      if (!found || !found.children || found.children.length === 0) break
      current = found.children
      depth++
    }
    return depth
  })

  // ============================================
  // Watchers
  // ============================================

  // Reset expanded path when dropdown closes
  watch(isOpen, (val) => {
    if (!val) {
      expandedPath.value = []
    } else {
      // On open, expand to current selection
      if (selectedPath.value.length > 1) {
        expandedPath.value = selectedPath.value.slice(0, -1).map((o) => o.value)
      }
    }
  })

  // Re-measure display on selection change
  watch(selectedPath, () => {
    void measureAndUpdateDisplay()
  })

  // Cleanup reusable measure span
  onBeforeUnmount(() => {
    if (measureSpan?.parentNode) {
      measureSpan.parentNode.removeChild(measureSpan)
    }
    measureSpan = null
  })

  return {
    expandedPath,
    selectedPath,
    displayText,
    displayMode,
    fullPathText,
    lastSegmentText,
    maxDepth,

    toggleOption,
    expandOption,
    collapseToDepth,
    isExpanded,
    isSelected,
    canSelect,
    getChildrenAtDepth,
    clearSelection,
    findPathToValue,
    measureAndUpdateDisplay,
  }
}
