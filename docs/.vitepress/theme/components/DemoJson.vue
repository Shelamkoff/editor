<script setup lang="ts">
import { computed, shallowRef, useId } from 'vue'
import { IconChevronDown } from '@tabler/icons-vue'
import type { EditorOutputData } from '@shelamkoff/rector-model/types'

const props = defineProps<{ document: EditorOutputData | null, lang: string }>()
const open = shallowRef(false)
const panelId = `locus-disclosure-${useId()}`
const label = computed(() => props.lang === 'ru' ? 'JSON на выходе' : 'Output JSON')

type Token = { offset: number, text: string, kind?: 'key' | 'str' | 'num' | 'bool' | 'null' }
const tokens = computed(() => {
  const parts: Token[] = []
  if (!open.value || !props.document) return parts

  const json = JSON.stringify(props.document, null, 2)
  const values = /"(?:\\.|[^"\\])*"|-?\d+(?:\.\d+)?(?:e[+-]?\d+)?|true|false|null/gi
  let offset = 0
  for (const match of json.matchAll(values)) {
    const text = match[0]
    const start = match.index
    if (start > offset) parts.push({ offset, text: json.slice(offset, start) })
    offset = start + text.length
    let kind: Token['kind'] = 'num'
    if (text.startsWith('"')) kind = json[offset] === ':' ? 'key' : 'str'
    else if (text === 'null') kind = 'null'
    else if (text === 'true' || text === 'false') kind = 'bool'
    parts.push({ offset: start, text, kind })
  }
  if (offset < json.length) parts.push({ offset, text: json.slice(offset) })
  return parts
})
</script>

<template>
  <div class="ld-output locus-collapsible" :data-open="open || undefined" data-animate>
    <h2 class="locus-disclosure__heading">
      <button
        type="button"
        class="ld-output__toggle locus-disclosure__trigger"
        :aria-expanded="open"
        :aria-controls="panelId"
        @click="open = !open"
      >
        <span>{{ label }}</span>
        <span class="locus-disclosure__indicator-frame" aria-hidden="true">
          <IconChevronDown class="locus-disclosure__indicator locus-disclosure__chevron" :size="16" />
        </span>
      </button>
    </h2>
    <div :id="panelId" class="locus-disclosure__panel" :inert="!open" :aria-hidden="!open || undefined">
      <div class="locus-disclosure__clip">
        <div class="locus-disclosure__content">
          <pre v-if="open" class="ld-output__pre" tabindex="0" :aria-label="label"><code><template v-for="token in tokens" :key="token.offset"><span v-if="token.kind" :class="`ld-json-${token.kind}`">{{ token.text }}</span><template v-else>{{ token.text }}</template></template></code></pre>
        </div>
      </div>
    </div>
  </div>
</template>

<style scoped>
.ld-output {
  margin-block-start: var(--cy-space-4);
  background: var(--cy-color-bg-surface-inset);
}
.ld-output :deep(.locus-disclosure__content) { padding: 0; }
.ld-json-key { color: var(--cy-color-accent-text); }
.ld-json-str { color: var(--cy-color-feedback-success); }
.ld-json-num { color: var(--cy-color-feedback-warning); }
.ld-json-null { color: var(--cy-color-text-secondary); }

.ld-output__pre {
  margin: 0;
  padding: var(--cy-space-4);
  font: var(--cy-font-size-xs)/var(--cy-font-leading-relaxed) var(--cy-font-family-mono);
  color: var(--cy-color-text-primary);
  overflow: auto;
  white-space: pre-wrap;
  overflow-wrap: anywhere;
  max-block-size: 25rem;
}

.ld-output__pre:focus-visible {
  outline: 2px solid var(--cy-color-focus);
  outline-offset: -2px;
}
</style>
