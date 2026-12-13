<script setup lang="ts">
import { computed, shallowRef, useTemplateRef } from 'vue'
import { IconCheck, IconChevronDown, IconCopy } from '@tabler/icons-vue'
import {
  allPackages, defaultPackages, extensions, installationCommand, modules, requiredModules, resolveSelection,
} from '../packages.mjs'

const props = defineProps<{ lang: string }>()
const lang = computed(() => props.lang === 'ru' ? 'ru' : 'en')
const labels = {
  en: {
    title: 'Installation',
    intro: 'Choose the packages you need and copy the command. Required dependencies are included automatically.',
    modules: 'Modules',
    extensions: 'Plugins and renderers',
    feature: 'Feature',
    plugin: 'Plugin',
    renderer: 'Renderer',
    all: 'Select all',
    clear: 'Clear',
    command: 'Install command',
    placeholder: 'Choose a package to get started',
    copy: 'Copy install command',
    copied: 'Command copied.',
    manualCopy: 'Command selected. Copy it using your keyboard or menu.',
    required: 'Required by your selection',
  },
  ru: {
    title: 'Установка',
    intro: 'Выберите нужные пакеты и скопируйте команду. Обязательные зависимости добавятся автоматически.',
    modules: 'Модули',
    extensions: 'Плагины и рендереры',
    feature: 'Возможность',
    plugin: 'Плагин',
    renderer: 'Рендерер',
    all: 'Выбрать всё',
    clear: 'Очистить',
    command: 'Команда установки',
    placeholder: 'Выберите хотя бы один пакет',
    copy: 'Скопировать команду установки',
    copied: 'Команда скопирована.',
    manualCopy: 'Команда выделена. Скопируйте её через клавиатуру или меню.',
    required: 'Требуется для выбранных расширений',
  },
}
const text = computed(() => labels[lang.value])

const selected = shallowRef(new Set(defaultPackages))
const required = computed(() => requiredModules(selected.value))
const included = computed(() => new Set(resolveSelection(selected.value)))
const command = computed(() => installationCommand(selected.value))
const output = useTemplateRef<HTMLElement>('command')
const copyState = shallowRef<'copied' | 'selected' | null>(null)
let copyAttempt = 0

function applySelection(names: Iterable<string>) {
  copyAttempt++
  selected.value = new Set(names)
  copyState.value = null
}

function toggle(name: string) {
  const next = new Set(selected.value)
  if (next.has(name)) next.delete(name)
  else next.add(name)
  applySelection(next)
}

async function copyCommand() {
  const value = command.value
  if (!value) return
  const attempt = ++copyAttempt

  try {
    await navigator.clipboard.writeText(value)
    if (copyAttempt === attempt) copyState.value = 'copied'
  } catch {
    if (copyAttempt !== attempt) return
    const code = output.value
    if (!code) return
    code.focus()
    const range = document.createRange()
    range.selectNodeContents(code)
    const selection = window.getSelection()
    selection?.removeAllRanges()
    selection?.addRange(range)
    copyState.value = 'selected'
  }
}
</script>

<template>
  <section id="install" class="package-builder" aria-labelledby="install-title">
    <header class="package-builder__intro">
      <h2 id="install-title" class="package-builder__title">{{ text.title }}</h2>
      <p class="package-builder__hint">{{ text.intro }}</p>
    </header>

    <div class="package-builder__command" role="group" :aria-label="text.command">
      <code
        ref="command"
        class="package-builder__output"
        tabindex="0"
        translate="no"
      >{{ command || text.placeholder }}</code>
      <button
        type="button"
        class="package-builder__copy locus-button locus-button--ghost locus-button--icon locus-button--sm"
        :disabled="!command"
        :aria-label="text.copy"
        :title="text.copy"
        @click="copyCommand"
      >
        <IconCheck v-if="copyState === 'copied'" :size="16" aria-hidden="true" />
        <IconCopy v-else :size="16" aria-hidden="true" />
      </button>
    </div>
    <p class="package-builder__status" :class="{ 'visually-hidden': copyState !== 'selected' }" role="status">
      {{ copyState === 'copied' ? text.copied : copyState === 'selected' ? text.manualCopy : '' }}
    </p>

    <fieldset class="package-builder__modules">
      <legend class="package-builder__label">{{ text.modules }}</legend>
      <div class="package-builder__grid">
        <label
          v-for="item in modules"
          :key="item.name"
          class="package-builder__module locus-checkbox"
          data-variant="bounce"
          :title="required.has(item.name) ? text.required : undefined"
        >
          <span class="locus-checkbox__box">
            <input
              type="checkbox"
              class="package-builder__check locus-checkbox__input"
              :checked="included.has(item.name)"
              :disabled="required.has(item.name)"
              @change="toggle(item.name)"
            >
            <IconCheck class="locus-checkbox__mark locus-checkbox__tick" aria-hidden="true" />
            <span class="locus-checkbox__cover" aria-hidden="true"></span>
          </span>
          <span class="locus-checkbox__label">{{ item[lang] }}</span>
        </label>
      </div>
    </fieldset>

    <div class="package-builder__actions">
      <button type="button" class="locus-button locus-button--secondary locus-button--sm" @click="applySelection(allPackages)">
        {{ text.all }}
      </button>
      <button type="button" class="locus-button locus-button--ghost locus-button--sm" :disabled="!selected.size" @click="applySelection([])">
        {{ text.clear }}
      </button>
    </div>

    <details class="package-builder__extensions">
      <summary class="package-builder__summary">
        <span>{{ text.extensions }}</span>
        <IconChevronDown class="package-builder__chevron" :size="16" aria-hidden="true" />
      </summary>
      <table class="package-builder__table" :aria-label="text.extensions">
        <thead>
          <tr>
            <th scope="col">{{ text.feature }}</th>
            <th scope="col">{{ text.plugin }}</th>
            <th scope="col">{{ text.renderer }}</th>
          </tr>
        </thead>
        <tbody>
          <tr v-for="row in extensions" :key="row.slug">
            <th scope="row">{{ row[lang] }}</th>
            <td v-for="kind in (['plugin', 'renderer'] as const)" :key="kind">
              <label class="package-builder__cell locus-checkbox" data-variant="bounce">
                <span class="locus-checkbox__box">
                  <input
                    type="checkbox"
                    class="package-builder__check locus-checkbox__input"
                    :aria-label="row[lang] + ' — ' + text[kind]"
                    :checked="included.has(row[kind])"
                    @change="toggle(row[kind])"
                  >
                  <IconCheck class="locus-checkbox__mark locus-checkbox__tick" aria-hidden="true" />
                  <span class="locus-checkbox__cover" aria-hidden="true"></span>
                </span>
              </label>
            </td>
          </tr>
        </tbody>
      </table>
    </details>
  </section>
</template>

<style scoped>
.package-builder {
  display: grid;
  gap: var(--cy-space-4);
  scroll-margin-block-start: calc(var(--vp-nav-height, 64px) + var(--cy-space-4));
}

.package-builder__title {
  margin: 0;
  color: var(--cy-color-text-primary);
  font-size: var(--cy-font-size-2xl);
  font-weight: var(--cy-font-weight-semibold);
  letter-spacing: var(--cy-font-tracking-heading);
  line-height: var(--cy-font-leading-heading);
}

.package-builder__hint {
  max-inline-size: 62ch;
  margin: var(--cy-space-2) 0 0;
  color: var(--cy-color-text-secondary);
  line-height: var(--cy-font-leading-body);
}

.package-builder__command {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--cy-space-1);
  min-inline-size: 0;
  max-inline-size: 100%;
  padding: var(--cy-space-1);
  padding-inline-start: var(--cy-space-3);
  border: 1px solid var(--cy-color-border-subtle);
  border-radius: var(--cy-radius-control);
}

.package-builder__output {
  min-inline-size: 0;
  max-block-size: 8lh;
  overflow: auto;
  overflow-wrap: anywhere;
  color: var(--cy-color-text-secondary);
  font: var(--cy-font-size-sm) / 1.5 var(--cy-font-family-mono);
  user-select: all;
}

.package-builder__output:focus-visible {
  outline: 2px solid var(--cy-color-focus);
  outline-offset: 2px;
}

.package-builder__copy { flex-shrink: 0; }

.package-builder__label {
  padding: 0;
  color: var(--cy-color-text-primary);
  font-weight: var(--cy-font-weight-semibold);
}

.package-builder .locus-button--secondary { --cy-button-secondary-border: transparent; }

.package-builder__status {
  margin: 0;
  color: var(--cy-color-text-secondary);
  font-size: var(--cy-font-size-sm);
  line-height: var(--cy-font-leading-body);
}

.package-builder__modules {
  min-inline-size: 0;
  margin: 0;
  padding: 0;
  border: 0;
}

.package-builder__grid {
  display: grid;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  gap: var(--cy-space-1) var(--cy-space-3);
  margin-block-start: var(--cy-space-1);
}

.package-builder__module,
.package-builder__cell {
  inline-size: 100%;
  min-block-size: var(--cy-control-height-sm);
  font-size: var(--cy-font-size-md);
}

.package-builder__module:has(.package-builder__check:disabled) {
  color: var(--cy-color-text-muted);
  opacity: 1;
}

.package-builder__summary {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--cy-space-2);
  min-block-size: var(--cy-control-height);
  color: var(--cy-color-text-primary);
  font-weight: var(--cy-font-weight-semibold);
  cursor: pointer;
  list-style: none;
}

.package-builder__summary::-webkit-details-marker { display: none; }
.package-builder__extensions[open] .package-builder__chevron { transform: rotate(180deg); }

.package-builder__chevron {
  display: block;
  flex: 0 0 auto;
  align-self: center;
  color: var(--cy-color-text-secondary);
}

.package-builder__summary:hover .package-builder__chevron { color: var(--cy-color-text-primary); }

.package-builder__table {
  inline-size: 100%;
  table-layout: fixed;
  border-collapse: collapse;
  font-size: var(--cy-font-size-sm);
}

.package-builder__table :is(th, td) {
  padding: 0 var(--cy-space-1);
  text-align: center;
}

.package-builder__table th:first-child {
  padding-inline-start: 0;
  text-align: start;
}

.package-builder__table thead th {
  padding-block: var(--cy-space-2);
  border-block-end: 1px solid var(--cy-color-border-subtle);
  color: var(--cy-color-text-secondary);
}

.package-builder__table thead th:not(:first-child) {
  width: clamp(4.75rem, 16vw, 8rem);
}

.package-builder__table tbody th {
  font-weight: 400;
  overflow-wrap: anywhere;
}

.package-builder__cell {
  grid-template-columns: auto;
  place-content: center;
}

.package-builder__table tbody tr:focus-within {
  background: var(--cy-color-bg-row-hover);
}

@media (hover: hover) {
  .package-builder__table tbody tr:hover { background: var(--cy-color-bg-row-hover); }
}

.package-builder__actions {
  display: flex;
  flex-wrap: wrap;
  gap: var(--cy-space-2);
}

.package-builder__summary:focus-visible {
  outline: var(--cy-control-indicator-width) solid var(--cy-color-focus);
  outline-offset: 2px;
}

@media (max-width: 46rem) {
  .package-builder__grid { grid-template-columns: repeat(2, minmax(0, 1fr)); }
}

@media (max-width: 22rem) {
  .package-builder__grid { grid-template-columns: minmax(0, 1fr); }
}
</style>
