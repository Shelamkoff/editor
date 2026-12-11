<script setup lang="ts">
import { computed, shallowRef, useTemplateRef } from 'vue'
import { IconChevronDown, IconCopy } from '@tabler/icons-vue'
import {
  allPackages, defaultPackages, extensions, installationCommand, modules, resolveSelection,
} from '../packages.mjs'

const props = defineProps<{ lang: string }>()
const lang = computed(() => props.lang === 'ru' ? 'ru' : 'en')
const labels = {
  en: {
    title: 'Build your install command',
    intro: 'Choose the modules, plugins and renderers for your project.',
    modules: 'Modules',
    extensions: 'Plugins and renderers',
    feature: 'Feature',
    plugin: 'Plugin',
    renderer: 'Renderer',
    all: 'Select all',
    clear: 'Clear',
    command: 'Install command',
    placeholder: 'Choose a package to get started',
    copy: 'Copy command',
    copied: 'Command copied.',
    manualCopy: 'Command selected. Copy it using your keyboard or menu.',
    required: 'Required by your selection',
  },
  ru: {
    title: 'Соберите команду установки',
    intro: 'Выберите модули, плагины и рендереры для своего проекта.',
    modules: 'Модули',
    extensions: 'Плагины и рендереры',
    feature: 'Возможность',
    plugin: 'Плагин',
    renderer: 'Рендерер',
    all: 'Выбрать всё',
    clear: 'Очистить',
    command: 'Команда установки',
    placeholder: 'Выберите хотя бы один пакет',
    copy: 'Копировать команду',
    copied: 'Команда скопирована.',
    manualCopy: 'Команда выделена. Скопируйте её через клавиатуру или меню.',
    required: 'Требуется для выбранных расширений',
  },
}
const text = computed(() => labels[lang.value])

const selected = shallowRef(new Set(defaultPackages))
const included = computed(() => new Set(resolveSelection(selected.value)))
const command = computed(() => installationCommand(selected.value))
const output = useTemplateRef<HTMLTextAreaElement>('command')
const copyState = shallowRef<'copied' | 'selected' | null>(null)

function isRequired(name: string) {
  return included.value.has(name) && !selected.value.has(name)
}

function applySelection(names: Iterable<string>) {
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

  try {
    await navigator.clipboard.writeText(value)
    if (command.value === value) copyState.value = 'copied'
  } catch {
    if (command.value !== value) return
    output.value?.focus()
    output.value?.select()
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

    <div class="package-builder__card locus-card">
      <div class="package-builder__command">
        <label for="rector-install-command" class="package-builder__label">{{ text.command }}</label>
        <textarea
          id="rector-install-command"
          ref="command"
          class="package-builder__output"
          :value="command"
          :placeholder="text.placeholder"
          rows="2"
          readonly
          spellcheck="false"
        ></textarea>
        <button
          type="button"
          class="package-builder__copy locus-button locus-button--outline locus-button--sm"
          :disabled="!command"
          @click="copyCommand"
        >
          <IconCopy :size="16" aria-hidden="true" />
          {{ text.copy }}
        </button>
        <p class="package-builder__status" role="status">
          {{ copyState === 'copied' ? text.copied : copyState === 'selected' ? text.manualCopy : '' }}
        </p>
      </div>

      <fieldset class="package-builder__modules">
        <legend class="package-builder__label">{{ text.modules }}</legend>
        <div class="package-builder__grid">
          <label
            v-for="item in modules"
            :key="item.name"
            class="package-builder__module"
            :title="isRequired(item.name) ? text.required : undefined"
          >
            <input
              type="checkbox"
              class="package-builder__check"
              :checked="included.has(item.name)"
              :disabled="isRequired(item.name)"
              @change="toggle(item.name)"
            >
            {{ item[lang] }}
          </label>
        </div>
      </fieldset>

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
                <label class="package-builder__cell">
                  <input
                    type="checkbox"
                    class="package-builder__check"
                    :aria-label="row[lang] + ' — ' + text[kind]"
                    :checked="included.has(row[kind])"
                    @change="toggle(row[kind])"
                  >
                </label>
              </td>
            </tr>
          </tbody>
        </table>
      </details>

      <div class="package-builder__actions">
        <button type="button" class="locus-button locus-button--outline locus-button--sm" @click="applySelection(allPackages)">
          {{ text.all }}
        </button>
        <button type="button" class="locus-button locus-button--ghost locus-button--sm" :disabled="!selected.size" @click="applySelection([])">
          {{ text.clear }}
        </button>
      </div>
    </div>
  </section>
</template>

<style scoped>
.package-builder {
  margin-block-start: var(--cy-space-8);
  scroll-margin-block-start: calc(var(--vp-nav-height, 64px) + var(--cy-space-6));
}

.package-builder__intro { margin-block-end: var(--cy-space-3); }

.package-builder__title {
  margin: 0;
  color: var(--cy-color-text-primary);
  font-size: clamp(1.25rem, 3vw, 1.5rem);
  font-weight: 600;
  line-height: 1.3;
}

.package-builder__hint {
  margin-block-start: var(--cy-space-1);
  color: var(--cy-color-text-secondary);
}

.package-builder__card {
  display: grid;
  gap: var(--cy-space-4);
  padding: clamp(var(--cy-space-3), 3vw, var(--cy-space-5));
}

.package-builder__command {
  display: grid;
  grid-template-columns: minmax(0, 1fr) max-content;
  align-items: start;
  gap: var(--cy-space-1) var(--cy-space-2);
}

.package-builder__label {
  color: var(--cy-color-text-primary);
  font-weight: 600;
}

.package-builder__command > .package-builder__label,
.package-builder__status { grid-column: 1 / -1; }

.package-builder__output {
  min-inline-size: 0;
  min-block-size: var(--cy-control-height-sm);
  padding: var(--cy-space-2) var(--cy-space-3);
  border: 1px solid var(--cy-color-border-subtle);
  border-radius: var(--cy-radius-control);
  background: var(--cy-color-bg-surface-inset);
  color: var(--cy-color-text-primary);
  font: .875rem / 1.6 var(--vp-font-family-mono);
  overflow-wrap: anywhere;
  resize: vertical;
}

.package-builder__output::placeholder { color: var(--cy-color-text-secondary); }

.package-builder__copy {
  display: inline-flex;
  align-items: center;
  gap: var(--cy-space-2);
  white-space: normal;
}

.package-builder__status {
  min-block-size: 1.25em;
  color: var(--cy-color-text-secondary);
  font-size: var(--cy-font-size-sm);
  line-height: 1.25;
}

.package-builder__modules {
  min-inline-size: 0;
  margin: 0;
  padding: 0;
  border: 0;
}

.package-builder__grid {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(min(100%, 10rem), 1fr));
  gap: var(--cy-space-1) var(--cy-space-3);
  margin-block-start: var(--cy-space-1);
}

.package-builder__module {
  display: flex;
  align-items: center;
  gap: var(--cy-space-2);
  min-block-size: var(--cy-control-height-sm);
  cursor: pointer;
}

.package-builder__module:has(:disabled) {
  color: var(--cy-color-text-secondary);
  cursor: default;
}

.package-builder__check {
  appearance: auto;
  flex: 0 0 auto;
  inline-size: 1rem;
  block-size: 1rem;
  accent-color: var(--cy-color-focus);
  cursor: inherit;
}

.package-builder__extensions {
  border-block: 1px solid var(--cy-color-border-subtle);
}

.package-builder__summary {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--cy-space-2);
  min-block-size: var(--cy-control-height-sm);
  color: var(--cy-color-text-primary);
  font-weight: 600;
  cursor: pointer;
  list-style: none;
}

.package-builder__summary::-webkit-details-marker { display: none; }
.package-builder__extensions[open] .package-builder__chevron { transform: rotate(180deg); }

.package-builder__chevron {
  flex: 0 0 auto;
  color: var(--cy-color-text-secondary);
}

.package-builder__summary:hover .package-builder__chevron { color: var(--cy-color-text-primary); }

.package-builder__table {
  inline-size: 100%;
  border-collapse: collapse;
  font-size: var(--cy-font-size-sm);
}

.package-builder__table :is(th, td) {
  padding: 0 var(--cy-space-1);
  border-block-start: 1px solid var(--cy-color-border-subtle);
  text-align: center;
}

.package-builder__table th:first-child { text-align: start; }

.package-builder__table thead th {
  padding-block: var(--cy-space-1);
  color: var(--cy-color-text-secondary);
}

.package-builder__table tbody th { font-weight: 400; }

.package-builder__cell {
  display: grid;
  place-items: center;
  min-block-size: var(--cy-control-height-sm);
  cursor: pointer;
}

.package-builder__cell:hover,
.package-builder__module:hover { color: var(--cy-color-text-primary); }

.package-builder__actions {
  display: flex;
  flex-wrap: wrap;
  gap: var(--cy-space-2);
}

.package-builder :is(.package-builder__output, .package-builder__check, .package-builder__summary):focus-visible {
  outline: 2px solid var(--cy-color-focus);
  outline-offset: 2px;
}

@media (max-width: 34rem) {
  .package-builder__command { grid-template-columns: minmax(0, 1fr); }
  .package-builder__copy { justify-self: start; }
}
</style>
