<script setup lang="ts">
import { IconCheck as Check, IconChevronLeft as ChevronLeft, IconChevronRight as ChevronRight } from '@tabler/icons-vue'
import { computed, nextTick, shallowRef, useTemplateRef, type Component } from 'vue'
import type { CascadeOptionDef, SelectValue } from './types'

const {
  options, expandedPath, selectedValue, selectAnyLevel,
  backText = 'Назад', selectText = 'Выбрать', emptyText = 'Нет опций', rootLabel = 'Список опций',
} = defineProps<{
  options: CascadeOptionDef[]
  expandedPath: SelectValue[]
  selectedValue: SelectValue | null
  selectAnyLevel: boolean
  backText?: string
  selectText?: string
  emptyText?: string
  rootLabel?: string
}>()
const emit = defineEmits<{
  toggle: [option: CascadeOptionDef, depth: number]
  expand: [option: CascadeOptionDef, depth: number]
  collapse: [depth: number]
}>()
defineSlots<{
  'cascade-option'(props: {
    option: CascadeOptionDef; isActive: boolean; isExpanded: boolean; hasChildren: boolean; depth: number
  }): unknown
}>()
const panel = useTemplateRef<HTMLElement>('panel')
const direction = shallowRef<'forward' | 'back' | null>(null)
const view = computed(() => {
  let items = options
  const trail: CascadeOptionDef[] = []
  for (const value of expandedPath) {
    const parent = items.find(option => option.value === value)
    if (!parent || parent.disabled || !parent.children?.length) break
    trail.push(parent)
    items = parent.children
  }
  return { items, trail, depth: trail.length }
})
const parent = computed(() => view.value.trail.at(-1))
const levelKey = computed(() => JSON.stringify(view.value.trail.map(option => option.value)))
const hasChildren = (option: CascadeOptionDef) => !!option.children?.length
const isSelected = (option: CascadeOptionDef) => selectedValue === option.value
function focusItem(value?: SelectValue): void {
  const items = [...panel.value?.querySelectorAll<HTMLButtonElement>('[data-cascade-option]:not(:disabled)') ?? []]
  const target = value === undefined ? undefined : items.find(button =>
    view.value.items[Number(button.dataset.cascadeIndex)]?.value === value)
  const destination = target ?? items[0] ?? panel.value?.querySelector<HTMLButtonElement>('.cascade-back')
  destination?.focus()
}
async function enter(option: CascadeOptionDef): Promise<void> {
  if (option.disabled || !hasChildren(option)) return
  direction.value = 'forward'
  emit('expand', option, view.value.depth)
  await nextTick()
  focusItem()
}
async function back(): Promise<void> {
  const previous = parent.value
  if (!previous) return
  direction.value = 'back'
  emit('collapse', view.value.depth - 1)
  await nextTick()
  focusItem(previous.value)
}
function choose(option: CascadeOptionDef): void {
  if (option.disabled) return
  if (hasChildren(option)) void enter(option)
  else emit('toggle', option, view.value.depth)
}
function handleKeyDown(event: KeyboardEvent): void {
  if (event.isComposing || event.keyCode === 229 || !['ArrowDown', 'ArrowUp', 'ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return
  const button = event.target
  if (!(button instanceof HTMLButtonElement)) return
  event.preventDefault()
  event.stopPropagation()
  if (event.key === 'ArrowLeft') { void back(); return }
  if (event.key === 'ArrowRight') {
    const option = view.value.items[Number(button.dataset.cascadeIndex)]
    if (option) void enter(option)
    return
  }
  const items = [...panel.value?.querySelectorAll<HTMLButtonElement>('[data-cascade-option]:not(:disabled)') ?? []]
  const index = items.indexOf(button)
  const target = event.key === 'Home' ? 0 : event.key === 'End' ? items.length - 1
    : event.key === 'ArrowDown' ? index + 1 : index < 0 ? items.length - 1 : index - 1
  items[Math.max(0, Math.min(items.length - 1, target))]?.focus()
}
</script>

<template>
  <div ref="panel" class="cascade-drill" @keydown="handleKeyDown">
    <span class="locus-sr-only" role="status" aria-live="polite">{{ parent?.label ?? rootLabel }}</span>
    <div :key="levelKey" class="cascade-level" :class="direction && 'cascade-level--' + direction">
      <div v-if="parent" class="cascade-header">
        <button class="cascade-back" type="button" :aria-label="backText" @click="back">
          <ChevronLeft :size="16" aria-hidden="true" /><span>{{ parent.label }}</span>
        </button>
        <button v-if="selectAnyLevel" class="cascade-select-current" type="button"
          :aria-label="selectText + ' ' + parent.label" :aria-pressed="isSelected(parent)"
          @click="emit('toggle', parent, view.depth - 1)">{{ selectText }}</button>
      </div>
      <ul class="cascade-menu" :aria-label="parent?.label ?? rootLabel">
        <li v-for="(option, index) in view.items" :key="option.value" class="cascade-item"
          :class="{ 'is-active': isSelected(option), 'is-disabled': option.disabled }">
          <button class="cascade-item-content" data-cascade-option :data-cascade-index="index" type="button"
            :disabled="option.disabled" :aria-label="hasChildren(option) ? 'Открыть ' + option.label : undefined"
            :aria-pressed="!hasChildren(option) ? isSelected(option) : undefined" @click="choose(option)">
            <slot name="cascade-option" :option="option" :is-active="isSelected(option)" :is-expanded="false"
              :has-children="hasChildren(option)" :depth="view.depth">
              <span v-if="option.icon" class="cascade-item-icon">
                <component v-if="typeof option.icon !== 'string'" :is="option.icon as Component" :size="18" />
                <!-- Trusted developer-supplied SVG icons only; labels stay text. -->
                <span v-else v-html="option.icon" />
              </span>
              <span class="cascade-item-text">{{ option.label }}</span>
              <ChevronRight v-if="hasChildren(option)" :size="16" aria-hidden="true" />
              <Check v-else-if="isSelected(option)" :size="16" aria-hidden="true" />
            </slot>
          </button>
        </li>
        <li v-if="!view.items.length" class="dropdown-empty">{{ emptyText }}</li>
      </ul>
    </div>
  </div>
</template>
