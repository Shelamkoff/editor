<script setup lang="ts">
import { useData } from 'vitepress'
import DefaultTheme from 'vitepress/theme-without-fonts'
import CalythNav from './CalythNav.vue'

const { frontmatter, isDark, lang } = useData()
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
