import type { Component } from 'vue'
import type { Appearance, FieldSize } from '../types'

// ============================================
// Value types
// ============================================

export type SelectValue = string | number

export type ModelValue = SelectValue | SelectValue[] | null

// ============================================
// Icon: Vue component or raw SVG string
// ============================================

export type SelectIcon = Component | string

// ============================================
// Option
// ============================================

export interface SelectOptionItem<T = Record<string, unknown>> {
  disabled?: boolean
  raw: T
  [key: string]: unknown
}

/** Internal option type with group metadata attached during flattenGroups */
export type NormalizedOption<T = Record<string, unknown>> = SelectOptionItem<T> & {
  __group?: string
  __groupIcon?: SelectIcon
}

// ============================================
// Group
// ============================================

export interface SelectGroupDef {
  label: string
  icon?: SelectIcon
  options: Record<string, unknown>[]
}

// ============================================
// Cascade
// ============================================

export interface CascadeOptionDef {
  label: string
  value: SelectValue
  icon?: SelectIcon
  disabled?: boolean
  children?: CascadeOptionDef[]
  [key: string]: unknown
}

export type CascadePathDisplay = 'auto' | 'full' | 'last'

export interface CascadeConfig {
  /** Allow selecting non-leaf nodes */
  selectAnyLevel?: boolean
  /** Path display mode in trigger: 'auto' (full if fits, else last), 'full', 'last' */
  pathDisplay?: CascadePathDisplay
  /** Separator string between path segments */
  pathSeparator?: string
}

export const CASCADE_DEFAULTS: Required<CascadeConfig> = {
  selectAnyLevel: false,
  pathDisplay: 'auto',
  pathSeparator: ' → ',
}

// ============================================
// Async support
// ============================================

export interface SelectLoadContext {
  /** Aborted on query/source changes, close, disable or unmount. */
  signal: AbortSignal
}

export interface AsyncResult<T> {
  data: T[] | null
  next?: AsyncOptionsFn<T> | null
}

export type AsyncOptionsFn<T> = (context?: SelectLoadContext) => Promise<AsyncResult<T>>
export type OptionsSource<T> = T[] | AsyncOptionsFn<T>

export type SyncSearchFn<T = Record<string, unknown>> = (
  query: string,
  options: SelectOptionItem<T>[],
) => SelectOptionItem<T>[]

export type AsyncSearchFn<T = Record<string, unknown>> = (
  query: string,
  context?: SelectLoadContext,
) => Promise<AsyncResult<T>>

// ============================================
// Props
// ============================================

export interface SelectProps<T = Record<string, unknown>> {
  variant?: 'default' | 'alternative'
  required?: boolean
  nullable?: boolean
  alignItemWithTrigger?: boolean
  dir?: 'ltr' | 'rtl'
  modelValue?: ModelValue
  options?: OptionsSource<T>
  /** Labels/metadata for initial selected IDs absent from the current page. */
  selectedOptions?: T[]
  groups?: SelectGroupDef[]
  labelKey?: string
  valueKey?: string
  iconKey?: string
  disabledKey?: string
  /** Search textbox in the default view. Alternative always uses keyboard typeahead. */
  searchable?: boolean
  search?: SyncSearchFn<T>
  searchAsync?: AsyncSearchFn<T>
  searchAsyncAlways?: boolean
  placeholder?: string
  multiple?: boolean
  cascade?: boolean
  cascadeOptions?: CascadeOptionDef[]
  cascadeConfig?: CascadeConfig
  cascadeBackText?: string
  cascadeSelectText?: string
  clearable?: boolean
  disabled?: boolean
  error?: boolean
  size?: FieldSize
  appearance?: Appearance
  name?: string
  form?: string
  noOptionsText?: string
  noResultsText?: string
  selectAllText?: string
  showSelectAll?: boolean
  loadingText?: string
  loadErrorText?: string
  retryText?: string
  scrollToLoadText?: string
  closeOnSelect?: boolean
  debounceMs?: number
  label?: string
  id?: string
  virtual?: boolean
  virtualItemHeight?: number
  virtualBuffer?: number
  /** Format function for multiple selection display text. Default: count => `${count} выбрано` */
  multipleText?: (count: number) => string
  /** Placeholder for search input inside dropdown */
  searchPlaceholder?: string
  /** Aria-label for the clear button */
  clearAriaLabel?: string
  /** Aria-label for the options listbox */
  listAriaLabel?: string
  /** Aria-label template for tag remove button. Receives option label. */
  removeAriaLabel?: (label: string) => string
  /** Max visible tag rows. Hidden values are counted inside the last visible tag. */
  maxTagRows?: number
  /** Allow deselecting the selected option (single mode). Default: true. */
  toggleSelect?: boolean
}

// ============================================
// Emits (reference — each component defines its own emit shape)
// ============================================

// 'update:modelValue' | 'change' | 'search' | 'open' | 'close'

// ============================================
// Slot scope types
// ============================================

export interface OptionSlotScope<T = Record<string, unknown>> {
  option: SelectOptionItem<T>
  isSelected: boolean
  isHighlighted: boolean
  index: number
}

export interface TagSlotScope<T = Record<string, unknown>> {
  option: SelectOptionItem<T>
  remove: (e: Event) => void
  disabled: boolean
  clearable: boolean
}

export interface SelectionSlotScope<T = Record<string, unknown>> {
  option: SelectOptionItem<T> | undefined
  displayText: string
  hasSelection: boolean
}

export interface GroupLabelSlotScope {
  group: SelectGroupDef
}

export interface CascadeOptionSlotScope {
  option: CascadeOptionDef
  isActive: boolean
  isExpanded: boolean
  hasChildren: boolean
  depth: number
}

export interface CascadePathSlotScope {
  path: CascadeOptionDef[]
  displayText: string
}

export interface EmptySlotScope {
  searchQuery: string
}

export interface SelectSlots<T = Record<string, unknown>> {
  'tag-prefix'(props: TagSlotScope<T>): unknown
  'tag-suffix'(props: TagSlotScope<T>): unknown
  'option-prefix'(props: OptionSlotScope<T> & { isMultiple: boolean }): unknown
  'option-suffix'(props: OptionSlotScope<T> & { isMultiple: boolean }): unknown
  trigger(props: { displayText: string; hasSelection: boolean; isOpen: boolean; toggle: () => Promise<void> }): unknown
  selection(props: SelectionSlotScope<T>): unknown
  tag(props: TagSlotScope<T>): unknown
  option(props: OptionSlotScope<T> & { isMultiple: boolean }): unknown
  'prefix-icon'(): unknown
  'clear-icon'(props: { clear: (event?: Event) => void; hasSelection: boolean; disabled: boolean }): unknown
  'chevron-icon'(props: { isOpen: boolean }): unknown
  'cascade-option'(props: CascadeOptionSlotScope): unknown
  'cascade-path'(props: CascadePathSlotScope): unknown
  'group-label'(props: { group: { label: string; icon?: SelectIcon } }): unknown
  'select-all'(props: { allSelected: boolean; selectAllText: string }): unknown
  'search-input'(props: { searchQuery: string; updateSearch: (value: string) => void }): unknown
  'no-options'(props: EmptySlotScope): unknown
  'no-results'(props: EmptySlotScope): unknown
  empty(props: EmptySlotScope): unknown
  loading(): unknown
  'loading-more'(): unknown
  header(): unknown
  footer(): unknown
}
