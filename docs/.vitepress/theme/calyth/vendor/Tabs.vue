<script setup lang="ts">
import { computed, useId, useTemplateRef } from 'vue'
import type { TabsProps, TabItem } from './tabs/types'
import { useActiveIndicator } from './useActiveIndicator'
import { useContentMotion } from './useContentMotion'

const props = withDefaults(defineProps<TabsProps>(), { variant: 'underline', fullWidth: false, animateContent: true })
const model = defineModel<string>({ required: true })
defineSlots<{ default(props: { value: string }): unknown; tab?(props: { item: TabItem; selected: boolean }): unknown; 'after-list'?(): unknown }>()
const id = `tabs-${useId()}`
const root = useTemplateRef<HTMLElement>('root')
const buttons = useTemplateRef<HTMLButtonElement[]>('buttons')
const activeIndex = computed(() => props.items.findIndex(item => item.value === model.value))
const content = useTemplateRef<HTMLElement>('content')
const { animating } = useContentMotion(content, model, activeIndex, () => props.animateContent)
const tabStop = computed(() => activeIndex.value >= 0 && !props.items[activeIndex.value]?.disabled ? activeIndex.value : props.items.findIndex(item => !item.disabled))
const buttonFor = (value: string) => buttons.value?.find(button => button.dataset.value === value) ?? null
const revision = computed(() => JSON.stringify([props.items.map(item => [item.value, item.label, item.disabled]), props.variant, props.size, props.fullWidth]))
const { position } = useActiveIndicator(root, () => buttonFor(model.value), revision)
const indicatorStyle = computed(() => position.value ? { '--cy-tabs-x': `${position.value.x}px`, '--cy-tabs-y': `${position.value.y}px`, '--cy-tabs-width': `${position.value.width}px`, '--cy-tabs-height-rect': `${position.value.height}px` } : undefined)
function onKeydown(event: KeyboardEvent, current: string) {
  if (!['ArrowRight', 'ArrowLeft', 'Home', 'End'].includes(event.key)) return
  event.preventDefault()
  const enabled = props.items.filter(item => !item.disabled)
  if (!enabled.length) return
  const index = enabled.findIndex(item => item.value === current)
  const next = event.key === 'Home' ? enabled[0] : event.key === 'End' ? enabled.at(-1) : enabled[(index + (event.key === 'ArrowRight' ? 1 : -1) + enabled.length) % enabled.length]
  if (!next) return
  model.value = next.value
  buttonFor(next.value)?.focus()
}
</script>

<template>
  <div class="tabs-root" :class="props.size && `locus-tabs-size--${props.size}`" :data-full-width="props.fullWidth || undefined">
    <div class="locus-tabs-scroll"><div ref="root" class="locus-tabs" role="tablist" :aria-label="props.label" :data-variant="props.variant">
      <span v-show="position" class="locus-tabs__indicator" :data-disabled="props.items[activeIndex]?.disabled || undefined" :style="indicatorStyle" aria-hidden="true"></span>
      <button v-for="(item, index) in props.items" :id="`${id}-tab-${index}`" :key="item.value" ref="buttons" type="button" class="locus-tab" role="tab" :data-value="item.value" :aria-selected="model === item.value" :aria-controls="`${id}-panel`" :tabindex="index === tabStop ? 0 : -1" :disabled="item.disabled" @click="model = item.value" @keydown="onKeydown($event, item.value)"><slot name="tab" :item="item" :selected="model === item.value"><component :is="item.icon" v-if="item.icon" :size="16" aria-hidden="true" />{{ item.label }}</slot></button>
    </div></div>
    <slot name="after-list" />
    <div v-if="activeIndex >= 0" :id="`${id}-panel`" class="locus-tabpanel" :data-animating="animating || undefined" role="tabpanel" :aria-labelledby="`${id}-tab-${activeIndex}`" tabindex="0"><div ref="content" class="locus-tabs__content"><slot :value="model" /></div></div>
  </div>
</template>
