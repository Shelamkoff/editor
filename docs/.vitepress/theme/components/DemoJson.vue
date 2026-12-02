<script setup lang="ts">
import { computed, shallowRef } from 'vue'
import type { EditorOutputData } from '../../../../shared/documentTypes.js'

const props = defineProps<{ document: EditorOutputData | null, lang: string, dark: boolean }>()
const open = shallowRef(false)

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
  <div class="ld-output" :class="{ 'ld-output--dark': dark }">
    <button type="button" class="ld-output__toggle" :aria-expanded="open" @click="open = !open">
      <svg xmlns="http://www.w3.org/2000/svg" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" :class="{ 'ld-output__chevron--open': open }" aria-hidden="true"><polyline points="9 18 15 12 9 6"/></svg>
      {{ lang === 'ru' ? 'JSON на выходе' : 'Output JSON' }}
    </button>
    <pre v-if="open" class="ld-output__pre"><code><template v-for="token in tokens" :key="token.offset"><span v-if="token.kind" :class="`ld-json-${token.kind}`">{{ token.text }}</span><template v-else>{{ token.text }}</template></template></code></pre>
  </div>
</template>

<style scoped>
.ld-output { margin-top: 16px; }
.ld-output__toggle {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 8px 0;
  font-size: 13px;
  font-weight: 500;
  color: var(--vp-c-text-3);
  cursor: pointer;
  border: none;
  background: none;
  font-family: inherit;
  transition: color 0.15s;
}
.ld-output__toggle:hover { color: var(--vp-c-text-2); }
.ld-output__toggle:focus-visible { outline: 2px solid var(--rector-focus); outline-offset: 2px; }
.ld-output__toggle svg { transition: transform 0.2s; }
.ld-output__chevron--open { transform: rotate(90deg); }

.ld-json-key { color: #1c5fb8; }
.ld-json-str { color: #1f7a3a; }
.ld-json-num { color: #a94d08; }
.ld-json-bool { color: #6c1fb8; }
.ld-json-null { color: #626978; }
.ld-output--dark .ld-json-key { color: var(--vp-c-brand-1); }
.ld-output--dark .ld-json-str { color: var(--vp-c-green-1); }
.ld-output--dark .ld-json-num { color: var(--vp-c-warning-1); }
.ld-output--dark .ld-json-bool { color: var(--vp-c-text-1); }
.ld-output--dark .ld-json-null { color: var(--vp-c-text-2); }

.ld-output__pre {
  margin-top: 8px;
  padding: 16px 20px;
  background: var(--vp-c-bg-soft);
  border: 1px solid var(--vp-c-divider);
  border-radius: 10px;
  font-family: var(--vp-font-family-mono);
  font-size: 12px;
  line-height: 1.6;
  color: var(--vp-c-text-1);
  overflow-x: auto;
  white-space: pre;
  max-height: 400px;
  overflow-y: auto;
}
</style>
