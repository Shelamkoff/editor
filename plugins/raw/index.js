import { createSvgIcon } from '../../shared/editorIcons.js'
import { setTrustedHtml } from '../../shared/sanitize/sanitizeHtml.js'
// @ts-check
import { definitionStyles } from '../shared/definitionStyles.js'
import { dedentTextarea } from '../shared/dedentTextarea.js'
import { indentTextarea } from '../shared/indentTextarea.js'
import { rawDataSchema } from '../../shared/blockSchemas/raw.js'
import { mountEmbeddedHtml } from '../../shared/embeddedHtml.js'

const editorStyles = new URL('./raw.css', import.meta.url).href
const ICON = '<svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M13 16v-8l2 5l2-5v8"/><path d="M1 16v-8"/><path d="M5 8v8"/><path d="M1 12h4"/><path d="M7 8h4"/><path d="M9 8v8"/><path d="M20 8v8h3"/></svg>'

const PREVIEW_ICON = createSvgIcon('<path d="M2 12s3.6-6 10-6 10 6 10 6-3.6 6-10 6-10-6-10-6z"/><circle cx="12" cy="12" r="2"/>', 14)

let rawSequence = 0

/**
 * Create the immutable Raw HTML v2 definition with instance-local preview state.
 * @param {{injectStyles?: boolean, css?: string}} [config]
 * @returns {import('../../plugin-kit/types').BlockPluginDefinition<{ html: string }>}
 */
export function createRawPlugin(config = {}) {
  return Object.freeze({
    type: 'raw',
    label: Object.freeze({ key: 'title', fallback: 'Raw HTML' }),
    icon: ICON,
    styles: definitionStyles(config, [editorStyles]),
    schema: rawDataSchema,
    capabilities: Object.freeze({
      empty: Object.freeze({ isEmpty: data => data.html.trim().length === 0 }),
      conversion: Object.freeze({
        selectionMode:'single',
        export: data => ({ kind: 'plain-text', data: { text: data.html } }),
        canImport: payload => payload?.kind === 'plain-text' && typeof payload.data?.text === 'string',
        import(payload) {
          if (payload?.kind !== 'plain-text' || typeof payload.data?.text !== 'string') {
            throw new TypeError('Raw can only import plain-text payloads')
          }
          return { html: payload.data.text }
        },
      }),
    }),
    setup(runtimeContext) {
      let destroyed = false
      return {
        create(initial, context) {
          if (destroyed) throw new Error('Raw runtime is destroyed')
          const document = context.ownerDocument
          const wrapper = document.createElement('div')
          wrapper.className = 'oe-raw'
          wrapper.contentEditable = 'false'
          wrapper.tabIndex = -1

          const bar = document.createElement('div')
          bar.className = 'oe-raw__bar'
          const label = document.createElement('span')
          label.className = 'oe-raw__label'
          label.textContent = 'HTML'
          const toggle = document.createElement('button')
          toggle.type = 'button'
          toggle.className = 'oe-raw__toggle oe-plugin-action'
          setTrustedHtml(toggle, PREVIEW_ICON)
          toggle.querySelector('svg')?.setAttribute('aria-hidden', 'true')
          toggle.append(runtimeContext.t('preview', 'Preview'))

          const textarea = document.createElement('textarea')
          textarea.setAttribute('data-oe-document-input', '')
          textarea.className = 'oe-raw__textarea'
          textarea.placeholder = runtimeContext.t('placeholder', 'Paste HTML code...')
          textarea.value = initial.html
          textarea.spellcheck = false

          const preview = document.createElement('div')
          preview.className = 'oe-raw__preview'
          preview.id = `oe-raw-preview-${++rawSequence}`
          toggle.setAttribute('aria-controls', preview.id)

          bar.append(label, toggle)
          wrapper.append(bar, textarea, preview)

          let readOnly = context.isReadOnly()
          let showPreview = readOnly
          let instanceDestroyed = false
          let previewProjection = null
          let previewRevision = 0
          const view = document.defaultView
          /** @type {{ id: number | null } | null} */
          let resizeFrame = null

          const cancelResize = () => {
            const pending = resizeFrame
            resizeFrame = null
            if (pending?.id != null) view?.cancelAnimationFrame?.(pending.id)
          }

          const resize = () => {
            if (instanceDestroyed || context.signal.aborted) return
            textarea.style.height = 'auto'
            textarea.style.height = textarea.scrollHeight + 'px'
          }

          const scheduleResize = () => {
            if (instanceDestroyed || context.signal.aborted || resizeFrame !== null || !view?.requestAnimationFrame) return
            // Reserve before entering the owning scheduler. A cancelled
            // callback must not clear the reservation for a newer view.
            const pending = { id: /** @type {number | null} */ (null) }
            resizeFrame = pending
            try {
              const id = view.requestAnimationFrame(() => {
                if (resizeFrame !== pending) return
                resizeFrame = null
                resize()
              })
              if (resizeFrame === pending) pending.id = id
              else view.cancelAnimationFrame?.(id)
            } catch (error) {
              if (resizeFrame === pending) resizeFrame = null
              throw error
            }
          }
          context.signal.addEventListener('abort', cancelResize, { once: true })

          const retirePreview = () => {
            const previous = previewProjection
            previewProjection = null
            previous?.destroy()
          }

          const renderPreview = () => {
            if (instanceDestroyed || context.signal.aborted) return
            const revision = ++previewRevision
            const current = () => !instanceDestroyed && !context.signal.aborted && previewRevision === revision
            toggle.setAttribute('aria-pressed', String(showPreview))
            toggle.classList.toggle('oe-raw__toggle--active', showPreview)
            textarea.style.display = showPreview ? 'none' : ''
            preview.style.display = showPreview ? '' : 'none'
            retirePreview()
            if (!current()) return
            if (!showPreview) {
              scheduleResize()
              return
            }
            cancelResize()
            if (!current()) return
            const title = runtimeContext.t('previewFrame', 'HTML preview')
            if (!current()) return
            const projection = mountEmbeddedHtml(preview, textarea.value, {
              contentStyles: runtimeContext.contentStyles,
              minimumHeight: 100,
              title,
              signal: context.signal,
            })
            // Mounting can synchronously switch modes, update the source,
            // or destroy this instance. Never publish an obsolete projection.
            if (current()) previewProjection = projection
            else projection.destroy()
          }

          toggle.addEventListener('mousedown', event => event.preventDefault(), { signal: context.signal })
          toggle.addEventListener('click', () => {
            if (readOnly || instanceDestroyed) return
            showPreview = !showPreview
            renderPreview()
            if (!showPreview) textarea.focus()
          }, { signal: context.signal })

          textarea.addEventListener('input', resize, { signal: context.signal })
          textarea.addEventListener('keydown', event => {
            if (event.isComposing || event.keyCode === 229) return
            if (event.key === 'Escape' && !readOnly) {
              event.preventDefault()
              event.stopPropagation()
              toggle.focus({ preventScroll: true })
              if (!instanceDestroyed && !readOnly && !context.signal.aborted) {
                showPreview = true
                renderPreview()
              }
              return
            }
            if (event.key === 'Enter') event.stopPropagation()
            if (event.key !== 'Tab' || readOnly) return
            event.preventDefault()
            event.stopPropagation()
            context.commitDomMutation(() => {
              if (event.shiftKey) {
                dedentTextarea(textarea, 2)
              } else {
                indentTextarea(textarea, 2)
              }
              resize()
            })
          }, { signal: context.signal })

          const applyReadOnly = value => {
            readOnly = value
            textarea.readOnly = value
            toggle.hidden = value
            toggle.disabled = value
            if (value) showPreview = true
            renderPreview()
          }

          applyReadOnly(readOnly)

          return {
            element: wrapper,
            read: () => ({ html: textarea.value }),
            update(next) {
              if (instanceDestroyed || textarea.value === next.html) return
              textarea.value = next.html
              resize()
              if (showPreview) renderPreview()
            },
            editableFields() {
              return Object.freeze([Object.freeze({
                key: 'html',
                element: textarea,
                mode: /** @type {'plain-text'} */ ('plain-text'),
              })])
            },
            setReadOnly: applyReadOnly,
            focus() {
              if (!instanceDestroyed && !readOnly) {
                if (showPreview) { showPreview = false; renderPreview() }
                textarea.focus()
              }
            },
            destroy() {
              if (instanceDestroyed) return
              instanceDestroyed = true
              context.signal.removeEventListener('abort', cancelResize)
              cancelResize()
              retirePreview()
            },
          }
        },
        destroy() {
          destroyed = true
        },
      }
    },
  })
}
