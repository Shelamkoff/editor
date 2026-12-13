<script setup lang="ts">
import { computed, provide } from 'vue'
import { dataSymbol, useData } from 'vitepress'
import DefaultTheme from 'vitepress/theme-without-fonts'
import CalythNav from './CalythNav.vue'

const data = useData()
const { frontmatter, isDark, lang, page, theme } = data
// A missing page has no translated counterpart. Link to the locale home instead.
provide(dataSymbol, {
  ...data,
  theme: computed(() => page.value.isNotFound ? { ...theme.value, i18nRouting: false } : theme.value),
})
const DefaultLayout = DefaultTheme.Layout
</script>

<template>
  <div v-if="frontmatter.calyth" class="calyth-site" :data-cy-theme="isDark ? 'graphite' : 'porcelain'">
    <DefaultLayout>
      <template #nav-bar-content-before>
        <CalythNav :key="lang" />
      </template>
    </DefaultLayout>
  </div>
  <DefaultLayout v-else />
</template>
