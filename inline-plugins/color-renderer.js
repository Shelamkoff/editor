// @ts-check
import { colorWidgetSchema } from '../shared/inlineSchemas/color.js'

const styles = Object.freeze([new URL('./color-swatch.css?no-inline', import.meta.url).href])

/**
 * Create a themed color swatch that copies the displayed value.
 * @param {{ copy?: string, copied?: string, copyFailed?: string }} [messages]
 * @returns {import('../renderer/runtimeTypes.js').InlineWidgetRenderer<{value:string}>}
 */
export function createColorSwatchRenderer({
  copy = 'Copy color',
  copied = 'Color copied',
  copyFailed = 'Could not copy color',
} = {}) {
  return Object.freeze(/** @satisfies {import('../renderer/runtimeTypes.js').InlineWidgetRenderer<{value:string}>} */ ({
    type: 'color',
    styles,
    schema: colorWidgetSchema,
    render(_id, { value }, { ownerDocument: document, insideLink }) {
      const clipboard = document.defaultView?.navigator.clipboard
      const write = clipboard?.writeText
      const canCopy = !insideLink && typeof write === 'function'
      const swatch = document.createElement(canCopy ? 'button' : 'span')
      swatch.className = 'oe-ip oe-ip--color oe-color-swatch'
      swatch.dataset.value = value

      const dot = document.createElement('span')
      dot.className = 'oe-ip__dot'
      dot.style.backgroundColor = value
      dot.setAttribute('aria-hidden', 'true')

      const label = document.createElement('span')
      label.className = 'oe-ip__label'
      label.textContent = value
      swatch.append(dot, label)

      if (!canCopy) {
        swatch.setAttribute('aria-label', value)
        swatch.tabIndex = -1
        return swatch
      }

      swatch.setAttribute('type', 'button')
      swatch.setAttribute('aria-label', copy + ' ' + value)
      swatch.title = copy

      const status = document.createElement('span')
      status.className = 'oe-color-swatch__status'
      status.setAttribute('role', 'status')
      swatch.append(status)

      let latest = 0
      const clearFeedback = () => {
        latest += 1
        delete swatch.dataset.copyState
        swatch.title = copy
        status.textContent = ''
      }
      swatch.addEventListener('blur', clearFeedback)
      swatch.addEventListener('pointerleave', clearFeedback)
      swatch.addEventListener('click', async event => {
        if (!swatch.isConnected || swatch.ownerDocument !== document) return
        event.stopPropagation()
        clearFeedback()
        const attempt = latest
        let success = false
        try {
          await Reflect.apply(write, clipboard, [value])
          success = true
        } catch {
          // The browser may reject a clipboard request.
        }
        if (attempt !== latest || !swatch.isConnected || swatch.ownerDocument !== document) return
        swatch.dataset.copyState = success ? 'copied' : 'failed'
        swatch.title = success ? copied : copyFailed
        status.textContent = swatch.title
      })

      return swatch
    },
  }))
}
