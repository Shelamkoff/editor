<script setup lang="ts">
import { IconCheck as Check } from '@tabler/icons-vue'
import { computed, type Component } from 'vue'
import type { SelectIcon } from './types'

const {
  label,
  icon,
  isSelected = false,
  isHighlighted = false,
  isDisabled = false,
  isMultiple = false,
} = defineProps<{
  label: string
  icon?: SelectIcon
  isSelected?: boolean
  isHighlighted?: boolean
  isDisabled?: boolean
  isMultiple?: boolean
}>()

const emit = defineEmits<{
  select: []
  mouseenter: []
}>()

const iconIsComponent = computed(() => {
  return icon !== undefined && icon !== null && typeof icon !== 'string'
})
</script>

<template>
  <li
    class="locus-selectbox-option"
    :class="{
      'is-selected': isSelected,
      'is-disabled': isDisabled,
      'is-highlighted': isHighlighted,
      'is-multiple': isMultiple,
    }"
    role="option"
    :aria-selected="isSelected"
    :aria-disabled="isDisabled"
    :data-highlighted="isHighlighted ? '' : undefined"
    @pointerdown.prevent
    @click="emit('select')"
    @pointermove="!isDisabled && $event.pointerType !== 'touch' && emit('mouseenter')"
  >
    <span v-if="$slots.prefix" class="option-prefix"><slot name="prefix" :is-selected="isSelected" :is-highlighted="isHighlighted" :is-multiple="isMultiple" /></span>
    <slot
      :label="label"
      :icon="icon"
      :is-selected="isSelected"
      :is-highlighted="isHighlighted"
      :is-disabled="isDisabled"
      :is-multiple="isMultiple"
    >
      <!-- Icon -->
      <span v-if="icon" class="option-icon">
        <component v-if="iconIsComponent" :is="icon as Component" :size="20" />
        <!-- v-html is safe: icon content is developer-provided, not user input -->
        <!-- eslint-disable-next-line vue/no-v-html -->
        <span v-else class="option-icon-svg" v-html="icon" />
      </span>

      <!-- Label -->
      <span class="option-label">{{ label }}</span>

    </slot>
    <span v-if="$slots.suffix" class="option-suffix"><slot name="suffix" :is-selected="isSelected" :is-highlighted="isHighlighted" :is-multiple="isMultiple" /></span>
    <span v-if="isSelected" class="option-check" aria-hidden="true"><Check :size="18" /></span>
  </li>
</template>
