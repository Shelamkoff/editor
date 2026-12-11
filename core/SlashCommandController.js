// @ts-check
import { findNodeAtOffset, getTextOffset } from '../shared/textOffset.js'
import { setTrustedHtml } from '../shared/sanitize/sanitizeHtml.js'

function localizedLabel(definition, scope, translate) {
  const label = definition?.label
  if (!label) return definition?.type ?? ''
  const key = `${scope}.${definition.type}.${label.key}`
  const value = translate(key, label.fallback)
  return value
}

export class SlashCommandController {
  #root
  #runtime
  #registry
  #reconciler
  #selection
  #view
  #inlineCommands
  #translate
  #t
  #document
  #window
  #controller
  #menu
  #session = null
  #items = []
  #filtered = []
  #activeIndex = 0
  #itemsVersion = 0
  #isComposing
  #readNativeFocusVersion

  constructor({ root, runtime, registry, reconciler, selection, view, inlineCommands, translate, t,
    isComposing = () => false, readNativeFocusVersion = () => 0 }) {
    this.#root = root
    this.#runtime = runtime
    this.#registry = registry
    this.#reconciler = reconciler
    this.#selection = selection
    this.#view = view
    this.#readNativeFocusVersion = readNativeFocusVersion
    this.#inlineCommands = inlineCommands
    this.#isComposing = isComposing
    this.#translate = typeof translate === 'function' ? translate : (_key, fallback = '') => fallback
    this.#t = typeof t === 'function' ? t : (_key, fallback = '') => fallback
    this.#document = root.ownerDocument
    this.#window = this.#document.defaultView

    const AbortControllerCtor = this.#window?.AbortController ?? AbortController
    this.#controller = new AbortControllerCtor()
    const signal = this.#controller.signal

    this.#menu = this.#document.createElement('ul')
    this.#menu.className = 'oe-slash-menu'
    this.#menu.setAttribute('role', 'menu')
    this.#menu.style.display = 'none'
    try {
      root.appendChild(this.#menu)

      this.#items = this.#buildItems()

      // Retired items may be reconnected inside this popup. Keep native focus
      // in the authored field even when their own listeners were aborted.
      root.addEventListener('mousedown', event => {
        if (!signal.aborted && this.#menu.contains(event.target)) event.preventDefault()
      }, { capture: true, signal })
      root.addEventListener('input', event => this.#onInput(event), { signal })
      root.addEventListener('compositionstart', () => this.close(), { signal })
      root.addEventListener('keydown', event => this.#onKeydown(event), { capture: true, signal })
      root.addEventListener('focusout', event => this.#onFocusOut(event), { signal })
      this.#document.addEventListener('selectionchange', () => this.#onSelectionChange(), { signal })
      this.#document.addEventListener('scroll', () => this.#position(), { capture: true, passive: true, signal })
      this.#window?.addEventListener?.('resize', () => this.#position(), { signal })
    } catch (error) {
      // This constructor does not return a destroyable owner on failure.
      // Revoke every partially registered listener and the provisional menu.
      try { this.#controller.abort() } catch {}
      try {
        if (!this.#menu.parentNode || this.#menu.parentNode === root) this.#menu.remove()
      } catch {}
      throw error
    }
  }

  get isOpen() {
    return this.#session !== null
  }

  setReadOnly(value) {
    if (value === true) this.close()
  }

  close() {
    this.#itemsVersion++
    this.#session = null
    this.#filtered = []
    this.#activeIndex = 0
    this.#menu.style.display = 'none'
    this.#menu.replaceChildren()
  }

  destroy() {
    if (this.#controller.signal.aborted) return
    this.#controller.abort()
    this.close()
    this.#menu.remove()
  }

  #buildItems() {
    const result = []
    for (const type of this.#registry.blockTypes) {
      const definition = this.#registry.getBlockDefinition(type)
      if (!definition) continue
      const label = localizedLabel(definition, 'plugin', this.#translate)
      result.push({
        kind: 'block',
        type,
        label,
        icon: definition.icon ?? '',
        search: `${type}\0${label}`.toLocaleLowerCase(),
      })
      for (const variant of definition.toolbox ?? []) {
        const variantLabel = this.#translate(
          `plugin.${type}.${variant.label.key}`,
          variant.label.fallback,
        )
        result.push({
          kind: 'block',
          type,
          toolboxItemId: variant.id,
          label: variantLabel,
          icon: variant.icon ?? definition.icon ?? '',
          search: `${type}\0${variant.id}\0${variantLabel}`.toLocaleLowerCase(),
        })
      }
    }
    for (const type of this.#registry.inlineTypes) {
      const definition = this.#registry.getInlineDefinition(type)
      if (!definition) continue
      const label = localizedLabel(definition, 'inlinePlugin', this.#translate)
      result.push({
        kind: 'inline',
        type,
        label,
        icon: definition.icon ?? '',
        search: `${type}\0${label}`.toLocaleLowerCase(),
      })
    }
    return result
  }

  #onInput(event) {
    // Browser dispatch may retain a callback before the listener's AbortSignal
    // is revoked. A retired menu must never inspect mounted field ownership.
    if (this.#controller.signal.aborted) return
    const epoch = this.#runtime.modeEpoch
    const prior = this.#session
    const itemsVersion = this.#itemsVersion
    const stillOwned = () => !this.#controller.signal.aborted
      && !this.#runtime.readOnly && this.#runtime.modeEpoch === epoch
      && this.#session === prior && this.#itemsVersion === itemsVersion
    if (this.#runtime.readOnly || event.isComposing || this.#isComposing()) {
      // Read-only state itself makes stillOwned() false, but an open menu
      // must still be dismissed. Only retire the ingress session if no
      // newer callback has replaced its owner in the meantime.
      if (!this.#controller.signal.aborted
        && this.#runtime.modeEpoch === epoch
        && this.#session === prior && this.#itemsVersion === itemsVersion) {
        this.close()
      }
      return
    }
    if (!stillOwned()) return
    const owner = this.#reconciler.resolveEditableTarget(event.target)
    if (!stillOwned()) return
    if (!owner || owner.mode !== 'rich-text') {
      this.close()
      return
    }
    const bookmark = this.#selection.capture()
    if (!stillOwned()) return
    if (
      !bookmark?.anchor
      || !bookmark?.focus
      || bookmark.anchor.blockId !== owner.blockId
      || bookmark.focus.blockId !== owner.blockId
      || bookmark.anchor.fieldKey !== owner.fieldKey
      || bookmark.focus.fieldKey !== owner.fieldKey
      || bookmark.anchor.offset !== bookmark.focus.offset
    ) {
      this.close()
      return
    }

    const native = this.#window?.getSelection?.()
    if (!stillOwned()) return
    if (!native?.focusNode || native.rangeCount === 0 || !owner.element.contains(native.focusNode)) {
      if (stillOwned()) this.close()
      return
    }
    if (!stillOwned()) return
    const before = this.#textBeforeCaret(owner.element, native.focusNode, native.focusOffset)
    if (!stillOwned()) return
    const slash = before.lastIndexOf('/')
    if (slash < 0) {
      this.close()
      return
    }

    const query = before.slice(slash + 1)
    if (/[\r\n]/.test(query)) {
      this.close()
      return
    }
    const end = bookmark.focus.offset
    const start = Math.max(0, end - query.length - 1)
    if (!stillOwned()) return
    this.#session = {
      blockId: owner.blockId,
      fieldKey: owner.fieldKey,
      element: owner.element,
      start,
      end,
      query,
    }
    const settled = this.#session
    this.#filter(query)
    // A plug-in label/icon renderer can destroy or replace this menu during
    // filtering. Do not re-expose an obsolete popup after such a callback.
    if (this.#controller.signal.aborted || this.#runtime.readOnly
      || this.#runtime.modeEpoch !== epoch || this.#session !== settled) return
    this.#menu.style.display = ''
    this.#position()
  }

  #onKeydown(event) {
    if (this.#controller.signal.aborted || event.defaultPrevented
      || event.isComposing || event.keyCode === 229 || this.#isComposing()) return
    const session = this.#session
    const modeEpoch = this.#runtime.modeEpoch
    const ownsKey = () => !this.#controller.signal.aborted
      && !this.#runtime.readOnly && this.#runtime.modeEpoch === modeEpoch
      && this.#session === session
    if (!session || !ownsKey()) return
    const valid = this.#sessionIsCurrent()
    // The registered-field resolver may synchronously destroy the editor,
    // switch mode or install a new Slash query while returning old metadata.
    if (!ownsKey()) return
    if (!valid) {
      this.close()
      return
    }
    const owner = this.#reconciler.resolveEditableTarget(event.target)
    if (!ownsKey()) return
    if (
      !owner
      || owner.blockId !== session.blockId
      || owner.fieldKey !== session.fieldKey
    ) {
      this.close()
      return
    }
    const key = event.key
    if (!ownsKey()) return

    if (key === 'ArrowDown' || key === 'ArrowUp') {
      event.preventDefault()
      event.stopPropagation()
      if (!ownsKey() || !this.#filtered.length) return
      const direction = key === 'ArrowDown' ? 1 : -1
      this.#setActive((this.#activeIndex + direction + this.#filtered.length) % this.#filtered.length, ownsKey)
      return
    }
    if (key === 'Enter' || key === 'Tab') {
      event.preventDefault()
      event.stopPropagation()
      if (ownsKey()) this.#select(this.#activeIndex)
      return
    }
    if (key === 'Escape') {
      event.preventDefault()
      event.stopPropagation()
      if (!ownsKey()) return
      const version = this.#itemsVersion
      this.close()
      // close() mutates the DOM and can fire reentrant callbacks. Escape
      // owns no author command after a successor, mode change or teardown.
      if (this.#controller.signal.aborted || this.#runtime.readOnly
        || this.#runtime.modeEpoch !== modeEpoch
        || this.#session !== null || this.#itemsVersion !== version + 1) return
      const point = { blockId: session.blockId, fieldKey: session.fieldKey, offset: session.start }
      const focusVersion = this.#readNativeFocusVersion()
      const ownsCaret = () => !this.#controller.signal.aborted && !this.#runtime.readOnly
        && this.#runtime.modeEpoch === modeEpoch && this.#session === null
        && this.#readNativeFocusVersion() === focusVersion
      this.#runtime.interact('slash.cancel', () => this.#runtime.replaceRichText(
        session.blockId,
        session.fieldKey,
        { start: session.start, end: session.end },
        { kind: 'text', text: '' },
      ), () => ({ anchor: point, focus: { ...point } }))
      if (!ownsCaret()) return
      this.#view.reconcileInteraction()
      if (!ownsCaret()) return
      this.#selection.setCaret(session.blockId, {
        fieldKey: session.fieldKey,
        offset: session.start,
      })
      return
    }
    if (key === 'Backspace' && ownsKey() && session.query === '') {
      this.close()
    }
  }

  #onSelectionChange() {
    const session = this.#session
    const version = this.#itemsVersion
    if (!session || this.#controller.signal.aborted) return
    const valid = this.#sessionIsCurrent()
    // Field resolution can publish a successor while checking this selection.
    if (!valid && this.#session === session && this.#itemsVersion === version
      && !this.#controller.signal.aborted) this.close()
  }

  #onFocusOut(event) {
    const session = this.#session
    const modeEpoch = this.#runtime.modeEpoch
    if (!session || this.#controller.signal.aborted) return
    const next = event.relatedTarget
    // Focusout accessors/DOM containment can synchronously destroy the menu
    // or publish a newer Slash query. The old event only owns its own session.
    const stillCurrent = () => !this.#controller.signal.aborted
      && this.#session === session && this.#runtime.modeEpoch === modeEpoch
    if (!stillCurrent()) return
    const retained = next && (session.element.contains(next) || this.#menu.contains(next))
    if (!stillCurrent() || retained) return
    this.close()
  }

  #filter(query) {
    const value = String(query ?? '').toLocaleLowerCase()
    this.#filtered = value
      ? this.#items.filter(item => item.search.includes(value))
      : [...this.#items]
    this.#activeIndex = Math.min(this.#activeIndex, Math.max(0, this.#filtered.length - 1))
    this.#render()
  }

  #setActive(index, owns) {
    const version = this.#itemsVersion
    const current = () => this.#itemsVersion === version && owns() && this.#itemsVersion === version
    if (!current() || index === this.#activeIndex) return
    this.#activeIndex = index
    // Highlight changes retain the actual pointer target. Only a new query
    // or a retired session replaces items and revokes their event handlers.
    for (const [itemIndex, element] of Array.from(this.#menu.children).entries()) {
      if (!current()) return
      element.classList.toggle('oe-slash-menu__item--active', itemIndex === index)
    }
    if (current()) this.#menu.children[index]?.scrollIntoView?.({ block: 'nearest' })
  }

  #render() {
    if (this.#controller.signal.aborted || !this.#session) return
    const version = ++this.#itemsVersion
    const session = this.#session
    const modeEpoch = this.#runtime.modeEpoch
    const ownsItems = () => (
      this.#session === session
      && this.#itemsVersion === version
      && !this.#controller.signal.aborted && !this.#runtime.readOnly
      && this.#runtime.modeEpoch === modeEpoch
      // Item rendering rechecks ownership; input already read the query.
      && this.#sessionIsCurrent({ verifyQuery: false })
      // The native field resolver itself may have retired this menu.
      && this.#session === session && this.#itemsVersion === version
      && !this.#controller.signal.aborted && !this.#runtime.readOnly
      && this.#runtime.modeEpoch === modeEpoch
    )
    this.#menu.replaceChildren()
    if (!ownsItems()) return
    if (!this.#filtered.length) {
      const empty = this.#document.createElement('li')
      empty.className = 'oe-slash-menu__empty'
      empty.setAttribute('role', 'none')
      empty.textContent = this.#t('slash.noResults', 'No results')
      if (!ownsItems()) return
      this.#menu.appendChild(empty)
      return
    }

    this.#filtered.forEach((item, index) => {
      if (!ownsItems()) return
      const element = this.#document.createElement('li')
      element.className = 'oe-slash-menu__item'
      if (index === this.#activeIndex) element.classList.add('oe-slash-menu__item--active')
      element.setAttribute('role', 'menuitem')
      element.tabIndex = -1

      const icon = this.#document.createElement('span')
      icon.className = 'oe-slash-menu__icon'
      setTrustedHtml(icon, item.icon)
      const label = this.#document.createElement('span')
      label.className = 'oe-slash-menu__label'
      label.textContent = item.label
      element.append(icon, label)
      if (!ownsItems()) return

      element.addEventListener('mousedown', event => {
        event.preventDefault()
        event.stopPropagation()
        if (ownsItems()) this.#select(index)
      }, { signal: this.#controller.signal })
      element.addEventListener('mousemove', () => {
        this.#setActive(index, ownsItems)
      }, { signal: this.#controller.signal })
      if (ownsItems()) this.#menu.appendChild(element)
    })
    if (ownsItems()) this.#menu.children[this.#activeIndex]?.scrollIntoView?.({ block: 'nearest' })
  }

  #select(index) {
    const session = this.#session
    const item = this.#filtered[index]
    const modeEpoch = this.#runtime.modeEpoch
    if (!session || !item || !this.#sessionIsCurrent()) return
    if (this.#controller.signal.aborted || this.#runtime.readOnly
      || this.#runtime.modeEpoch !== modeEpoch || this.#session !== session) return
    const version = this.#itemsVersion
    this.close()
    // A menu clear callback can synchronously destroy this editor or open a
    // new menu. Only the old completed menu's *exact* close permits its edit.
    const ownsCommand = () => !this.#controller.signal.aborted
      && !this.#runtime.readOnly && this.#runtime.modeEpoch === modeEpoch
      && this.#session === null && this.#itemsVersion === version + 1
    if (!ownsCommand()) return

    if (item.kind === 'inline') {
      const restored = this.#selection.restore({
        anchor: { blockId: session.blockId, fieldKey: session.fieldKey, offset: session.start },
        focus: { blockId: session.blockId, fieldKey: session.fieldKey, offset: session.end },
      })
      // A native selection restore may trigger focus/selection listeners that
      // retire the exact authoring owner before inline insertion can begin.
      if (restored && ownsCommand()) this.#inlineCommands.insert(item.type)
      return
    }

    const focusVersion = this.#readNativeFocusVersion()
    const ownsPresentation = () => ownsCommand() && this.#readNativeFocusVersion() === focusVersion
    const id = this.#runtime.interact('slash.block', () => this.#runtime.applySlashBlockCommand(
      session.blockId,
      session.fieldKey,
      { start: session.start, end: session.end },
      { type: item.type, ...(item.toolboxItemId ? { toolboxItemId: item.toolboxItemId } : {}) },
    ), blockId => {
      if (!blockId) return null
      const field = this.#reconciler.getEditableFields(blockId)[0]
      const point = { blockId, fieldKey: field?.key ?? '', offset: 0 }
      return { anchor: point, focus: { ...point } }
    })
    if (!id || !ownsPresentation()) return
    this.#view.reconcileInteraction()
    if (!ownsPresentation()) return
    this.#view.setCurrent(id)
    if (!ownsPresentation() || this.#view.currentId !== id) return
    const generation=this.#runtime.generation,revision=this.#runtime.revision
    const mounted=this.#view.element(id)
    queueMicrotask(()=>{
      if(this.#controller.signal.aborted||this.#runtime.readOnly
        ||generation!==this.#runtime.generation||revision!==this.#runtime.revision
        ||modeEpoch!==this.#runtime.modeEpoch||!this.#runtime.has(id)
        ||!mounted||this.#view.element(id)!==mounted||this.#view.currentId!==id
        ||this.#readNativeFocusVersion()!==focusVersion)return
      this.#view.focus(id,{offset:'start'})
    })
  }

  #sessionIsCurrent({ verifyQuery = true } = {}) {
    const session = this.#session
    const modeEpoch = this.#runtime.modeEpoch
    const owns = () => !this.#controller.signal.aborted && !this.#runtime.readOnly
      && this.#session === session && this.#runtime.modeEpoch === modeEpoch
    if (!session || !owns() || !session.element.isConnected
      || !this.#root.contains(session.element) || !owns()) return false
    const field = this.#reconciler.getEditableField(session.blockId, session.fieldKey)
    if (!owns() || field?.element !== session.element) return false
    const native = this.#window?.getSelection?.()
    const node = native?.focusNode, offset = native?.focusOffset
    if (!owns() || !native?.isCollapsed || !native.rangeCount || !node
      || !session.element.contains(node) || !owns()) return false
    const position = getTextOffset(session.element, node, offset)
    if (!owns() || position !== session.end) return false
    // A host edit can retain the caret position while replacing the query.
    if (verifyQuery && !this.#textBeforeCaret(session.element, node, offset).endsWith('/' + session.query)) return false
    return owns() && native.isCollapsed && native.focusNode === node && native.focusOffset === offset
  }

  #textBeforeCaret(element, node, offset) {
    const range = this.#document.createRange()
    range.selectNodeContents(element)
    try {
      range.setEnd(node, offset)
      return range.toString()
    } catch {
      return ''
    }
  }

  #position() {
    const session = this.#session
    if (!session || this.#menu.style.display === 'none') return
    const start = findNodeAtOffset(session.element, session.start, 'start')
    const end = findNodeAtOffset(session.element, session.end, 'end')
    const range = this.#document.createRange()
    try {
      range.setStart(start.node, start.offset)
      range.setEnd(end.node, end.offset)
    } catch {
      return
    }
    const rect = range.getClientRects()[0] ?? range.getBoundingClientRect()
    const rootRect = this.#root.getBoundingClientRect()
    const width = this.#menu.offsetWidth || 240
    const viewportWidth = this.#window?.innerWidth ?? rootRect.right
    const left = Math.min(
      Math.max(0, viewportWidth - rootRect.left - width),
      Math.max(0, rect.left - rootRect.left),
    )
    const below = rect.bottom - rootRect.top + 6
    const menuHeight = this.#menu.offsetHeight || 280
    const viewportHeight = this.#window?.innerHeight ?? rootRect.bottom
    const top = rect.bottom + menuHeight <= viewportHeight
      ? below
      : Math.max(0, rect.top - rootRect.top - menuHeight - 6)
    this.#menu.style.left = `${left}px`
    this.#menu.style.top = `${top}px`
  }
}
