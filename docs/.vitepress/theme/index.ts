import DefaultTheme from 'vitepress/theme-without-fonts'
import HomePage from './components/HomePage.vue'
import CalythLayout from './components/CalythLayout.vue'
import './styles/custom.css'
import './calyth/calyth.css'
import './styles/calyth-demo.css'

const SEARCH_HOTKEY_FLAG = '__rectorSearchHotkeyInstalled__'

function installSearchHotkey() {
  if (typeof window === 'undefined') return
  const scopedWindow = window as Window & { [SEARCH_HOTKEY_FLAG]?: boolean }
  if (scopedWindow[SEARCH_HOTKEY_FLAG]) return
  scopedWindow[SEARCH_HOTKEY_FLAG] = true

  // Let the editor handle its own link shortcut before the site search listeners.
  document.addEventListener('keydown', (event) => {
    if (event.altKey || event.shiftKey || !(event.ctrlKey || event.metaKey) || event.key.toLowerCase() !== 'k') return
    event.stopImmediatePropagation()
    if (event.defaultPrevented) return
    event.preventDefault()

    const openInput = document.querySelector<HTMLInputElement>('.VPLocalSearchBox .search-input')
    if (openInput) {
      openInput.focus()
      return
    }
    const trigger = document.querySelector<HTMLButtonElement>('.locus-top-menu__search')
      ?? document.querySelector<HTMLButtonElement>('.VPNavBarSearchButton')
    trigger?.click()
  })
}

export default {
  extends: DefaultTheme,
  Layout: CalythLayout,
  enhanceApp({ app }) {
    app.component('HomePage', HomePage)
    installSearchHotkey()
  },
}
