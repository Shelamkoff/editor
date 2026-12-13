<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, watch } from 'vue'
import { onContentUpdated, useData } from 'vitepress'
import DefaultTheme from 'vitepress/theme-without-fonts'
import CalythNav from './CalythNav.vue'

const { isDark, lang, page } = useData()
const DefaultLayout = DefaultTheme.Layout
const colorTheme = computed(() => isDark.value ? 'graphite' : 'porcelain')
let searchObserver: MutationObserver | undefined
let searchBox: HTMLElement | null = null
let sidebarObserver: MutationObserver | undefined
let revealFrame = 0

// A VitePress sidebar group renders both a clickable heading and a nested caret.
// Keep one keyboard stop and expose the same state to assistive technology.
function syncSidebar() {
  if (typeof document === 'undefined') return
  sidebarObserver?.disconnect()
  sidebarObserver ??= new MutationObserver(records => {
    for (const { target } of records) {
      if (target instanceof HTMLElement) updateGroupState(target)
    }
  })
  for (const group of document.querySelectorAll<HTMLElement>('.VPSidebarItem.level-0:not(.is-link)')) {
    const heading = group.querySelector<HTMLElement>(':scope > .item')
    if (!heading) continue
    const caret = heading.querySelector<HTMLElement>('.caret')
    if (!caret) {
      heading.removeAttribute('tabindex')
      heading.removeAttribute('role')
      continue
    }
    caret.removeAttribute('role')
    caret.removeAttribute('tabindex')
    caret.setAttribute('aria-hidden', 'true')
    updateGroupState(group)
    sidebarObserver.observe(group, { attributes: true, attributeFilter: ['class'] })
  }

  // Scroll just the navigation, leaving the document and its hash target in place.
  cancelAnimationFrame(revealFrame)
  revealFrame = requestAnimationFrame(() => {
    const sidebar = document.querySelector<HTMLElement>('.VPSidebar')
    const active = sidebar?.querySelector<HTMLElement>('.is-active > .item')
    if (!sidebar || !active) return
    const viewport = sidebar.getBoundingClientRect()
    const item = active.getBoundingClientRect()
    const top = viewport.top + parseFloat(getComputedStyle(sidebar).paddingTop)
    if (item.top < top || item.bottom > viewport.bottom) {
      sidebar.scrollTop += item.top - (top + viewport.bottom - item.height) / 2
    }
  })
}

function updateGroupState(group: HTMLElement) {
  group.querySelector(':scope > .item')?.setAttribute('aria-expanded', String(!group.classList.contains('collapsed')))
}

function onNavigationKey(event: KeyboardEvent) {
  if (!(event.target instanceof HTMLElement)) return
  if (event.key === 'Escape') {
    event.target.closest('.VPLocalNavOutlineDropdown')?.querySelector('button')?.focus()
  } else if (event.key === ' ' && event.target.matches('.VPSidebarItem.collapsible > .item[role="button"]')) {
    event.preventDefault()
    event.target.click()
  }
}

function syncLocalSearch() {
  const box = document.querySelector<HTMLElement>('.VPLocalSearchBox')
  if (!box) {
    if (searchBox && document.activeElement === document.body) {
      // Let Enter finish activating the result before restoring focus. Otherwise
      // its default click can hit the trigger and immediately reopen the dialog.
      const trigger = document.querySelector<HTMLElement>('.calyth-site .locus-top-menu__search')
      requestAnimationFrame(() => {
        if (!searchBox && trigger?.isConnected && document.activeElement === document.body) {
          trigger.focus({ preventScroll: true })
        }
      })
    }
    searchBox = null
    return
  }

  box.dataset.cyTheme = colorTheme.value
  const searchLabel = lang.value === 'ru' ? 'Поиск по документации' : 'Search documentation'
  box.setAttribute('aria-label', searchLabel)
  box.querySelector('#localsearch-label')?.setAttribute('aria-label', searchLabel)
  if (box === searchBox) return

  searchBox = box
  box.classList.add('calyth-demo-surface')
  box.setAttribute('role', 'dialog')
  box.setAttribute('aria-modal', 'true')
  box.removeAttribute('aria-labelledby')
  box.removeAttribute('aria-expanded')
  box.removeAttribute('aria-haspopup')
  box.querySelector('.shell')?.classList.add('locus-top-menu__search-dialog')
  box.querySelector('.search-bar')?.classList.add('locus-top-menu__search-line')
  box.querySelector('.results')?.classList.add('locus-top-menu__search-results')
  box.querySelector('.search-keyboard-shortcuts')?.classList.add('locus-top-menu__search-footer')
}

onMounted(() => {
  searchObserver = new MutationObserver(syncLocalSearch)
  searchObserver.observe(document.body, { childList: true })
  syncLocalSearch()
  syncSidebar()
})
onContentUpdated(syncSidebar)
watch([colorTheme, lang], syncLocalSearch)
onBeforeUnmount(() => {
  cancelAnimationFrame(revealFrame)
  searchObserver?.disconnect()
  sidebarObserver?.disconnect()
})
</script>

<template>
  <div class="calyth-site" :data-cy-theme="colorTheme" @keydown="onNavigationKey">
    <DefaultLayout>
      <template #nav-bar-content-before>
        <CalythNav :key="lang + '/' + page.relativePath" />
      </template>
    </DefaultLayout>
  </div>
</template>
