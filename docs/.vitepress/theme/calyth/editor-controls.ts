import { createApp, h, shallowRef, Teleport, type Component, type ShallowRef } from 'vue'
import Select from './vendor/select/Select.vue'

const selectFields = '.oe-image__style-label select, .oe-carousel-block__settings-panel select, .rector-toc__setting select'
const textFields = 'input:not([type]), input:is([type="text"],[type="number"],[type="url"],[type="email"],[type="search"],[type="tel"],[type="password"]), textarea.oe-source-editor__field'
const switches = 'input.oe-image__switch, input.oe-gallery__switch'
const tocCheckbox = '.rector-toc__setting input[type="checkbox"]'
const primaryButtons = '.oe-source-editor__button--primary, .oe-poll__submit'
const secondaryButtons = '.oe-source-editor__button--secondary, .oe-poll__option-add, .oe-person__link-add'
const iconButtons = '.oe-toolbar__btn, .oe-person__avatar-upload, .oe-person__tab-add, .oe-person__link-remove, .oe-poll__option-remove'
const mediaButtons = '.oe-image__action-btn, .oe-gallery__action-btn, .oe-embed__action-btn, .oe-carousel-block__action-btn, .oe-attaches__action-btn, .oe-lp__action-btn, .oe-poll__action-btn'
const actions = `button:is(${primaryButtons}, ${secondaryButtons}, ${iconButtons}, ${mediaButtons})`
const watchedFields = `input, select, textarea, ${actions}`
let nextEditor = 0

type Option = { value: number; label: string; disabled: boolean }
type SelectState = { options: Option[]; index: number | null; disabled: boolean; name: string; labelledBy: string | null }
type SelectView = { close(): void; focus(): void }
type Projection = {
  source: HTMLSelectElement
  target: HTMLElement
  label: HTMLLabelElement | null
  previousFor: string | null
  id: string
  state: ShallowRef<SelectState>
  view: SelectView | null
  installed: boolean
}

function addClasses(element: Element, ...classes: string[]): () => void {
  const added = classes.filter(name => !element.classList.contains(name))
  element.classList.add(...added)
  return () => element.classList.remove(...added)
}

function editableControl(element: HTMLElement): boolean {
  if (element.closest('[data-inline-plugin], .calyth-editor-select')) return false
  const editable = element.closest('[contenteditable]')
  return !editable || editable.getAttribute('contenteditable') === 'false'
}

function disabledOption(option: HTMLOptionElement): boolean {
  return option.disabled || !!option.parentElement?.matches('optgroup:disabled')
}

function readSelect(source: HTMLSelectElement, label: HTMLLabelElement | null, fallback: string): SelectState {
  const caption = label?.querySelector(':scope > span')?.textContent?.trim()
  return {
    options: Array.from(source.options, (option, value) => ({ value, label: option.label, disabled: disabledOption(option) })),
    index: source.selectedIndex < 0 ? null : source.selectedIndex,
    disabled: source.matches(':disabled') || !!source.closest('[inert]'),
    name: source.getAttribute('aria-label') || caption || fallback,
    labelledBy: source.getAttribute('aria-labelledby'),
  }
}

function affectsControls(record: MutationRecord): boolean {
  const target = record.target.nodeType === 1 ? record.target as Element : record.target.parentElement
  if (target?.closest('.calyth-editor-select, [data-inline-plugin]')) return false
  if (record.type === 'attributes' || target?.closest('select')) return true
  return [...record.addedNodes, ...record.removedNodes].some(node => {
    if (node.nodeType !== 1) return false
    const element = node as Element
    return element.matches(watchedFields) || !!element.querySelector(watchedFields)
  })
}

/** Use the kit's outline checkbox around the source input the TOC already owns. */
function decorateTocCheckbox(control: HTMLElement, label: HTMLLabelElement): () => void {
  const document = control.ownerDocument
  const box = document.createElement('span')
  box.className = 'locus-checkbox__box'
  const namespace = 'http://www.w3.org/2000/svg'
  const mark = document.createElementNS(namespace, 'svg')
  mark.setAttribute('class', 'locus-checkbox__mark')
  mark.setAttribute('viewBox', '0 0 21 21')
  mark.setAttribute('aria-hidden', 'true')
  mark.setAttribute('focusable', 'false')
  const stroke = document.createElementNS(namespace, 'path')
  // Calyth's default outline mark comes from Shelamkoff/blog CheckBox.vue (MIT).
  stroke.setAttribute('d', 'M5,10.75 L8.5,14.25 L19.4,2.3 C18.8333333,1.43333333 18.0333333,1 17,1 L4,1 C2.35,1 1,2.35 1,4 L1,17 C1,18.65 2.35,20 4,20 L17,20 C18.65,20 20,18.65 20,17 L20,7.99769186')
  mark.appendChild(stroke)
  const releaseLabel = addClasses(label, 'locus-checkbox')
  const releaseInput = addClasses(control, 'locus-checkbox__input')
  const caption = label.querySelector(':scope > span')
  const releaseCaption = caption ? addClasses(caption, 'locus-checkbox__label') : null
  const hadFocus = document.activeElement === control
  control.before(box)
  box.append(control, mark)
  if (hadFocus && document.activeElement === document.body) control.focus({ preventScroll: true })
  return () => {
    if (box.parentNode === label && control.parentNode === box) box.replaceWith(control)
    else if (box.parentNode === label) box.remove()
    releaseInput()
    releaseLabel()
    releaseCaption?.()
  }
}

/** Enhance live demo controls while the editor's original controls own its model and history. */
export function attachCalythEditorControls(holder: HTMLElement, language: 'en' | 'ru' = 'en'): () => void {
  const document = holder.ownerDocument
  const editorRoot = holder.querySelector<HTMLElement>('.oe-editor')
  const view = document.defaultView
  if (!editorRoot || !view) return () => {}
  const root = editorRoot
  const window = view

  const fallback = language === 'ru' ? 'Выберите вариант' : 'Select an option'
  const listAriaLabel = language === 'ru' ? 'Варианты выбора' : 'Options'
  const bySource = new Map<HTMLSelectElement, Projection>()
  const views = shallowRef<Projection[]>([])
  const decorated = new Map<HTMLElement, () => void>()
  const appHost = document.createElement('div')
  appHost.hidden = true
  holder.appendChild(appHost)
  const idPrefix = `rector-demo-select-${++nextEditor}`
  let nextControl = 0
  let disposed = false

  function isCurrent(projection: Projection): boolean {
    const { source, target } = projection
    return !disposed && root.isConnected && root.contains(source) && source.parentNode === target.parentNode
      && bySource.get(source) === projection
  }

  function refresh(projection: Projection): void {
    const next = readSelect(projection.source, projection.label, fallback)
    const prior = projection.state.value
    if (next.index !== prior.index || next.disabled !== prior.disabled || next.name !== prior.name || next.labelledBy !== prior.labelledBy
        || next.options.length !== prior.options.length
        || next.options.some((option, index) => option.label !== prior.options[index]?.label
          || option.disabled !== prior.options[index]?.disabled)) {
      projection.state.value = next
    }
  }

  function selectOption(projection: Projection, value: unknown): void {
    const { source, target } = projection
    if (!isCurrent(projection) || typeof value !== 'number' || !Number.isInteger(value)) return
    const option = source.options.item(value)
    if (!option || disabledOption(option) || source.matches(':disabled') || source.closest('[inert]')) return
    const ownedFocus = target.contains(document.activeElement)
    const slidePickerOwner = source.matches('.oe-carousel-block__slide-select')
      ? source.closest('.oe-carousel-block__settings-panel') : null

    projection.view?.close()
    // Let synchronous editor or application callbacks take focus during change.
    if (ownedFocus) projection.view?.focus()
    if (!isCurrent(projection) || source.selectedIndex === value) return
    source.selectedIndex = value
    refresh(projection)
    source.dispatchEvent(new window.Event('input', { bubbles: true }))
    if (isCurrent(projection)) source.dispatchEvent(new window.Event('change', { bubbles: true }))

    if (ownedFocus && !source.isConnected && slidePickerOwner?.isConnected && document.activeElement === document.body) {
      slidePickerOwner.querySelector<HTMLSelectElement>('.oe-carousel-block__slide-select')?.focus({ preventScroll: true })
    }
  }

  function setView(projection: Projection, instance: unknown): void {
    projection.view = instance as SelectView | null
    if (!projection.view || projection.installed || !isCurrent(projection)) return
    const { source, label, id } = projection
    const wasFocused = document.activeElement === source
    projection.installed = true
    source.classList.add('calyth-editor-native-select')
    source.hidden = true
    label?.setAttribute('for', id)
    if (wasFocused && document.activeElement === document.body) projection.view.focus()
  }

  const app = createApp({
    setup() {
      return () => views.value.map(projection => {
        const { id, target, state } = projection
        return h(Teleport, { key: id, to: target }, [h(Select as Component, {
          id,
          variant: 'alternative',
          searchable: false,
          clearable: false,
          nullable: false,
          toggleSelect: false,
          closeOnSelect: false,
          options: state.value.options,
          modelValue: state.value.index,
          disabled: state.value.disabled,
          listAriaLabel,
          placeholder: fallback,
          'aria-label': state.value.name,
          'aria-labelledby': state.value.labelledBy || undefined,
          ref: (instance: unknown) => setView(projection, instance),
          'onUpdate:modelValue': (value: unknown) => selectOption(projection, value),
        })])
      })
    },
  })
  app.mount(appHost)

  function mountSelect(source: HTMLSelectElement): void {
    const label = source.labels?.item(0) ?? null
    const target = document.createElement('div')
    target.className = 'calyth-editor-select'
    target.addEventListener('keydown', event => {
      // Keep keys handled by the select from also navigating or closing the editor menu.
      if (event.defaultPrevented) event.stopPropagation()
    })
    target.addEventListener('click', event => {
      if (!(event.target instanceof window.Element) || !event.target.closest('[role="option"]')) return
      // Suppress label activation and outside-click checks after a commit replaces the old field.
      event.preventDefault()
      event.stopPropagation()
    })
    source.before(target)
    bySource.set(source, {
      source, target, label, previousFor: label?.getAttribute('for') ?? null,
      id: `${idPrefix}-${++nextControl}`,
      state: shallowRef(readSelect(source, label, fallback)), view: null, installed: false,
    })
  }

  function retire(projection: Projection): void {
    const { source, target, label, id, previousFor } = projection
    bySource.delete(source)
    target.remove()
    if (!projection.installed) return
    source.classList.remove('calyth-editor-native-select')
    source.hidden = false
    if (label?.getAttribute('for') !== id) return
    if (previousFor === null) label.removeAttribute('for')
    else label.setAttribute('for', previousFor)
  }

  function decorate(control: HTMLElement): void {
    if (decorated.has(control) || !editableControl(control)) return
    const label = control.closest('label')
    if (control.matches(actions)) {
      if (control.classList.contains('locus-button')) return
      const danger = [...control.classList].some(name => name.endsWith('--danger'))
      const variant = danger ? 'danger'
        : control.matches(primaryButtons) ? 'primary'
          : control.matches(secondaryButtons) ? 'secondary' : 'ghost'
      const classes = ['locus-button', `locus-button--${variant}`]
      if (!control.matches('.oe-source-editor__button, .oe-poll__submit')) classes.push('locus-button--sm')
      if (control.matches(iconButtons) || !control.textContent?.trim()) classes.push('locus-button--icon')
      decorated.set(control, addClasses(control, ...classes))
      return
    }
    if (control.matches(tocCheckbox) && label) {
      decorated.set(control, decorateTocCheckbox(control, label))
      return
    }
    if (control.matches(switches)) {
      const releaseInput = addClasses(control, 'locus-switch__input')
      const releaseLabel = label ? addClasses(label, 'locus-switch') : null
      decorated.set(control, () => { releaseInput(); releaseLabel?.() })
      return
    }
    if (control.matches('.locus-input, .locus-textarea')) return
    const releaseInput = addClasses(control, control.tagName === 'TEXTAREA' ? 'locus-textarea' : 'locus-input')
    const releaseLabel = label ? addClasses(label, 'locus-field') : null
    const caption = label?.querySelector(':scope > span')
    const releaseCaption = caption ? addClasses(caption, 'locus-field__label') : null
    decorated.set(control, () => { releaseInput(); releaseLabel?.(); releaseCaption?.() })
  }

  function reconcile(): void {
    if (disposed) return
    let updated = false
    for (const projection of bySource.values()) {
      if (isCurrent(projection)) refresh(projection)
      else { retire(projection); updated = true }
    }
    for (const source of root.querySelectorAll<HTMLSelectElement>(selectFields)) {
      if (bySource.has(source) || source.hidden || source.multiple || source.required) continue
      mountSelect(source)
      updated = true
    }
    if (updated) views.value = [...bySource.values()]

    for (const [control, release] of decorated) {
      if (root.contains(control)) continue
      release()
      decorated.delete(control)
    }
    for (const control of root.querySelectorAll<HTMLElement>(`${textFields}, ${switches}, ${tocCheckbox}, ${actions}`)) decorate(control)
  }

  const observer = new window.MutationObserver(records => {
    if (records.some(affectsControls)) reconcile()
  })
  const onNativeChange = (event: Event) => {
    if (!bySource.has(event.target as HTMLSelectElement)) return
    for (const projection of bySource.values()) if (isCurrent(projection)) refresh(projection)
  }
  observer.observe(root, { subtree: true, childList: true, attributes: true,
    attributeFilter: ['disabled', 'selected', 'label', 'hidden', 'inert', 'aria-label', 'aria-labelledby'] })
  root.addEventListener('change', onNativeChange)
  reconcile()

  return () => {
    if (disposed) return
    disposed = true
    observer.disconnect()
    root.removeEventListener('change', onNativeChange)
    app.unmount()
    appHost.remove()
    for (const projection of bySource.values()) retire(projection)
    for (const release of decorated.values()) release()
    decorated.clear()
  }
}
