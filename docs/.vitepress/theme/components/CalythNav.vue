<script setup lang="ts">
import { onBeforeUnmount, onMounted, shallowRef, useTemplateRef } from 'vue'
import { useData, withBase } from 'vitepress'
import type { DefaultTheme } from 'vitepress/theme'
import CalythSwitch from '../calyth/vendor/Switch.vue'
import { mountCalythTopMenu } from '../calyth/top-menu.js'

const { isDark, lang, localeIndex, page, site, theme } = useData<DefaultTheme.Config>()
const host = useTemplateRef<HTMLElement>('host')
const switches = shallowRef<HTMLElement[]>([])
const isRussian = lang.value === 'ru'
const localeRoot = (locale: string) => locale === 'root' ? '/' : '/' + locale + '/'
const localeUrl = (locale: string) => withBase(localeRoot(locale))
// The menu is recreated for each page. Both locales share the same route tree.
const relativePath = page.value.isNotFound ? '' : page.value.relativePath
  .slice(localeRoot(localeIndex.value).length - 1)
  .replace(/(?:^|\/)index\.md$/, '/').replace(/^\//, '').replace(/\.md$/, '')
const localePageUrl = (locale: string) => withBase(localeRoot(locale) + relativePath)
const themeLabel = isRussian ? 'Цветовая схема' : 'Appearance'
const searchLabel = isRussian ? 'Поиск по документации' : 'Search'

let menu: ReturnType<typeof mountCalythTopMenu> | undefined

function navLink(entry: DefaultTheme.NavItemWithLink) {
  const link = typeof entry.link === 'function' ? entry.link(page.value) : entry.link
  const active = link.replace(/\/index$/, '/') === localeRoot(localeIndex.value) + relativePath
  return { label: entry.text, href: withBase(link), external: /^https?:\/\//i.test(link), active }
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
      currentSection: /^(guide|reference)\//.test(relativePath),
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
        mobileLabel: isRussian ? 'Язык' : 'Language',
        groups: [{
          items: Object.entries(site.value.locales).map(([locale, definition]) => ({
            label: definition.label,
            href: localePageUrl(locale),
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
})

onBeforeUnmount(() => {
  menu?.destroy()
})
</script>

<template>
  <div ref="host" class="rector-calyth-nav"></div>
  <Teleport v-for="(target, index) in switches" :key="index" :to="target">
    <CalythSwitch v-model="isDark" :label="themeLabel" />
  </Teleport>
</template>
