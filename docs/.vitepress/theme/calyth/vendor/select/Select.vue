<script setup lang="ts" generic="T extends Record<string, unknown> = Record<string, unknown>">
import { computed, nextTick, proxyRefs, toRef, toRefs, useAttrs, useTemplateRef, watch, type Component, type Ref } from 'vue'
import { IconChevronDown as ChevronDown, IconLoader2 as LoaderCircle, IconSearch as Search, IconX as X } from '@tabler/icons-vue'
import { useClickOutside } from './useClickOutside'
import { useSelect } from './useSelect'
import { useSelectCascade } from './useSelectCascade'
import { useSelectPopup } from './useSelectPopup'
import { useSelectTags } from './useSelectTags'
import { useFormReset } from '../useFormReset'
import SelectOption from './SelectOption.vue'
import SelectGroup from './SelectGroup.vue'
import SelectCascadePanel from './SelectCascadePanel.vue'
import type { CascadeOptionDef, ModelValue, NormalizedOption, SelectIcon, SelectProps, SelectSlots } from './types'

defineOptions({ name: 'Select', inheritAttrs: false })
defineSlots<SelectSlots<T>>()
const supplied = withDefaults(defineProps<SelectProps<T>>(), {
  modelValue: null, options: () => [] as T[], labelKey: 'label', valueKey: 'value', disabledKey: 'disabled',
  searchable: undefined, searchAsyncAlways: false, placeholder: 'Выберите опцию', multiple: false,
  cascade: false, cascadeOptions: () => [], cascadeConfig: () => ({}), clearable: undefined, disabled: false,
  error: false, appearance: undefined, noOptionsText: 'Нет опций', noResultsText: 'Ничего не найдено',
  selectAllText: 'Выбрать все', showSelectAll: true, loadingText: 'Загрузка...', closeOnSelect: undefined,
  debounceMs: 300, virtual: false, virtualBuffer: 5,
  searchPlaceholder: 'Поиск...', clearAriaLabel: 'Очистить выбор', listAriaLabel: 'Список опций',
  toggleSelect: undefined, nullable: undefined, alignItemWithTrigger: undefined, maxTagRows: 1, loadErrorText: 'Не удалось загрузить варианты.',
  retryText: 'Повторить загрузку', scrollToLoadText: 'Прокрутите вниз, чтобы загрузить варианты',
})
const alternative = computed(() => supplied.variant === 'alternative')
const props = proxyRefs({
  ...toRefs(supplied),
  // The alternative view uses native-style typeahead, never a search textbox.
  searchable: computed(() => !alternative.value && (supplied.searchable ?? true)),
  clearable: computed(() => supplied.clearable ?? !alternative.value),
  toggleSelect: computed(() => supplied.toggleSelect ?? !alternative.value),
  nullable: computed(() => supplied.nullable ?? alternative.value),
  alignItemWithTrigger: computed(() => supplied.alignItemWithTrigger ?? alternative.value),
  appearance: computed(() => supplied.appearance ?? (alternative.value ? 'subtle' : 'filled')),
  size: computed(() => supplied.size ?? (alternative.value ? 'sm' : undefined)),
  virtualItemHeight: computed(() => supplied.virtualItemHeight ?? (alternative.value ? 32 : 44)),
})
const emit = defineEmits<{
  'update:modelValue': [value: ModelValue]
  change: [value: ModelValue]
  search: [query: string]
  open: []
  close: []
}>()
const attrs = useAttrs()
const selectEl = useTemplateRef<HTMLElement>('selectEl')
const frameEl = useTemplateRef<HTMLElement>('frameEl')
const triggerEl = useTemplateRef<HTMLButtonElement>('triggerEl')
const optionsListEl = useTemplateRef<HTMLUListElement>('optionsListEl')
const searchInputEl = useTemplateRef<HTMLInputElement>('searchInputEl')
const tagsEl = useTemplateRef<HTMLElement>('tagsEl')
const popupEl = useTemplateRef<HTMLElement>('popupEl')
const initial = Array.isArray(supplied.modelValue) ? [...supplied.modelValue] : supplied.modelValue
const state = useSelect<T>(props, emit, optionsListEl as Ref<HTMLElement | null>, searchInputEl, selectEl)
// Keep global option indices stable across semantic groups and virtual windows.
const optionSections = computed(() => {
  const windowData = state.virtualScrollData.value
  const sections: { label?: string; icon?: SelectIcon; startIndex: number; options: NormalizedOption<T>[] }[] = []
  windowData.visibleOptions.forEach((option, index) => {
    const previous = sections.at(-1)
    if (!previous || previous.label !== option.__group) {
      sections.push({ label: option.__group, icon: option.__groupIcon, startIndex: windowData.startIndex + index, options: [option] })
    } else previous.options.push(option)
  })
  return sections
})
const cascade = useSelectCascade(
  toRef(() => props.cascadeOptions), toRef(() => props.modelValue), toRef(() => props.cascadeConfig),
  toRef(() => props.clearable && !props.disabled), emit, state.isOpen, triggerEl as Ref<HTMLElement | null>,
)
const popup = useSelectPopup(() => frameEl.value ?? selectEl.value, state.isOpen, popupEl, () => ({ alignSelected: alternative.value && props.alignItemWithTrigger, fitContent: alternative.value, onAnchorHidden: close }))
const visibleActiveOptionId = computed(() => {
  const { startIndex, endIndex } = state.virtualScrollData.value
  return state.highlightedIndex.value >= startIndex && state.highlightedIndex.value < endIndex ? state.activeOptionId.value : undefined
})
const tags = useSelectTags(tagsEl, state.selectedOptions, () => props.maxTagRows, () => state.selectedValues.value.length)
const unresolvedCount = computed(() => Math.max(0, state.selectedValues.value.length - state.selectedOptions.value.length))
const overflowCount = computed(() => tags.hiddenCount.value + unresolvedCount.value)
const hasSelection = computed(() => props.cascade ? cascade.selectedPath.value.length > 0 : state.hasSelection.value)
const displayText = computed(() => props.cascade
  ? cascade.selectedPath.value.length ? cascade.displayText.value : props.placeholder
  : state.displayText.value)
const invalid = computed(() => props.error || ['true', 'grammar', 'spelling'].includes(String(attrs['aria-invalid'])))
const triggerIcon = computed(() => props.cascade
  ? cascade.selectedPath.value.at(-1)?.icon
  : state.selectedOptions.value.length === 1 ? state.getOptionIcon(state.selectedOptions.value[0]!) : undefined)
function close(): void {
  if (!state.isOpen.value) return
  state.isOpen.value = false
  emit('close')
}
useFormReset(() => triggerEl.value ?? selectEl.value, () => {
  close()
  emit('update:modelValue', Array.isArray(initial) ? [...initial] : initial)
}, () => props.form)
function clear(event?: Event): void {
  if (props.disabled) return
  const action = event ?? new Event('click')
  if (props.cascade) cascade.clearSelection(action)
  else state.clearSelection(action)
  triggerEl.value?.focus()
}
function onFocusOut(event: FocusEvent): void {
  if (event.relatedTarget instanceof Node && !selectEl.value?.contains(event.relatedTarget)) close()
}
function retry(): void { searchInputEl.value?.focus(); void state.retry() }
function onKeyDown(event: KeyboardEvent): void {
  if (event.isComposing || event.keyCode === 229) return
  const fromTrigger = event.target === triggerEl.value
  const fromSearch = event.target instanceof HTMLInputElement &&
    ['text', 'search', 'email', 'tel', 'url', 'password'].includes(event.target.type) && !!event.target.closest('.dropdown-search')
  // Editing and actions in consumer slots keep their native keyboard behavior.
  const fromOption = alternative.value && event.target instanceof HTMLElement && event.target.getAttribute('role') === 'option'
  const fromList = alternative.value && event.target === optionsListEl.value
  if (event.key !== 'Escape' && !fromTrigger && !fromSearch && !fromOption && !fromList) return
  if (fromSearch && ['Home', 'End'].includes(event.key)) return
  if (alternative.value && state.isOpen.value && props.nullable && !props.multiple) {
    if (event.key === 'Home' || (event.key === 'ArrowUp' && state.highlightedIndex.value === 0)) {
      event.preventDefault(); state.highlightedIndex.value = -1; return
    }
    if (state.highlightedIndex.value < 0 && ['Enter', ' '].includes(event.key)) { event.preventDefault(); emptySelection(); return }
  }
  if (alternative.value && state.isOpen.value && event.key === ' ' && !props.searchable) {
    const option = state.filteredOptions.value[state.highlightedIndex.value]
    if (option) { event.preventDefault(); state.selectOption(option); return }
  }
  if (props.cascade && event.target === triggerEl.value && state.isOpen.value && ['ArrowDown', 'ArrowUp'].includes(event.key)) {
    event.preventDefault()
    const items = selectEl.value?.querySelectorAll<HTMLElement>('[data-cascade-option]:not(:disabled)')
    const target = event.key === 'ArrowUp' ? items?.item((items?.length ?? 1) - 1) : items?.item(0)
    ;(target ?? selectEl.value?.querySelector<HTMLElement>('.cascade-panel'))?.focus()
    return
  }
  state.handleKeyDown(event)
}
function emptySelection(): void { clear(); close() }
let alignOnOpen = false
watch(state.highlightedIndex, async (index, _, onCleanup) => {
  if (!alternative.value || !state.isOpen.value) return
  let cancelled = false
  let stop: (() => void) | undefined
  onCleanup(() => { cancelled = true; stop?.() })
  const focus = () => {
    if (cancelled || !state.isOpen.value) return true
    const element = selectEl.value?.querySelector<HTMLElement>(index < 0 && props.nullable ? '[data-empty-option]' : `[data-option-index="${index}"]`)
    element?.focus({ preventScroll: true })
    if (element && alignOnOpen) { alignOnOpen = false; popup.update() }
    return !!element
  }
  await state.scrollToHighlighted()
  await nextTick()
  if (!focus()) stop = watch(state.virtualScrollData, () => { if (focus()) stop?.() }, { flush: 'post' })
})
watch(state.isOpen, async visible => {
  alignOnOpen = visible && alternative.value && props.alignItemWithTrigger
  if (!visible || !alternative.value) return
  await nextTick()
  const selected = state.filteredOptions.value.findIndex(state.isSelected)
  state.highlightedIndex.value = selected >= 0 ? selected : props.nullable ? -1 : state.filteredOptions.value.findIndex(option => !option.disabled)
  if (state.highlightedIndex.value < 0) selectEl.value?.querySelector<HTMLElement>('[data-empty-option]')?.focus({ preventScroll: true })
})
// A virtual row can disappear during scrolling. Keep keyboard input in the stable listbox
// until navigation brings the highlighted row back into the rendered window.
watch(() => state.virtualScrollData.value.visibleOptions, async () => {
  if (!alternative.value || !state.isOpen.value || !state.virtualEnabled.value) return
  await nextTick()
  if (!state.isOpen.value) return
  if (document.activeElement === document.body || document.activeElement === optionsListEl.value) {
    const row = selectEl.value?.querySelector<HTMLElement>(`[data-option-index="${state.highlightedIndex.value}"]`)
    ;(row ?? optionsListEl.value)?.focus({ preventScroll: true })
  }
}, { flush: 'post' })
function selectCascade(option: CascadeOptionDef, depth: number): void {
  if (props.disabled) return
  cascade.toggleOption(option, depth)
  if (!state.isOpen.value) void nextTick(() => triggerEl.value?.focus())
}
useClickOutside(selectEl, close)
watch(() => props.disabled, disabled => { if (disabled) close() })
watch(() => props.cascade, close)
watch(alternative, () => {
  const element = selectEl.value
  const restoreFocus = state.isOpen.value && !!element && element.contains(element.ownerDocument.activeElement)
  close()
  if (restoreFocus) void nextTick(() => triggerEl.value?.focus({ preventScroll: true }))
})
defineExpose({
  open: () => { if (!state.isOpen.value) return state.toggleDropdown() },
  close, clear, focus: () => triggerEl.value?.focus(),
})
</script>

<template>
  <div ref="selectEl" class="locus-selectbox" :data-variant="props.variant ?? 'default'" :dir="props.dir"
    :class="[props.size && `locus-selectbox--${props.size}`, props.size && `locus-field-size--${props.size}`, `locus-field-appearance--${props.appearance}`, { 'is-open': state.isOpen.value, 'is-disabled': props.disabled, 'is-multiple': props.multiple, 'is-cascade': props.cascade, 'is-error': invalid }]"
    @focusout="onFocusOut" @keydown="onKeyDown">
    <label v-if="props.label" :id="`${state.selectId.value}-label`" :for="state.selectId.value" class="locus-selectbox-label">{{ props.label }}</label>
    <slot name="trigger" :display-text="displayText" :has-selection="hasSelection" :is-open="state.isOpen.value" :toggle="state.toggleDropdown">
      <div ref="frameEl" class="locus-selectbox-trigger">
        <button v-bind="attrs" :id="state.selectId.value" ref="triggerEl" class="locus-selectbox-hitbox" :class="{ 'locus-alternative-select-trigger': alternative, 'has-clear': alternative && props.clearable && hasSelection }"
          type="button" role="combobox" :disabled="props.disabled" :form="props.form" :aria-required="props.required || undefined"
          :aria-labelledby="attrs['aria-labelledby'] as string ?? (props.label ? `${state.selectId.value}-label` : undefined)"
          :aria-label="attrs['aria-label'] as string ?? (!props.label ? props.placeholder : undefined)"
          :aria-invalid="props.error ? 'true' : attrs['aria-invalid'] as 'true' | 'false' | 'grammar' | 'spelling' | undefined"
          :aria-expanded="state.isOpen.value" :aria-haspopup="props.cascade ? 'dialog' : 'listbox'"
          :aria-controls="state.isOpen.value ? state.listboxId.value : undefined"
          :aria-activedescendant="!props.cascade ? state.activeOptionId.value : undefined"
          @click="state.toggleDropdown">
          <template v-if="alternative"><span class="locus-selectbox-alternative-value"><slot name="selection" :option="state.selectedOptions.value[0]" :display-text="displayText" :has-selection="hasSelection">{{ displayText }}</slot></span><ChevronDown :size="16" class="locus-selectbox-alternative-chevron" aria-hidden="true" /></template>
          <span v-else class="locus-sr-only">{{ displayText }}</span>
        </button>
        <span v-if="!alternative && $slots['prefix-icon']" class="locus-selectbox-prefix"><slot name="prefix-icon" /></span>
        <div v-if="!alternative" class="locus-selectbox-value">
          <template v-if="props.multiple && state.selectedOptions.value.length">
            <div ref="tagsEl" class="selected-tags" role="list">
              <span v-for="(opt, index) in state.selectedOptions.value" :key="state.getOptionValue(opt)" class="selected-tag" role="listitem">
                <span v-if="$slots['tag-prefix']" class="tag-prefix"><slot name="tag-prefix" :option="opt" :remove="(e: Event) => state.removeOption(opt, e)" :disabled="props.disabled" :clearable="props.clearable" /></span>
                <slot name="tag" :option="opt" :remove="(e: Event) => state.removeOption(opt, e)" :disabled="props.disabled" :clearable="props.clearable">
                  <span class="tag-label">{{ state.getOptionLabel(opt) }}</span>
                </slot>
                <span v-if="$slots['tag-suffix']" class="tag-suffix"><slot name="tag-suffix" :option="opt" :remove="(e: Event) => state.removeOption(opt, e)" :disabled="props.disabled" :clearable="props.clearable" /></span>
                <span class="tag-overflow" :hidden="index !== tags.lastVisibleIndex.value || !overflowCount">{{ index === tags.lastVisibleIndex.value && overflowCount ? `+${overflowCount}` : '' }}</span>
                  <button v-if="!$slots.tag && props.clearable && !props.disabled" class="tag-remove" type="button"
                    :aria-label="props.removeAriaLabel ? props.removeAriaLabel(state.getOptionLabel(opt)) : `Удалить ${state.getOptionLabel(opt)}`"
                    @click="state.removeOption(opt, $event)"><X :size="12" aria-hidden="true" /></button>
              </span>
            </div>
          </template>
          <template v-else>
            <slot v-if="props.cascade && hasSelection" name="cascade-path" :path="cascade.selectedPath.value" :display-text="displayText">
              <span class="locus-selectbox-text">{{ displayText }}</span>
            </slot>
            <slot v-else name="selection" :option="state.selectedOptions.value[0]" :display-text="displayText" :has-selection="hasSelection">
              <span v-if="triggerIcon" class="locus-selectbox-trigger-icon">
                <component v-if="typeof triggerIcon !== 'string'" :is="triggerIcon as Component" :size="18" />
                <!-- Trusted developer-supplied SVG icons only; option labels remain text. -->
                <span v-else v-html="triggerIcon" />
              </span>
              <span class="locus-selectbox-text" :class="{ 'is-placeholder': !hasSelection }">{{ displayText }}</span>
            </slot>
          </template>
        </div>
        <div v-if="!alternative" class="locus-selectbox-icons">
          <slot name="clear-icon" :clear="clear" :has-selection="hasSelection" :disabled="props.disabled">
            <button v-if="props.clearable && hasSelection && !props.disabled" class="clear-btn" type="button" :aria-label="props.clearAriaLabel" @click="clear"><X :size="16" aria-hidden="true" /></button>
          </slot>
          <slot name="chevron-icon" :is-open="state.isOpen.value"><span class="chevron-icon" aria-hidden="true"><ChevronDown :size="18" /></span></slot>
        </div>
        <button v-else-if="props.clearable && hasSelection && !props.disabled" type="button" class="clear-btn locus-selectbox-alternative-clear" :aria-label="props.clearAriaLabel" @click="clear"><X :size="14" aria-hidden="true" /></button>
      </div>
    </slot>
    <select v-if="props.required" class="locus-sr-only" :name="props.name" :form="props.form" :multiple="props.multiple" required :disabled="props.disabled" tabindex="-1" aria-hidden="true" @invalid.prevent="triggerEl?.focus()">
      <option v-if="!props.multiple" value="" :selected="!state.hasSelection.value">{{ props.placeholder }}</option>
      <option v-for="value in state.selectedValues.value" :key="value" :value="value" selected>{{ value }}</option>
    </select>
    <template v-else><input v-for="value in state.selectedValues.value" :key="value" type="hidden" :name="props.name" :form="props.form" :value="value" :disabled="props.disabled" /></template>
    <Transition name="locus-selectbox-popup">
      <div v-if="state.isOpen.value" ref="popupEl" class="locus-selectbox-dropdown" :class="[`locus-selectbox-dropdown--${popup.placement.value}`, { 'locus-alternative-select-content': alternative }]" :style="popup.style.value">
        <div v-if="props.cascade" :id="state.listboxId.value" class="cascade-panel" role="dialog" :aria-label="props.listAriaLabel" tabindex="-1">
          <SelectCascadePanel :options="props.cascadeOptions" :expanded-path="cascade.expandedPath.value"
            :selected-value="Array.isArray(props.modelValue) ? null : props.modelValue" :select-any-level="props.cascadeConfig.selectAnyLevel ?? false"
            :back-text="props.cascadeBackText" :select-text="props.cascadeSelectText" :empty-text="props.noOptionsText" :root-label="props.listAriaLabel"
            @toggle="selectCascade" @expand="cascade.expandOption" @collapse="cascade.collapseToDepth">
            <template v-if="$slots['cascade-option']" #cascade-option="scope"><slot name="cascade-option" v-bind="scope" /></template>
          </SelectCascadePanel>
        </div>
        <template v-else>
          <div v-if="props.searchable" class="dropdown-search" role="search">
            <slot name="search-input" :search-query="state.searchQuery.value" :update-search="(value: string) => state.searchQuery.value = value">
              <Search :size="16" class="search-icon" aria-hidden="true" />
              <input ref="searchInputEl" v-model="state.searchQuery.value" type="text" class="search-input"
                :placeholder="props.searchPlaceholder" :aria-label="props.searchPlaceholder" :aria-controls="state.listboxId.value"
                :aria-activedescendant="state.activeOptionId.value" aria-autocomplete="list" autocomplete="off" />
            </slot>
          </div>
          <slot name="header" />
          <ul :id="state.listboxId.value" ref="optionsListEl" class="dropdown-options" :class="{ 'is-virtual': state.virtualEnabled.value, 'has-groups': !!props.groups?.length, 'locus-alternative-select-viewport': alternative }"
            role="listbox" :tabindex="alternative ? -1 : undefined" :aria-activedescendant="alternative ? visibleActiveOptionId : undefined"
            :aria-multiselectable="props.multiple" :aria-label="props.listAriaLabel" :aria-busy="state.isLoading.value || state.isLoadingMore.value">
            <SelectOption v-if="props.nullable && !props.multiple && !state.searchQuery.value" data-empty-option :label="props.placeholder" :is-selected="!hasSelection" :is-highlighted="state.highlightedIndex.value < 0" :tabindex="alternative ? -1 : undefined" @select="emptySelection" @mouseenter="state.highlightedIndex.value = -1" />
            <li v-if="state.isLoading.value" class="dropdown-loading" role="status" aria-live="polite"><slot name="loading"><LoaderCircle :size="18" class="spinner" aria-hidden="true" />{{ props.loadingText }}</slot></li>
            <template v-else-if="state.filteredOptions.value.length">
              <li v-if="state.virtualEnabled.value" role="presentation" :style="{ height: `${state.virtualScrollData.value.offsetY}px` }" aria-hidden="true" />
              <SelectGroup v-for="(section, sectionIndex) in optionSections" :key="sectionIndex" :label="section.label" :icon="section.icon">
                <template v-if="$slots['group-label']" #label="scope"><slot name="group-label" :group="scope" /></template>
                <SelectOption v-for="(opt, idx) in section.options" :id="`${state.selectId.value}-option-${section.startIndex + idx}`" :key="state.getOptionValue(opt)"
                  v-memo="[opt, section.startIndex + idx, state.isSelected(opt), section.startIndex + idx === state.highlightedIndex.value, state.itemHeight.value, props.multiple, alternative, state.getOptionIcon(opt), $slots.option, $slots['option-prefix'], $slots['option-suffix']]"
                  :class="{ 'locus-alternative-select-item': alternative }"
                  :data-option-index="section.startIndex + idx" :tabindex="alternative ? -1 : undefined"
                  :label="state.getOptionLabel(opt)" :icon="state.getOptionIcon(opt)" :is-selected="state.isSelected(opt)"
                  :is-highlighted="section.startIndex + idx === state.highlightedIndex.value" :is-disabled="!!opt.disabled" :is-multiple="props.multiple"
                  :aria-posinset="section.startIndex + idx + 1" :aria-setsize="state.hasMoreData.value ? -1 : state.filteredOptions.value.length"
                  :style="state.virtualEnabled.value ? { height: `${state.itemHeight.value}px`, minHeight: 0 } : undefined"
                  @select="state.selectOption(opt)" @mouseenter="state.highlightedIndex.value = section.startIndex + idx">
                  <template v-if="$slots['option-prefix']" #prefix="scope"><slot name="option-prefix" :option="opt" :is-selected="scope.isSelected" :is-highlighted="scope.isHighlighted" :is-multiple="scope.isMultiple" :index="section.startIndex + idx" /></template>
                  <template v-if="$slots['option-suffix']" #suffix="scope"><slot name="option-suffix" :option="opt" :is-selected="scope.isSelected" :is-highlighted="scope.isHighlighted" :is-multiple="scope.isMultiple" :index="section.startIndex + idx" /></template>
                  <template v-if="$slots.option" #default="scope"><slot name="option" :option="opt" :is-selected="scope.isSelected"
                    :is-highlighted="scope.isHighlighted" :is-multiple="scope.isMultiple" :index="section.startIndex + idx" /></template>
                </SelectOption>
              </SelectGroup>
              <li v-if="state.virtualEnabled.value" role="presentation" :style="{ height: `${state.virtualScrollData.value.totalHeight - state.virtualScrollData.value.offsetY - state.virtualScrollData.value.visibleOptions.length * state.itemHeight.value}px` }" aria-hidden="true" />
            </template>
            <li v-else-if="!state.loadError.value" class="dropdown-empty" role="status" aria-live="polite">
              <template v-if="state.hasMoreData.value">{{ props.scrollToLoadText }}</template>
              <slot v-else :name="state.searchQuery.value ? 'no-results' : 'no-options'" :search-query="state.searchQuery.value"><slot name="empty" :search-query="state.searchQuery.value">{{ state.searchQuery.value ? props.noResultsText : props.noOptionsText }}</slot></slot>
            </li>
          </ul>
          <div v-if="state.isLoadingMore.value" class="dropdown-loading" role="status" aria-live="polite"><slot name="loading-more"><LoaderCircle :size="18" class="spinner" aria-hidden="true" />{{ props.loadingText }}</slot></div>
          <div v-if="state.loadError.value" class="dropdown-error" role="alert">{{ props.loadErrorText }}<button type="button" class="dropdown-action" @click="retry">{{ props.retryText }}</button></div>
          <div v-if="props.showSelectAll && props.multiple && state.filteredOptions.value.some(option => !option.disabled) && !props.searchAsync" class="select-all-footer">
            <button class="select-all locus-badge locus-badge--tone locus-tone--accent" type="button" :aria-pressed="state.allSelected.value" @click="state.selectAll">
              <slot name="select-all" :all-selected="state.allSelected.value" :select-all-text="props.selectAllText">{{ props.selectAllText }}</slot>
            </button>
          </div>
          <slot name="footer" />
        </template>
      </div>
    </Transition>
  </div>
</template>
