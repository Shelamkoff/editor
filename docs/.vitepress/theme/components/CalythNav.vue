<script setup lang="ts">
import { onBeforeUnmount, onMounted, shallowRef, useTemplateRef, watch } from 'vue'
import { useData, withBase } from 'vitepress'
import type { DefaultTheme } from 'vitepress/theme'
import CalythSwitch from '../calyth/vendor/Switch.vue'
import { mountCalythTopMenu } from '../calyth/top-menu.js'

const { isDark, lang, localeIndex, page, site, theme } = useData<DefaultTheme.Config>()
const host = useTemplateRef<HTMLElement>('host')
const switches = shallowRef<HTMLElement[]>([])
const isRussian = lang.value === 'ru'
const localeUrl = (locale: string) => withBase(locale === 'root' ? '/' : `/${locale}/`)
const themeLabel = isRussian ? 'Цветовая схема' : 'Appearance'
const searchLabel = isRussian ? 'Поиск по документации' : 'Search'

let menu: ReturnType<typeof mountCalythTopMenu> | undefined
let searchObserver: MutationObserver | undefined
let searchBox: HTMLElement | null = null

function navLink(entry: DefaultTheme.NavItemWithLink) {
  const link = typeof entry.link === 'function' ? entry.link(page.value) : entry.link
  return { label: entry.text, href: withBase(link), external: /^https?:\/\//i.test(link) }
}

function syncSearch() {
  const box = document.querySelector<HTMLElement>('.VPLocalSearchBox')
  if (!box) {
    if (searchBox && document.activeElement === document.body) {
      host.value?.querySelector<HTMLElement>('.locus-top-menu__search')?.focus({ preventScroll: true })
    }
    searchBox = null
    return
  }
  box.dataset.cyTheme = isDark.value ? 'graphite' : 'porcelain'
  if (box === searchBox) return
  searchBox = box
  box.classList.add('calyth-demo-surface')
  box.setAttribute('role', 'dialog')
  box.setAttribute('aria-modal', 'true')
  box.setAttribute('aria-label', searchLabel)
  box.removeAttribute('aria-labelledby')
  box.removeAttribute('aria-expanded')
  box.removeAttribute('aria-haspopup')
  box.querySelector('.shell')?.classList.add('locus-top-menu__search-dialog')
  box.querySelector('.search-bar')?.classList.add('locus-top-menu__search-line')
  box.querySelector('.results')?.classList.add('locus-top-menu__search-results')
  box.querySelector('.search-keyboard-shortcuts')?.classList.add('locus-top-menu__search-footer')
}

function syncLocalNavigation(layout: Element) {
  layout.querySelector('.VPLocalNavOutlineDropdown > button')
    ?.classList.add('locus-button', 'locus-button--ghost', 'locus-button--sm')
}

onMounted(() => {
  const root = host.value
  if (!root) return

  const guideItems = (theme.value.nav ?? []).flatMap((entry) => {
    if ('link' in entry) return [{ type: 'link', ...navLink(entry) }]
    if (!('items' in entry) || !entry.items) return []
    return [{
      type: 'menu',
      label: entry.text,
      groups: entry.items.flatMap((group) => {
        if ('items' in group && group.items) return [{ label: group.text, items: group.items.map(navLink) }]
        if ('link' in group && group.link) return [{ items: [navLink(group)] }]
        return []
      }),
    }]
  })

  const switchTargets: HTMLElement[] = []
  const github = theme.value.socialLinks?.find((link) => link.icon === 'github')
  menu = mountCalythTopMenu(root, {
    ariaLabel: isRussian ? 'Верхнее меню' : 'Top menu',
    navLabel: isRussian ? 'Главная навигация' : 'Primary navigation',
    mobileLabel: isRussian ? 'Открыть меню' : 'Open menu',
    brand: { label: 'Rector', href: localeUrl(localeIndex.value), logo: withBase('/logo.svg') },
    search: {
      label: searchLabel,
      placeholder: isRussian ? 'Поиск' : 'Search',
      shortcut: true,
      onOpen() {
        const input = document.querySelector<HTMLElement>('.VPLocalSearchBox .search-input')
        if (input) input.focus()
        else root.closest('.VPNavBar')?.querySelector<HTMLButtonElement>('.VPNavBarSearchButton')?.click()
      },
    },
    actions: [
      ...guideItems,
      {
        type: 'menu',
        label: site.value.locales[localeIndex.value]?.label,
        groups: [{
          items: Object.entries(site.value.locales).map(([locale, definition]) => ({
            label: definition.label,
            href: localeUrl(locale),
            active: locale === localeIndex.value,
          })),
        }],
      },
      {
        type: 'element',
        createElement(mobile: boolean) {
          const target = document.createElement('span')
          target.className = mobile ? 'rector-nav-theme rector-nav-theme--mobile' : 'rector-nav-theme'
          switchTargets.push(target)
          return target
        },
      },
      ...(github ? [{ type: 'link', label: 'GitHub', href: github.link, icon: 'github', external: true }] : []),
    ],
  })
  switches.value = switchTargets
  const layout = root.closest('.Layout')
  searchObserver = new MutationObserver(() => {
    syncSearch()
    if (layout) syncLocalNavigation(layout)
  })
  searchObserver.observe(document.body, { childList: true })
  if (layout) {
    searchObserver.observe(layout, { childList: true })
    syncLocalNavigation(layout)
  }
  syncSearch()
})

watch(isDark, syncSearch)
onBeforeUnmount(() => {
  searchObserver?.disconnect()
  menu?.destroy()
})
</script>

<template>
  <div ref="host" class="rector-calyth-nav"></div>
  <Teleport v-for="(target, index) in switches" :key="index" :to="target">
    <CalythSwitch v-model="isDark" :label="themeLabel" />
  </Teleport>
</template>
