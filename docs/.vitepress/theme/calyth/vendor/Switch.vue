<script setup lang="ts">
import { nextTick, useTemplateRef } from 'vue'
import { useFormReset } from './useFormReset'
const model = defineModel<boolean>({ default: false })
const { label, disabled = false, name, form } = defineProps<{ label: string; disabled?: boolean; name?: string; form?: string }>()
const input = useTemplateRef<HTMLInputElement>('input')
const initial = model.value
function reconcile() { void nextTick(() => { if (input.value) input.value.checked = model.value }) }
useFormReset(input, () => {
  model.value = initial
  if (input.value) input.value.checked = initial
  void nextTick(() => { if (input.value) input.value.checked = model.value })
}, () => form)
</script>

<template>
  <label class="locus-switch">
    <input ref="input" v-model="model" type="checkbox" role="switch" class="locus-switch__input" :disabled="disabled" :name="name" :form="form" @change="reconcile" />
    <span>{{ label }}</span>
  </label>
</template>
