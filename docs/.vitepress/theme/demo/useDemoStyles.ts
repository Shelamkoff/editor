import { onBeforeUnmount } from 'vue'

/** Load the editor and preview sheets independently, before the site's theme overrides. */
export function useDemoStyles(href: string) {
  let link: HTMLLinkElement | undefined
  let ready: Promise<void> | undefined

  onBeforeUnmount(() => link?.remove())

  return () => ready ??= new Promise<void>((resolve, reject) => {
    const sheet = document.createElement('link')
    link = sheet
    sheet.rel = 'stylesheet'
    sheet.href = href
    sheet.onload = () => resolve()
    sheet.onerror = () => {
      sheet.remove()
      ready = undefined
      reject(new Error('Failed to load ' + href))
    }
    document.head.prepend(sheet)
  })
}
