import { convertedSelection, restoreConvertedSelection } from './conversionSelection.js'
import { positionInlineToolbarPopup } from '../shared/editorDom.js'
// @ts-check
import { handleMenuKeydown } from '../plugin-kit/index.js'
import { setTrustedHtml } from '../shared/sanitize/sanitizeHtml.js'
import { Tooltip } from './Tooltip.js'
import { prepareSettingsActions } from './SettingsActions.js'
import { InlineToolMounts } from './InlineToolMounts.js'
import { InlineSelectionAuthority } from './InlineSelectionAuthority.js'
import { synchronousResult } from '../shared/synchronousResult.js'
import { shortcutKey } from '../shared/shortcutKey.js'
import { getTextOffset } from '../shared/textOffset.js'
import { ICON_DOWN, ICON_SEARCH } from './icons.js'

function matchesShortcut(combo, event) {
  if (!combo || typeof combo !== 'string') return false
  const parts = combo.split('+')
  const key = parts.at(-1)?.toLowerCase()
  if (!key || shortcutKey(event) !== key) return false
  const mod = event.ctrlKey === true || event.metaKey === true
  if (parts.includes('Mod') !== mod) return false
  if (parts.includes('Shift') !== (event.shiftKey === true)) return false
  if (parts.includes('Alt') !== (event.altKey === true)) return false
  return true
}

function cloneBookmark(bookmark) {
  if (!bookmark?.anchor || !bookmark?.focus) return null
  return {
    anchor: { ...bookmark.anchor },
    focus: { ...bookmark.focus },
    ...(bookmark.conversionCaret ? { conversionCaret: true } : {}),
  }
}

function sameBookmark(left, right) {
  const samePoint = (a, b) => Boolean(a && b && a.blockId === b.blockId
    && a.fieldKey === b.fieldKey && a.offset === b.offset)
  return Boolean(left && right && samePoint(left.anchor, right.anchor)
    && samePoint(left.focus, right.focus)
    && Boolean(left.conversionCaret) === Boolean(right.conversionCaret))
}

export class InlineToolbar {
  #root
  #runtime
  #registry
  #reconciler
  #selection
  #selectionPort
  #view
  #tools
  #toolMounts
  #mountStates = []
  #activeFormattingTool = null
  #expectedOwnSelection = null
  #reportError
  #buttonIcons = new Map()
  #translate
  #tooltip
  #element
  #buttonsPanel
  #actions = null
  #actionsToolType = null
  #panelSelection = null
  #inFormattingMutation = false
  /** @type {((event: KeyboardEvent) => void) | null} */
  #actionKeydown = null
  #actionVersion = 0
  #buttons = new Map()
  #range = null
  #bookmark = null
  #blockId = null
  #fieldKey = null
  #destroyed = false
  #readOnly = false
  #onSelectionChange
  #onMouseUp
  #onResize
  #pendingDragSelection = false
  #documentClick
  #documentFocus
  #documentKeyDown
  #controlHandoff = null
  #controlHandoffTimer = null
  #focusVersion = 0
  #ownedFocus = null
  #selectionVersion = 0

  #typeSelect
  #typeName
  #typeDropdown
  #typeVersion = 0
  #typeBookmark = null

  #controlDivider
  #controlSelect
  #controlLabel
  #controlDropdown
  #controlVersion = 0
  #controlsSelection = null
  #controlsToken = null
  #controlBlockId = null

  constructor({ root, runtime, registry, reconciler, selection, selectionPort = null, view, tools = [], translate = (_key, fallback = '') => fallback, reportError = (_code, _error) => {} }) {
    this.#root = root
    this.#runtime = runtime
    this.#registry = registry
    this.#reconciler = reconciler
    this.#selection = selection
    this.#selectionPort = selectionPort
    this.#view = view
    this.#reportError = reportError
    this.#toolMounts = new InlineToolMounts(tools, runtime, error => this.#reportError('cleanup.failed', error))
    this.#tools = this.#toolMounts.tools
    this.#translate = translate
    this.#readOnly = runtime.readOnly

    try {
    const document = root.ownerDocument
    this.#element = document.createElement('div')
    this.#element.className = 'oe-inline-toolbar'
    this.#element.style.display = 'none'
    this.#buttonsPanel = document.createElement('div')
    this.#buttonsPanel.className = 'oe-inline-toolbar__panel'
    this.#element.append(this.#buttonsPanel)
    root.append(this.#element)
    // Keyboard focus continues an already authorized author interval; it
    // cannot mint a new bookmark from a button's retained native Selection.
    this.#controlsSelection = new InlineSelectionAuthority({
      root, runtime, reconciler,
      lease: () => this.#selectionVersion,
      readSelection: () => {
        const native = document.defaultView?.getSelection?.()
        const handoff = this.#controlHandoff
        if (handoff?.owner && !this.#heldControlHandoff(handoff, native)) {
          this.#controlsToken = null
          this.#clearControlHandoff()
          return null
        }
        const nativeRange = native?.rangeCount && !native.isCollapsed ? native.getRangeAt(0) : null
        // Restoring a local range may leave a logical projection behind.
        // A newer native selection must still revoke that exact interval.
        const local = this.#bookmark?.anchor.blockId === this.#bookmark?.focus.blockId
          && this.#bookmark?.anchor.fieldKey === this.#bookmark?.focus.fieldKey
          && !this.#bookmark?.conversionCaret
        const range = local ? nativeRange : this.#selectionPort?.range ?? nativeRange
        const bookmark = this.#bookmark
        // WebKit can clear Selection on a native keyboard focus transfer.
        // Only a previously validated, directly handed-off token may use the
        // retained range. Empty Selection alone never authorizes a command.
        if (local && !nativeRange && this.#hasControlHandoff(native)) {
          return { range: this.#range, bookmark }
        }
        if (!range || !bookmark) return null
        if (local) {
          // Range orders its boundaries regardless of the native gesture's
          // direction. A reversed selection with the same extent must not
          // authorize a previously issued token before selectionchange runs.
          const { anchorNode, anchorOffset, focusNode, focusOffset } = native
          const active = document.activeElement
          const field = this.#reconciler.getEditableField(bookmark.anchor.blockId, bookmark.anchor.fieldKey)
          if (!field || field.mode !== 'rich-text' || !anchorNode || !focusNode
            || !field.element.contains(anchorNode) || !field.element.contains(focusNode)
            || getTextOffset(field.element, anchorNode, anchorOffset) !== bookmark.anchor.offset
            || getTextOffset(field.element, focusNode, focusOffset) !== bookmark.focus.offset
            || native.anchorNode !== anchorNode || native.anchorOffset !== anchorOffset
            || native.focusNode !== focusNode || native.focusOffset !== focusOffset
            || document.activeElement !== active || this.#bookmark !== bookmark) return null
        }
        return { range, bookmark }
      },
      restoreSelection: bookmark => this.#restoreSelection(bookmark),
      canAccess: () => !this.#destroyed && !this.#readOnly
        && this.#runtime.canAccessFormattingSelection?.() === true,
    })

    this.#typeSelect = document.createElement('button')
    this.#typeSelect.type = 'button'
    this.#typeSelect.className = 'oe-inline-toolbar__type-select'
    this.#typeSelect.setAttribute('aria-haspopup', 'menu')
    this.#typeSelect.setAttribute('aria-expanded', 'false')
    this.#typeName = document.createElement('span')
    this.#typeName.className = 'oe-inline-toolbar__type-name'
    const chevron = document.createElement('span')
    chevron.className = 'oe-inline-toolbar__type-chevron'
    chevron.setAttribute('aria-hidden', 'true')
    setTrustedHtml(chevron, ICON_DOWN)
    this.#typeSelect.append(this.#typeName, chevron)
    this.#buttonsPanel.append(this.#typeSelect)

    this.#typeDropdown = document.createElement('ul')
    this.#typeDropdown.className = 'oe-inline-toolbar__type-dropdown'
    this.#typeDropdown.setAttribute('role', 'menu')
    this.#typeDropdown.style.display = 'none'
    this.#element.append(this.#typeDropdown)

    this.#controlDivider = document.createElement('span')
    this.#controlDivider.className = 'oe-inline-toolbar__divider'
    this.#controlDivider.hidden = true
    this.#controlSelect = document.createElement('button')
    this.#controlSelect.type = 'button'
    this.#controlSelect.className = 'oe-inline-toolbar__level-select'
    this.#controlSelect.setAttribute('aria-haspopup', 'menu')
    this.#controlSelect.setAttribute('aria-expanded', 'false')
    this.#controlSelect.hidden = true
    this.#controlLabel = document.createElement('span')
    this.#controlLabel.className = 'oe-inline-toolbar__level-label'
    const controlChevron = document.createElement('span')
    controlChevron.className = 'oe-inline-toolbar__type-chevron'
    controlChevron.setAttribute('aria-hidden', 'true')
    setTrustedHtml(controlChevron, ICON_DOWN)
    this.#controlSelect.append(this.#controlLabel, controlChevron)
    this.#buttonsPanel.append(this.#controlDivider, this.#controlSelect)

    this.#controlDropdown = document.createElement('div')
    this.#controlDropdown.className = 'oe-inline-toolbar__level-dropdown'
    this.#controlDropdown.setAttribute('role', 'menu')
    this.#controlDropdown.style.display = 'none'
    this.#element.append(this.#controlDropdown)

    this.#typeSelect.addEventListener('mousedown', event => {
      if (this.#destroyed) return
      event.preventDefault()
      if (this.#typeDropdown.style.display === 'none') this.#typeBookmark = cloneBookmark(this.#selectionPort?.bookmark ?? this.#selection.capture())
    })
    this.#typeSelect.addEventListener('click', event => {
      if (this.#destroyed) return
      event.preventDefault()
      event.stopPropagation()
      if (this.#typeDropdown.style.display === 'none') this.#openTypeDropdown()
      else {
        const bookmark = this.#typeBookmark
        this.#closeTypeDropdown()
        this.#restoreSelection(bookmark)
      }
    })
    this.#typeDropdown.addEventListener('keydown', event => {
      if (this.#destroyed) return
      handleMenuKeydown(event, this.#typeDropdown, {
        onEscape: () => {
          const bookmark = this.#typeBookmark
          this.#closeTypeDropdown()
          this.#restoreSelection(bookmark)
          this.#typeSelect.focus()
        },
        itemSelector: '[role="menuitem"]:not([style*="display: none"])',
      })
    })

    this.#controlSelect.addEventListener('mousedown', event => {
      if (this.#destroyed) return
      event.preventDefault()
    })
    this.#controlSelect.addEventListener('click', event => {
      if (this.#destroyed) return
      event.preventDefault()
      event.stopPropagation()
      if (this.#controlDropdown.style.display === 'none') this.#openControlDropdown()
      else {
        const bookmark = this.#controlSelectionBookmark()
        this.#closeControlDropdown()
        this.#restoreSelection(bookmark)
      }
    })
    this.#controlSelect.addEventListener('keydown', event => {
      if (this.#destroyed) return
      if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return
      event.preventDefault()
      event.stopPropagation()
      if (this.#controlDropdown.style.display === 'none') this.#openControlDropdown()
      const items = /** @type {HTMLElement[]} */ ([...this.#controlDropdown.querySelectorAll('[role^="menuitem"]:not(:disabled)')])
      const target = event.key === 'ArrowUp' ? items.at(-1) : items[0]
      target?.focus()
    })
    this.#controlDropdown.addEventListener('keydown', event => {
      if (this.#destroyed) return
      handleMenuKeydown(event, this.#controlDropdown, {
        onEscape: () => {
          const version = this.#controlVersion
          const bookmark = this.#controlSelectionBookmark()
          if (this.#destroyed || version !== this.#controlVersion) return
          const handoff = this.#controlHandoff
          const document = this.#root.ownerDocument
          if (bookmark && handoff?.owner && this.#controlDropdown.contains(handoff.owner)
            && this.#heldControlHandoff(handoff, document.defaultView?.getSelection?.())) {
            // Keep the admitted keyboard interval while moving between owned
            // controls. Focusing the author field and then the trigger would
            // retire this handoff in engines that clear Selection on focus.
            // Transfer focus before removing the currently focused menu item.
            this.#controlSelect.focus()
            if (!this.#destroyed && version === this.#controlVersion) this.#closeControlDropdown()
            return
          }
          this.#closeControlDropdown()
          this.#restoreSelection(bookmark)
          this.#controlSelect.focus()
        },
        itemSelector: '[role^="menuitem"]:not(:disabled)',
      })
    })

    this.#tooltip = new Tooltip(root)
    for (const tool of this.#tools) {
      const button = document.createElement('button')
      button.type = 'button'
      button.className = 'oe-inline-tool'
      button.dataset.tool = tool.type
      button.setAttribute('aria-label', tool.title ?? tool.type)
      this.#tooltip.bind(button, () => button.getAttribute('aria-label') ?? tool.type, tool.shortcut)
      setTrustedHtml(button, tool.icon)
      this.#buttonIcons.set(tool.type, tool.icon)
      button.addEventListener('mousedown', event => {
        if (this.#destroyed) return
        event.preventDefault()
        event.stopPropagation()
      })
      button.addEventListener('click', event => {
        if (this.#destroyed) return
        event.preventDefault()
        event.stopPropagation()
        this.openTool(tool.type)
      })
      this.#buttonsPanel.append(button)
      this.#buttons.set(tool.type, button)

      const mount = { active: false, revoked: false, port: null }
      this.#mountStates.push(mount)
      const scoped = new InlineSelectionAuthority({
        root: this.#root,
        runtime: this.#runtime,
        reconciler: this.#reconciler,
        readSelection: () => {
          const native = this.#root.ownerDocument.defaultView?.getSelection()
          const range = native && !native.isCollapsed && native.rangeCount
            ? native.getRangeAt(0) : null
          const current = range && this.#root.contains(range.startContainer)
            && this.#root.contains(range.endContainer) ? range : null
          // A selected range spanning editables has a core-owned logical
          // representation. Native Selection may only expose the clipped
          // focused field, so it must not supersede that authorized range.
          const stored = this.#selectionPort?.range ?? null
          return {
            range: stored ?? current ?? this.#range,
            bookmark: cloneBookmark(this.#selectionPort?.bookmark
              ?? (current ? this.#selection.capture() : this.#bookmark)),
          }
        },
        restoreSelection: bookmark => this.#restoreSelection(bookmark),
        lease: () => this.#selectionVersion,
        canAccess: () => mount.active && !mount.revoked && !this.#readOnly && !this.#destroyed
          && this.#runtime.canAccessFormattingSelection(
            this.#inFormattingMutation && this.#activeFormattingTool === tool.type),
        isMutating: () => this.#inFormattingMutation && this.#activeFormattingTool === tool.type,
      })
      mount.port = scoped

      const port = Object.freeze({
        get range() { return scoped.range },
        capture: range => scoped.capture(range),
        isValid: token => scoped.isValid(token),
        restore: (token, options) => scoped.restore(token, options),
      })
      const mutate = (token, operation) => {
        if (!mount.active || mount.revoked) throw new Error('Inline tool mutation context is not active')
        if (!token || !scoped.isValid(token)) return undefined
        if (typeof operation !== 'function') throw new TypeError('Inline formatting operation must be a function')
        const range = scoped.range
        if (!range || !scoped.restore(token)) return undefined
        const lease = this.#selectionVersion
        return this.#mutate(range, () => operation(scoped.range ?? range), tool.type, lease)
      }
      this.#toolMounts.start(tool, port, button, {
        mutate,
        restoreSelection: token => {
          if (!mount.active || mount.revoked || !token || !scoped.isValid(token)) return false
          return scoped.restore(token)
        },
      }, () => {
        mount.active = false
        mount.revoked = true
        scoped.revoke()
      })
    }

    this.#onSelectionChange = () => {
      if (this.#destroyed) return
      const handoff = this.#controlHandoff
      if (handoff?.owner) {
        if (this.#heldControlHandoff(handoff, document.defaultView?.getSelection?.())) return
        this.#controlsToken = null
      }
      this.#clearControlHandoff()
      if (this.#element.contains(document.activeElement)) return
      // Native selectionchange is queued. A notification for the range we
      // just restored as the result of our own action must not retire it.
      if (this.#matchesExpectedOwnSelection()) return
      this.#expectedOwnSelection = null
      this.#selectionVersion++
      this.#closeActions()
      this.#closeTypeDropdown()
      this.#closeControlDropdown()
      this.#refreshFromSelection()
    }
    document.addEventListener('selectionchange', this.#onSelectionChange)
    this.#onMouseUp = () => {
      if (this.#destroyed || !this.#pendingDragSelection) return
      this.#pendingDragSelection = false
      this.#refreshFromSelection()
    }
    document.addEventListener('mouseup', this.#onMouseUp)
    this.#onResize = () => {
      if (this.#destroyed || !this.#range || this.#element.style.display === 'none') return
      this.#position(this.#range)
      if (this.#typeSelect.getAttribute('aria-expanded') === 'true') {
        positionInlineToolbarPopup(this.#typeDropdown, this.#element, this.#typeSelect)
      }
      if (this.#controlSelect.getAttribute('aria-expanded') === 'true') {
        positionInlineToolbarPopup(this.#controlDropdown, this.#element, this.#controlSelect)
      }
      for (const popup of this.#element.querySelectorAll(':scope > [data-oe-inline-menu]')) {
        if (document.defaultView && popup instanceof document.defaultView.HTMLElement && popup.offsetWidth > 0) {
          positionInlineToolbarPopup(popup, this.#element)
        }
      }
    }
    document.defaultView?.addEventListener('resize', this.#onResize)
    this.#documentClick = event => {
      if (this.#destroyed) return
      if (this.#element.contains(event.target)) return
      if (this.#controlHandoff) this.#controlsToken = null
      this.#clearControlHandoff()
      this.#closeTypeDropdown()
      this.#closeControlDropdown()
    }
    document.addEventListener('mousedown', this.#documentClick, true)
    this.#documentFocus = event => {
      if (this.#destroyed) return
      const owner = this.#ownedFocus
      // An owned restoration may visit both ends of a retained range. Its
      // scope expires at the canonical revision change, before commit observers.
      let owned = false
      if (owner?.generation === this.#runtime.generation && owner?.revision === this.#runtime.revision) {
        try { owned = owner.accepts(event.target) } catch {}
      }
      const previousFocusVersion = this.#focusVersion
      if (!owned) this.#focusVersion++
      this.#observeControlHandoff(event, previousFocusVersion)
      // A type menu owns only the author interval with which it opened and
      // its own controls. A different focus owner retires the menu even
      // before the browser delivers a queued selectionchange notification.
      if (this.#typeBookmark && !this.#element.contains(event.target)) this.#closeTypeDropdown()
      if (!this.#root.contains(event.target)) this.#controlsToken = null
    }
    document.addEventListener('focusin', this.#documentFocus, { capture: true })
    this.#documentKeyDown = event => this.#prepareKeyboardHandoff(event)
    document.addEventListener('keydown', this.#documentKeyDown, { capture: true })
    this.#controlsSelection.activate()
    for (const mount of this.#mountStates) {
      mount.active = true
      mount.port?.activate()
    }
    } catch (error) {
      this.#releaseResources()
      throw error
    }
  }

  setReadOnly(value) {
    if (this.#destroyed) return
    this.#readOnly = value === true
    this.#clearControlHandoff()
    this.#selectionVersion++
    this.#typeVersion++
    this.#controlVersion++
    if (this.#readOnly) this.hide()
  }

  handleShortcut(event) {
    if (this.#destroyed || this.#readOnly || event.defaultPrevented) return false
    const tool = this.#tools.find(candidate => matchesShortcut(candidate.shortcut, event))
    if (!tool || this.#buttons.get(tool.type)?.disabled) return false
    if (!this.#resolveFormattingSelection()) {
      if (!this.#selectionPort?.active) return false
      // Browser formatting must not partially edit an ineligible mixed range.
      event.preventDefault?.()
      return true
    }
    event.preventDefault?.()
    this.openTool(tool.type)
    return true
  }

  openTool(type) {
    if (this.#readOnly || this.#destroyed) return false
    this.#tooltip.hide()
    const tool = this.#tools.find(candidate => candidate.type === type)
    if (!tool || this.#buttons.get(type)?.disabled) return false
    // A toolbar button may retain the author's native Range, but cannot
    // capture a fresh logical selection. Resume only its already validated
    // interval, restoring author focus before the tool captures its own token.
    if (this.#element.contains(this.#root.ownerDocument.activeElement)
      && (!this.#controlsToken || !this.#controlsSelection.restore(this.#controlsToken))) return false
    const selection = this.#resolveFormattingSelection()
    if (!selection) return false
    const allowed = this.#allowedTools(selection.blockIds)
    if (allowed && !allowed.has(type)) return false

    if (tool.renderActions) {
      this.#closeActions()
      const range = selection.range.cloneRange()
      const lease = this.#selectionVersion
      const actionLease = this.#actionVersion
      const generation = this.#runtime.generation
      let expectedRevision = this.#runtime.revision
      let panelMounted = false
      let owners = selection.blockIds.map(blockId => ({ blockId, element: this.#view.element(blockId) }))
      const isCurrent = () => !this.#destroyed && !this.#readOnly
        && expectedRevision === this.#runtime.revision
        && lease === this.#selectionVersion && actionLease === this.#actionVersion
        && generation === this.#runtime.generation
        && (!panelMounted || this.#actions?.parentNode === this.#element)
        && owners.every(owner => owner.element === this.#view.element(owner.blockId))
      let panelBookmark = cloneBookmark(selection.bookmark)
      let panelRange = range
      const panelPort = new InlineSelectionAuthority({
        root: this.#root,
        runtime: this.#runtime,
        reconciler: this.#reconciler,
        readSelection: () => ({ range: panelRange, bookmark: panelBookmark }),
        restoreSelection: bookmark => {
          if (!this.#restoreSelection(bookmark) || !isCurrent()) return false
          // Native Range boundaries move when wrappers are removed. Once this
          // same panel restores its logical selection, replace that obsolete
          // DOM view without issuing a new token or changing its provenance.
          const restoredRange = panelPort.resolveOwnResult(bookmark)
          if (!restoredRange || !isCurrent()) return false
          panelRange = restoredRange
          return true
        },
        lease: () => this.#selectionVersion,
        canAccess: () => isCurrent() && this.#runtime.canAccessFormattingSelection(this.#inFormattingMutation),
        isMutating: () => this.#inFormattingMutation,
      })
      panelPort.activate()
      let panelToken = panelPort.capture(range)
      if (!panelToken) {
        panelPort.revoke()
        return false
      }
      this.#panelSelection = panelPort
      const refreshPanelToken = (acceptedBookmark = panelBookmark) => {
        if (!isCurrent()) return
        // Model-first controls do not edit the native selection. Reusing the
        // currently focused toolbar button's collapsed selection would replace
        // the original author range with a caret and retire a valid panel.
        panelBookmark = cloneBookmark(acceptedBookmark)
        panelRange = panelPort.resolveOwnResult(panelBookmark)
        panelToken = panelRange && !panelRange.collapsed ? panelPort.capture() : null
      }
      const closePanel = () => {
        if (!isCurrent()) return
        const restored = panelToken && panelPort.restore(panelToken)
        this.#closeActions()
        if (restored) this.show()
      }
      let panel
      try {
        panel = synchronousResult(tool.renderActions({
          get range() { return panelPort.range },
          mutate: operation => {
            if (!isCurrent() || !panelToken || typeof operation !== 'function') return undefined
            const currentRange = panelPort.range
            if (!currentRange) return undefined
            const panelFocus = /** @type {HTMLElement | null} */ (this.#root.ownerDocument.activeElement)
            if (!panelPort.restore(panelToken)) return undefined
            const focusVersion = this.#focusVersion
            let result
            try {
              result = this.#mutate(currentRange, () => operation(currentRange), tool.type, lease)
            } finally {
              // A synchronous owner-driven range restoration must not let a
              // queued selectionchange retire the panel whose control held focus.
              if (this.#canPresent(focusVersion) && panelFocus?.isConnected && this.#element.contains(panelFocus)) {
                this.#withOwnedFocus(target => target === panelFocus, () => panelFocus.focus({ preventScroll: true }))
              }
            }
            if (!this.#canPresent(focusVersion)) {
              if (this.#panelSelection === panelPort) this.#closeActions()
              return result
            }
            if (lease !== this.#selectionVersion || generation !== this.#runtime.generation
              || !selection.blockIds.every(blockId => this.#runtime.has(blockId))) return result
            owners = selection.blockIds.map(blockId => ({ blockId, element: this.#view.element(blockId) }))
            expectedRevision = this.#runtime.revision
            refreshPanelToken(this.#selectionPort?.bookmark ?? this.#selection.capture() ?? panelBookmark)
            return result
          },
          getTextAlign: () => isCurrent() && panelToken && panelPort.isValid(panelToken)
            ? this.#runtime.getTextAlign(selection.blockIds)
            : 'mixed',
          setTextAlign: value => {
            if (!isCurrent() || !panelToken || !panelPort.isValid(panelToken)) return false
            const focusVersion = this.#focusVersion
            const changed = this.#runtime.setTextAlign(selection.blockIds, value)
            if (!this.#canPresent(focusVersion)) {
              if (this.#panelSelection === panelPort) this.#closeActions()
              return changed
            }
            if (changed && lease === this.#selectionVersion && generation === this.#runtime.generation
              && selection.blockIds.every(blockId => this.#runtime.has(blockId))) {
              owners = selection.blockIds.map(blockId => ({ blockId, element: this.#view.element(blockId) }))
              expectedRevision = this.#runtime.revision
              refreshPanelToken()
            }
            return changed
          },
          restoreSelection: () => {
            if (isCurrent() && panelToken) return panelPort.restore(panelToken)
            return false
          },
          close: closePanel,
          backLabel: this.#translate('block.back', 'Back'),
          showTooltip: (anchor, label, shortcut) => {
            if (isCurrent()) this.#tooltip.show(anchor, label, shortcut)
          },
          hideTooltip: () => { if (isCurrent()) this.#tooltip.hide() },
        }), error => this.#reportError('command.failed', error))
      } catch (error) {
        if (actionLease === this.#actionVersion) this.#closeActions()
        throw error
      }
      if (!isCurrent()) {
        if (this.#panelSelection === panelPort) this.#closeActions()
        return false
      }
      if (panel) {
        this.#actionKeydown = event => {
          if (event.defaultPrevented || event.key !== 'Escape' || !isCurrent()) return
          event.preventDefault()
          event.stopPropagation()
          closePanel()
        }
        panel.addEventListener('keydown', this.#actionKeydown)
        this.#actions = panel
        this.#actionsToolType = tool.type
        this.#buttonsPanel.style.display = 'none'
        panelMounted = true
        this.#element.append(panel)
        // A connected callback can adopt the panel or retire its owner.
        if (isCurrent()) this.#show(selection)
        if (!isCurrent()) {
          if (this.#panelSelection === panelPort) this.#closeActions()
          return false
        }
        if (!panel.contains(panel.ownerDocument.activeElement)) {
          const control = /** @type {HTMLElement | null} */ (panel.querySelector(
            'input:not([type="hidden"]):not(:disabled), textarea:not(:disabled), select:not(:disabled)',
          ) ?? panel.querySelector('button:not(:disabled), [tabindex="0"]'))
          control?.focus({ preventScroll: true })
        }
        return true
      }
      this.#closeActions()
    }

    this.#mutate(selection.range, () => tool.toggle(selection), tool.type, this.#selectionVersion)
    this.#updateActiveStates()
    return true
  }

  show() {
    if (this.#destroyed) return
    const selection = this.#resolveSelection()
    if (selection) this.#show(selection)
  }

  hide() {
    if (this.#destroyed) return
    this.#tooltip.hide()
    this.#expectedOwnSelection = null
    this.#clearControlHandoff()
    this.#range = null
    this.#bookmark = null
    this.#controlsToken = null
    this.#blockId = null
    this.#fieldKey = null
    this.#element.style.display = 'none'
    this.#closeActions()
    this.#closeTypeDropdown()
    this.#closeControlDropdown()
  }

  destroy() {
    this.#releaseResources()
  }

  #releaseResources() {
    if (this.#destroyed) return
    this.#destroyed = true
    this.#expectedOwnSelection = null
    this.#typeVersion++
    this.#controlVersion++
    this.#selectionVersion++
    this.#controlsSelection?.revoke()
    this.#controlsToken = null
    for (const mount of this.#mountStates) {
      mount.active = false
      mount.revoked = true
      mount.port?.revoke()
    }

    const errors = []
    const release = operation => {
      try { operation() } catch (error) { errors.push(error) }
    }
    const document = this.#root.ownerDocument
    if (this.#onSelectionChange) release(() => document.removeEventListener('selectionchange', this.#onSelectionChange))
    if (this.#onMouseUp) release(() => document.removeEventListener('mouseup', this.#onMouseUp))
    if (this.#onResize) release(() => document.defaultView?.removeEventListener('resize', this.#onResize))
    if (this.#documentFocus) release(() => document.removeEventListener('focusin', this.#documentFocus, { capture: true }))
    if (this.#documentKeyDown) release(() => document.removeEventListener('keydown', this.#documentKeyDown, { capture: true }))
    release(() => this.#clearControlHandoff())
    if (this.#documentClick) release(() => document.removeEventListener('mousedown', this.#documentClick, true))

    // All started tool claims and callbacks are retired before cleanup hooks.
    release(() => this.#toolMounts?.destroy())
    if (this.#tooltip) release(() => this.#closeActions())
    if (this.#tooltip) release(() => this.#tooltip.destroy())
    if (this.#element) release(() => this.#element.remove())
    for (const error of errors) {
      try { this.#reportError('cleanup.failed', error) } catch {}
    }
  }

  /** A compact expected native presentation for the last accepted own
   * formatting result. It never carries persisted data or public authority.
   */
  #rememberOwnSelection() {
    const native = this.#root.ownerDocument.defaultView?.getSelection?.()
    if (!native?.anchorNode || !native.focusNode
      || !this.#root.contains(native.anchorNode)
      || !this.#root.contains(native.focusNode)) {
      this.#expectedOwnSelection = null
      return
    }
    this.#expectedOwnSelection = {
      generation: this.#runtime.generation,
      revision: this.#runtime.revision,
      anchorNode: native.anchorNode,
      anchorOffset: native.anchorOffset,
      focusNode: native.focusNode,
      focusOffset: native.focusOffset,
    }
  }

  #matchesExpectedOwnSelection() {
    const expected = this.#expectedOwnSelection
    if (!expected || expected.generation !== this.#runtime.generation
      || expected.revision !== this.#runtime.revision) return false
    const native = this.#root.ownerDocument.defaultView?.getSelection?.()
    return Boolean(native?.anchorNode && native.focusNode
      && expected.anchorNode === native.anchorNode
      && expected.anchorOffset === native.anchorOffset
      && expected.focusNode === native.focusNode
      && expected.focusOffset === native.focusOffset
      && this.#root.contains(native.anchorNode)
      && this.#root.contains(native.focusNode))
  }

  #refreshFromSelection() {
    if (this.#readOnly || this.#destroyed) return
    if (this.#selectionPort?.dragging) {
      // A toolbar above the growing range can intercept the next mouse move.
      this.#pendingDragSelection = true
      this.hide()
      return
    }
    if (this.#element.contains(this.#root.ownerDocument.activeElement)) return
    const selection = this.#resolveSelection()
    if (!selection) {
      this.hide()
      return
    }
    this.#show(selection)
  }

  #resolveSelection() {
    const native = this.#root.ownerDocument.defaultView?.getSelection()
    const projected = this.#selectionPort?.projected === true
    let stored = this.#selectionPort?.range ?? null
    // A verified logical projection owns the full directed interval. Its
    // native presentation intentionally contains only the anchor host.
    if (projected && !stored) return null
    const nativeRange = (
      native && !native.isCollapsed && native.rangeCount > 0
        ? native.getRangeAt(0)
        : null
    )
    const ownsNativeRange = nativeRange
      && this.#root.contains(nativeRange.startContainer)
      && this.#root.contains(nativeRange.endContainer)
    const range = projected || this.#selectionPort?.wholeBlockIds?.length
      ? stored
      : ownsNativeRange ? nativeRange : stored
    if (!range || range.collapsed) return null
    if (!this.#root.contains(range.startContainer) || !this.#root.contains(range.endContainer)) return null

    const start = this.#reconciler.resolveEditableTarget(range.startContainer)
    const end = this.#reconciler.resolveEditableTarget(range.endContainer)
    if (!start || !end) return null

    if (
      !projected && ownsNativeRange
      && (start.blockId !== end.blockId || start.fieldKey !== end.fieldKey)
      && this.#selectionPort?.activate
    ) {
      this.#selectionPort.activate(range)
    } else if (!projected && ownsNativeRange && stored) {
      this.#selectionPort?.deactivate?.()
      stored = null
    }

    const bookmark = cloneBookmark(this.#selectionPort?.bookmark ?? this.#selection.capture())
    if (!bookmark?.anchor || !bookmark?.focus) return null
    const blockIds = this.#blockIdsBetween(bookmark.anchor.blockId, bookmark.focus.blockId)
    if (!blockIds.length) return null

    const resolvedRange = this.#selectionPort?.range ?? range
    return {
      range: resolvedRange.cloneRange(),
      bookmark,
      blockIds,
      blockId: bookmark.anchor.blockId,
      fieldKey: bookmark.anchor.blockId === bookmark.focus.blockId
        && bookmark.anchor.fieldKey === bookmark.focus.fieldKey
        ? bookmark.focus.fieldKey
        : null,
      sameBlock: bookmark.anchor.blockId === bookmark.focus.blockId,
      sameField: bookmark.anchor.blockId === bookmark.focus.blockId
        && bookmark.anchor.fieldKey === bookmark.focus.fieldKey,
      text: resolvedRange.toString(),
    }
  }

  #blockIdsBetween(leftId,rightId){
    const left=this.#runtime.indexOf(leftId)
    const right=this.#runtime.indexOf(rightId)
    if(left<0||right<0)return []
    const from=Math.min(left,right)
    const to=Math.max(left,right)
    return this.#runtime.ids().slice(from,to+1)
  }

  #isBackward(bookmark) {
    const { anchor, focus } = bookmark
    if (anchor.blockId !== focus.blockId) {
      return this.#runtime.indexOf(anchor.blockId) > this.#runtime.indexOf(focus.blockId)
    }
    if (anchor.fieldKey !== focus.fieldKey) {
      const fields = this.#reconciler.getEditableFields(anchor.blockId)
      return fields.findIndex(field => field.key === anchor.fieldKey)
        > fields.findIndex(field => field.key === focus.fieldKey)
    }
    return anchor.offset > focus.offset
  }

  #formattingBlockIds(range, blockIds) {
    const result = []
    for (const id of blockIds) {
      const record = this.#runtime.get(id)
      const definition = record ? this.#registry.getBlockDefinition(record.type) : null
      if (!definition?.capabilities?.formatting?.inlineTools) return null

      const fields = this.#reconciler.getEditableFields(id)
      const touched = fields.filter(field => {
        try { return range.intersectsNode(field.element) } catch { return false }
      })
      if (!touched.length || touched.some(field => field.mode !== 'rich-text')) return null
      result.push(id)
    }
    return result
  }

  #resolveFormattingSelection(resolved = null) {
    const selection = resolved ?? this.#resolveSelection()
    if (!selection) return null
    const blockIds = this.#formattingBlockIds(selection.range, selection.blockIds)
    return blockIds ? { ...selection, blockIds, textAlign: this.#runtime.getTextAlign(blockIds) } : null
  }

  #allowedTools(blockIds) {
    /** @type {Set<string> | null} */
    let allowed = null
    for (const id of blockIds) {
      const record = this.#runtime.get(id)
      const definition = record ? this.#registry.getBlockDefinition(record.type) : null
      const policy = definition?.capabilities?.formatting?.inlineTools
      if (policy === true) continue
      const current = new Set(Array.isArray(policy) ? policy : [])
      if (allowed === null) allowed = current
      else allowed = new Set([...allowed].filter(type => current.has(type)))
    }
    return allowed
  }

  #show(selection) {
    this.#clearControlHandoff()
    this.#tooltip.hide()
    this.#range = selection.range.cloneRange()
    this.#bookmark = cloneBookmark(selection.bookmark)
    this.#blockId = selection.blockId
    this.#fieldKey = selection.fieldKey
    const record = this.#runtime.get(selection.blockId)
    const definition = record ? this.#registry.getBlockDefinition(record.type) : null
    this.#typeName.textContent = definition
      ? this.#label('plugin', definition.type, definition.label)
      : ''
    const plainText = selection.sameField
      && this.#reconciler.getEditableField(selection.blockId, selection.fieldKey)?.mode === 'plain-text'
    this.#typeSelect.hidden = plainText || this.#registry.blockTypes.length < 2

    const formatting = this.#resolveFormattingSelection(selection)
    const allowed = formatting ? this.#allowedTools(formatting.blockIds) : new Set()
    for (const tool of this.#tools) {
      const button = this.#buttons.get(tool.type)
      if (!button) continue
      button.hidden = !formatting || (allowed ? !allowed.has(tool.type) : false)
    }
    if (formatting) this.#updateActiveStates(formatting)
    this.#updateBlockControls(selection)
    if (plainText && this.#controlSelect.hidden) {
      this.hide()
      return
    }
    this.#controlsToken = this.#controlsSelection.capture(selection.range)
    this.#element.style.display = 'flex'
    this.#position(selection.range)
  }

  #label(scope, type, label) {
    if (!label) return type
    const fallback = label.fallback ?? type
    const key = `${scope}.${type}.${label.key}`
    const value = this.#translate(key, fallback)
    return value
  }

  #position(range) {
    const rect = range.getBoundingClientRect()
    const rootRect = this.#root.getBoundingClientRect()
    const width = this.#element.offsetWidth
    const height = this.#element.offsetHeight
    const view = this.#root.ownerDocument.defaultView
    const viewportWidth = view?.innerWidth ?? rootRect.right
    const viewportHeight = view?.innerHeight ?? rootRect.bottom
    const minLeft = Math.max(4, rootRect.left + 4)
    const maxLeft = Math.min(viewportWidth - 4, rootRect.right - 4) - width
    const left = Math.max(minLeft, Math.min(rect.left + rect.width / 2 - width / 2, maxLeft))
    const gap = 8
    const preferredTop = rect.top >= height + gap * 2 ? rect.top - height - gap : rect.bottom + gap
    const top = Math.max(gap, Math.min(preferredTop, viewportHeight - height - gap))
    this.#element.style.position = 'absolute'
    this.#element.style.top = `${top - rootRect.top}px`
    this.#element.style.left = `${left - rootRect.left}px`
  }

  #updateActiveStates(resolved) {
    const selection = resolved ?? this.#resolveFormattingSelection()
    if (!selection) return
    const allowed = this.#allowedTools(selection.blockIds)
    for (const tool of this.#tools) {
      const button = this.#buttons.get(tool.type)
      if (!button || (allowed && !allowed.has(tool.type))) continue
      try {
        const prepared = this.#runtime.prepareExtensionValue(() => {
          const active = synchronousResult(tool.isActive(selection),
            error => this.#reportError('command.failed', error))
          if (typeof active !== 'boolean') throw new TypeError(`Inline tool "${tool.type}" isActive() must return a boolean`)
          const icon = tool.getIcon
            ? synchronousResult(tool.getIcon(active), error => this.#reportError('command.failed', error))
            : tool.icon
          const title = tool.getTitle
            ? synchronousResult(tool.getTitle(active), error => this.#reportError('command.failed', error))
            : tool.title ?? tool.type
          if (typeof icon !== 'string' || typeof title !== 'string') {
            throw new TypeError(`Inline tool "${tool.type}" presentation must contain strings`)
          }
          return { active, icon, title }
        })

        // The complete value is owned and validated before changing presentation.
        if (this.#buttonIcons.get(tool.type) !== prepared.icon) {
          setTrustedHtml(button, prepared.icon)
          this.#buttonIcons.set(tool.type, prepared.icon)
        }
        button.setAttribute('aria-label', prepared.title)
        button.classList.toggle('oe-inline-tool--active', prepared.active)
        button.disabled = false
      } catch (error) {
        if (this.#actionsToolType === tool.type) this.#closeActions()
        button.classList.remove('oe-inline-tool--active')
        button.disabled = true
        button.hidden = true
        try { this.#reportError('command.failed', error) } catch {}
      }
    }
  }

  #clearControlHandoff() {
    this.#controlHandoff = null
    this.#cancelControlHandoffTimer()
  }

  #cancelControlHandoffTimer() {
    if (this.#controlHandoffTimer === null) return
    this.#root.ownerDocument.defaultView?.clearTimeout(this.#controlHandoffTimer)
    this.#controlHandoffTimer = null
  }

  #currentControlHandoff(handoff) {
    return handoff && this.#controlHandoff === handoff && !this.#destroyed && !this.#readOnly
      && !this.#runtime.readOnly && this.#runtime.health === 'ready'
      && handoff.token === this.#controlsToken && handoff.bookmark === this.#bookmark
      && handoff.range === this.#range && handoff.lease === this.#selectionVersion
      && handoff.generation === this.#runtime.generation && handoff.revision === this.#runtime.revision
      && handoff.modeEpoch === this.#runtime.modeEpoch
  }

  #emptyNativeSelection(native) {
    return native?.rangeCount === 0 && native.anchorNode === null && native.focusNode === null
  }

  #nativeControlPresentation(native) {
    return native && [native.rangeCount, native.anchorNode, native.anchorOffset, native.focusNode, native.focusOffset]
  }

  #matchesControlPresentation(native, handoff) {
    const current = this.#nativeControlPresentation(native)
    return Boolean(current && handoff.presentation && current.every((value, index) => value === handoff.presentation[index]))
  }

  #isNavigationControl(target) {
    // The block toolbar's direct Add/Settings buttons precede the inline
    // controls in native tab order. Neither a plugin's input nor an open
    // block menu is part of this keyboard-only handoff.
    return this.#element.contains(target) || Boolean(target?.tagName === 'BUTTON'
      && target.parentElement?.parentElement === this.#root
      && target.parentElement.classList.contains('oe-toolbar'))
  }

  #heldControlHandoff(handoff, native) {
    const active = this.#root.ownerDocument.activeElement
    return this.#currentControlHandoff(handoff) && handoff.owner === active
      && this.#isNavigationControl(active) && this.#matchesControlPresentation(native, handoff)
  }

  #hasControlHandoff(native) {
    const handoff = this.#controlHandoff
    return handoff?.owner && this.#heldControlHandoff(handoff, native)
      && this.#emptyNativeSelection(native) && this.#element.contains(handoff.owner)
  }

  #prepareKeyboardHandoff(event) {
    if (this.#destroyed || this.#readOnly) return
    const document = this.#root.ownerDocument
    const view = document.defaultView
    const source = document.activeElement
    const tab = event.isTrusted && !event.defaultPrevented && event.key === 'Tab' && !event.ctrlKey
      && !event.metaKey && !event.altKey && !event.isComposing && source === event.target
    let handoff = this.#controlHandoff
    if (handoff?.owner) {
      this.#cancelControlHandoffTimer()
      handoff.pending = null
      if (!this.#heldControlHandoff(handoff, document.defaultView?.getSelection?.())
        || (!tab && !this.#element.contains(source))) {
        this.#controlsToken = null
        this.#clearControlHandoff()
        return
      }
      if (!tab) return
    } else {
      this.#clearControlHandoff()
      const bookmark = this.#bookmark, token = this.#controlsToken
      if (!tab || !view || !token || !this.#range || !bookmark || bookmark.conversionCaret
        || bookmark.anchor.blockId !== bookmark.focus.blockId || bookmark.anchor.fieldKey !== bookmark.focus.fieldKey) return
      const focusVersion = this.#focusVersion
      const field = this.#reconciler.getEditableField(bookmark.anchor.blockId, bookmark.anchor.fieldKey)
      if (field?.mode !== 'rich-text' || field.element !== source || !this.#controlsSelection.isValid(token)
        || document.activeElement !== source || focusVersion !== this.#focusVersion) return
      handoff = { token, bookmark, range: this.#range, owner: null, pending: null,
        presentation: this.#nativeControlPresentation(document.defaultView?.getSelection?.()),
        generation: this.#runtime.generation, revision: this.#runtime.revision, modeEpoch: this.#runtime.modeEpoch,
        lease: this.#selectionVersion }
      this.#controlHandoff = handoff
      if (!this.#currentControlHandoff(handoff)) { this.#clearControlHandoff(); return }
    }
    // Let the browser determine the next Tab target. Only that immediate,
    // unprevented focus transition can consume this one-task observation.
    const pending = { source, event, focusVersion: this.#focusVersion }
    handoff.pending = pending
    this.#controlHandoffTimer = view.setTimeout(() => {
      if (this.#controlHandoff !== handoff || handoff.pending !== pending) return
      handoff.pending = null
      this.#controlHandoffTimer = null
      if (!handoff.owner) this.#clearControlHandoff()
    }, 0)
  }

  #observeControlHandoff(event, previousFocusVersion) {
    const handoff = this.#controlHandoff
    if (!handoff) return
    const document = this.#root.ownerDocument
    const native = document.defaultView?.getSelection?.()
    const pending = handoff.pending
    const directTab = pending && !pending.event.defaultPrevented && event.relatedTarget === pending.source
      && previousFocusVersion === pending.focusVersion && this.#focusVersion === previousFocusVersion + 1
    const insideInline = handoff.owner && handoff.owner === event.relatedTarget
      && this.#element.contains(handoff.owner) && this.#element.contains(event.target)
    if (this.#currentControlHandoff(handoff) && document.activeElement === event.target
      && this.#isNavigationControl(event.target) && (directTab || insideInline)
      && (this.#matchesControlPresentation(native, handoff) || this.#emptyNativeSelection(native))) {
      handoff.owner = event.target
      handoff.presentation = this.#nativeControlPresentation(native)
      handoff.pending = null
      this.#cancelControlHandoffTimer()
      return
    }
    this.#clearControlHandoff()
    // Retire on any intervening focus, regardless of Selection retention.
    this.#controlsToken = null
  }

  #controlSelectionBookmark() {
    return this.#controlsToken && this.#controlsSelection?.isValid(this.#controlsToken)
      ? cloneBookmark(this.#bookmark) : null
  }

  #openTypeDropdown() {
    if (this.#readOnly || this.#destroyed) return
    const bookmark = cloneBookmark(this.#typeBookmark ?? this.#selectionPort?.bookmark ?? this.#selection.capture())
    if (!bookmark) return
    this.#typeBookmark = bookmark
    this.#closeControlDropdown()
    const version = ++this.#typeVersion
    const generation = this.#runtime.generation
    const revision = this.#runtime.revision
    const modeEpoch = this.#runtime.modeEpoch
    const lease = this.#selectionVersion
    const isCurrent = () => version === this.#typeVersion && generation === this.#runtime.generation
      && revision === this.#runtime.revision && modeEpoch === this.#runtime.modeEpoch
      && lease === this.#selectionVersion && !this.#readOnly && !this.#destroyed
    const owners = this.#blockIdsBetween(bookmark.anchor.blockId, bookmark.focus.blockId)
      .map(blockId => ({ blockId, element: this.#view.element(blockId) }))
    const endpoints = [bookmark.anchor, bookmark.focus].map(point => ({
      point, element: this.#reconciler.getEditableField(point.blockId, point.fieldKey)?.element,
    }))
    const ownsEndpoints = () => endpoints.every(({ point, element }) => element?.isConnected
      && this.#reconciler.getEditableField(point.blockId, point.fieldKey)?.element === element)
    const document = this.#root.ownerDocument
    const native = document.defaultView?.getSelection?.()
    const nativeSnapshot = native && [native.anchorNode, native.anchorOffset, native.focusNode, native.focusOffset, native.rangeCount]
    const ownsInterval = () => {
      const active = document.activeElement
      if (!this.#element.contains(active)) {
        return sameBookmark(bookmark, this.#selectionPort?.bookmark ?? this.#selection.capture())
          && document.activeElement === active
      }
      // A menu that already owns its selection may retain it while a filter
      // input takes focus. Some engines clear Selection on that handoff.
      // If Selection still exposes endpoints, however, they must not describe
      // a newer author gesture. Never mint a bookmark from menu focus.
      const current = document.defaultView?.getSelection?.()
      return Boolean(current && (current.rangeCount === 0 || nativeSnapshot
        && [current.anchorNode, current.anchorOffset, current.focusNode, current.focusOffset, current.rangeCount]
          .every((value, index) => value === nativeSnapshot[index])) && document.activeElement === active)
    }
    if (!isCurrent() || !ownsEndpoints() || !ownsInterval() || !isCurrent()) return
    this.#typeDropdown.replaceChildren()

    if (this.#registry.blockTypes.length > 7) {
      const filter = this.#root.ownerDocument.createElement('li')
      filter.className = 'oe-inline-toolbar__type-filter'
      filter.setAttribute('role', 'none')
      const input = this.#root.ownerDocument.createElement('input')
      input.className = 'oe-inline-toolbar__type-filter-input'
      input.type = 'text'
      input.placeholder = this.#translate('toolbox.search', 'Search...')
      input.setAttribute('aria-label', input.placeholder)
      const searchIcon = this.#root.ownerDocument.createElement('span')
      searchIcon.className = 'oe-inline-toolbar__type-filter-icon'
      searchIcon.setAttribute('aria-hidden', 'true')
      setTrustedHtml(searchIcon, ICON_SEARCH)
      input.addEventListener('input', () => {
        if (version !== this.#typeVersion) return
        const query = input.value.trim().toLocaleLowerCase()
        for (const item of this.#typeDropdown.querySelectorAll('.oe-inline-toolbar__type-item')) {
          item.style.display = !query || (item.dataset.search ?? '').includes(query) ? '' : 'none'
        }
        positionInlineToolbarPopup(this.#typeDropdown, this.#element, this.#typeSelect)
      })
      filter.append(searchIcon, input)
      this.#typeDropdown.append(filter)
    }

    const currentType = this.#runtime.get(bookmark.anchor.blockId)?.type
    for (const type of this.#registry.blockTypes) {
      const definition = this.#registry.getBlockDefinition(type)
      if (!definition) continue
      const item = this.#root.ownerDocument.createElement('li')
      item.className = 'oe-inline-toolbar__type-item'
      if (type === currentType) item.classList.add('oe-inline-toolbar__type-item--active')
      item.dataset.pluginType = type
      const labelText = this.#label('plugin', type, definition.label)
      item.dataset.search = `${type}\0${labelText}`.toLocaleLowerCase()
      item.setAttribute('role', 'menuitem')
      item.tabIndex = -1
      const icon = this.#root.ownerDocument.createElement('span')
      icon.className = 'oe-inline-toolbar__type-item-icon'
      setTrustedHtml(icon, definition.icon ?? '')
      const label = this.#root.ownerDocument.createElement('span')
      label.className = 'oe-inline-toolbar__type-item-label'
      label.textContent = labelText
      item.append(icon, label)
      item.addEventListener('mousedown', event => event.preventDefault())
      item.addEventListener('click', event => {
        event.preventDefault()
        event.stopPropagation()
        if (!isCurrent()) return
        if (owners.some(owner => owner.element !== this.#view.element(owner.blockId))
          || !ownsEndpoints() || !ownsInterval() || !isCurrent()) return
        this.#convertType(bookmark, type)
      })
      this.#typeDropdown.append(item)
    }
    this.#typeDropdown.style.display = ''
    positionInlineToolbarPopup(this.#typeDropdown, this.#element, this.#typeSelect)
    this.#typeSelect.setAttribute('aria-expanded', 'true')
  }

  #closeTypeDropdown() {
    this.#typeVersion++
    this.#typeDropdown.style.display = 'none'
    this.#typeSelect.setAttribute('aria-expanded', 'false')
    this.#typeDropdown.replaceChildren()
    this.#typeBookmark = null
  }

  #convertType(bookmark, type) {
    this.#closeTypeDropdown()
    let result
    let focusVersion
    try {
      if(bookmark.anchor.blockId!==bookmark.focus.blockId)this.#restoreSelection(bookmark)
      focusVersion = this.#focusVersion
      result = this.#runtime.interact('selection.convert', () => this.#runtime.convertLogicalSelection(bookmark, { type }), current => convertedSelection(current,this.#view))
    } catch {
      return
    }
    if (!result || !this.#canPresent(focusVersion)) return
    this.#view.reconcileInteraction()
    if (!this.#canPresent(focusVersion)) return
    this.#view.setCurrent(result.focusId)
    if (!this.#canPresent(focusVersion)) return
    const generation=this.#runtime.generation
    const revision=this.#runtime.revision
    const modeEpoch=this.#runtime.modeEpoch
    const focusId=result.focusId
    const mounted=this.#view.element(focusId)
    queueMicrotask(()=>{
      if(!this.#canPresent(focusVersion)
        ||generation!==this.#runtime.generation||revision!==this.#runtime.revision
        ||modeEpoch!==this.#runtime.modeEpoch||!this.#runtime.has(focusId)||!mounted||this.#view.element(focusId)!==mounted
        ||this.#view.currentId!==focusId)return
      restoreConvertedSelection(result,this.#view,this.#selectionPort)
    })
  }

  #disableBlockControls() {
    this.#closeControlDropdown()
    this.#controlBlockId = null
    this.#controlLabel.textContent = ''
    this.#controlSelect.hidden = true
    this.#controlSelect.disabled = true
    this.#controlDivider.hidden = true
    this.#controlSelect.removeAttribute('aria-label')
    this.#controlDropdown.removeAttribute('aria-label')
  }

  #prepareControlActions(record, definition, capability) {
    try {
      return prepareSettingsActions(this.#runtime, capability, record.data, {
        ownerDocument: this.#root.ownerDocument,
        t: label => this.#label('plugin', record.type, label),
      }, definition.label)
    } catch (error) {
      // Failed metadata retires every previous callback of this group, without
      // hiding formatting tools or invoking extension getters during rendering.
      this.#disableBlockControls()
      try { this.#reportError('command.failed', error) } catch {}
      return null
    }
  }

  #updateBlockControls(selection) {
    this.#disableBlockControls()
    const record = this.#runtime.get(selection.blockId)
    const definition = record ? this.#registry.getBlockDefinition(record.type) : null
    const capability = definition?.capabilities?.inlineControls
    if (!record || capability?.kind !== 'actions') return
    const prepared = this.#prepareControlActions(record, definition, capability)
    if (!prepared) return
    const active = prepared.actions.find(action => action.active) ?? prepared.actions[0]
    if (!active) return
    this.#controlSelect.setAttribute('aria-label', prepared.label)
    this.#controlBlockId = selection.blockId
    this.#controlLabel.textContent = active.compactLabel ?? active.label
    this.#controlSelect.hidden = false
    this.#controlSelect.disabled = false
    this.#controlDivider.hidden = false
  }

  #openControlDropdown() {
    if (this.#readOnly || this.#destroyed || this.#controlSelect.disabled || !this.#controlBlockId) return
    const blockId = this.#controlBlockId
    const record = this.#runtime.get(blockId)
    const definition = record ? this.#registry.getBlockDefinition(record.type) : null
    const capability = definition?.capabilities?.inlineControls
    if (!record || capability?.kind !== 'actions') {
      this.#disableBlockControls()
      return
    }
    const bookmark = this.#controlSelectionBookmark()
    if (!bookmark) return
    const prepared = this.#prepareControlActions(record, definition, capability)
    if (!prepared) return
    if (!prepared.actions.length) {
      this.#disableBlockControls()
      return
    }
    this.#closeControlDropdown()
    this.#closeTypeDropdown()
    const version = this.#controlVersion
    const generation = this.#runtime.generation
    const revision = this.#runtime.revision
    const lease = this.#selectionVersion
    const owner = this.#view.element(blockId)
    const fragment = this.#root.ownerDocument.createDocumentFragment()
    for (const action of prepared.actions) {
      const item = this.#root.ownerDocument.createElement('button')
      item.type = 'button'
      item.className = 'oe-inline-toolbar__type-item'
      item.dataset.actionId = action.id
      item.setAttribute('role', 'menuitem')
      if (typeof action.active === 'boolean') {
        item.setAttribute('role', 'menuitemradio')
        item.setAttribute('aria-checked', String(action.active))
      }
      if (action.active) item.classList.add('oe-inline-toolbar__type-item--active')
      if (action.icon) {
        const icon = this.#root.ownerDocument.createElement('span')
        icon.className = 'oe-inline-toolbar__type-item-icon'
        setTrustedHtml(icon, action.icon)
        item.append(icon)
      }
      const label = this.#root.ownerDocument.createElement('span')
      label.textContent = action.label
      item.append(label)
      item.disabled = action.disabled === true
      item.addEventListener('mousedown', event => event.preventDefault())
      item.addEventListener('click', event => {
        event.preventDefault()
        event.stopPropagation()
        if (
          action.disabled === true
          || version !== this.#controlVersion
          || generation !== this.#runtime.generation
          || revision !== this.#runtime.revision
          || lease !== this.#selectionVersion
          || owner !== this.#view.element(blockId)
          || this.#readOnly
          || this.#destroyed
          || this.#runtime.get(blockId)?.type !== record.type
          || !this.#controlSelectionBookmark()
        ) return
        if (bookmark.anchor.blockId !== bookmark.focus.blockId || bookmark.anchor.fieldKey !== bookmark.focus.fieldKey) this.#restoreSelection(bookmark)
        const focusVersion = this.#focusVersion
        this.#runtime.interact('block.inline-control', () =>
          this.#runtime.applySettingsAction(blockId, action.id, prepared.apply), () => bookmark, bookmark)
        if (!this.#canPresent(focusVersion)) return
        const settledRevision = this.#runtime.revision
        this.#view.reconcileInteraction()
        if (!this.#canPresent(focusVersion)) return
        this.#closeControlDropdown()
        const continuation = this.#controlVersion
        queueMicrotask(() => {
          if (!this.#canPresent(focusVersion) || generation !== this.#runtime.generation
            || settledRevision !== this.#runtime.revision || lease !== this.#selectionVersion
            || continuation !== this.#controlVersion || !this.#runtime.has(blockId)) return
          this.#restoreSelection(bookmark)
          if (this.#canPresent(focusVersion)) this.show()
        })
      })
      fragment.append(item)
    }
    this.#controlDropdown.setAttribute('aria-label', prepared.label)
    this.#controlDropdown.replaceChildren(fragment)
    this.#controlDropdown.style.display = ''
    positionInlineToolbarPopup(this.#controlDropdown, this.#element, this.#controlSelect)
    this.#controlSelect.setAttribute('aria-expanded', 'true')
  }

  #closeControlDropdown() {
    this.#controlVersion++
    this.#controlDropdown.style.display = 'none'
    this.#controlSelect.setAttribute('aria-expanded', 'false')
    this.#controlDropdown.replaceChildren()
  }

  #mutate(range, operation, type, lease = this.#selectionVersion) {
    if (this.#readOnly || this.#destroyed || lease !== this.#selectionVersion) return undefined
    const start = this.#reconciler.resolveEditableTarget(range.startContainer)
    const end = this.#reconciler.resolveEditableTarget(range.endContainer)
    if (!start || !end) return undefined
    const blockIds = this.#blockIdsBetween(start.blockId, end.blockId)
    const formattingIds = this.#formattingBlockIds(range, blockIds)
    if (!formattingIds) return undefined
    const allowed = this.#allowedTools(formattingIds)
    if (allowed && !allowed.has(type)) return undefined

    const toolbarOwnsFocus = this.#element.contains(this.#root.ownerDocument.activeElement)
    const bookmark = cloneBookmark(this.#selectionPort?.bookmark
      ?? (toolbarOwnsFocus ? this.#bookmark : null) ?? this.#selection.capture())
    const focusVersion = this.#focusVersion
    let result
    try {
      result = this.#withOwnedSelectionFocus(bookmark, () => this.#runtime.syncBlocksFromProjection(formattingIds, () => {
        this.#inFormattingMutation = true
        const previousTool = this.#activeFormattingTool
        this.#activeFormattingTool = type
        try {
          result = operation()
          return result
        } finally {
          this.#activeFormattingTool = previousTool
          this.#inFormattingMutation = false
        }
      }, {
        origin: 'user',
        name: `inline.${type}`,
        selectionBefore: bookmark,
        preserveSourceProjection: formattingIds.length === 1,
      }))
    } catch (error) {
      if (bookmark && this.#canPresent(focusVersion)) this.#restoreSelection(bookmark)
      throw error
    }

    // Native focus is independent of the retained logical bookmark. A commit
    // observer can acquire an input while capture() deliberately returns null;
    // that must not authorize falling back to the pre-command author range.
    if (!this.#canPresent(focusVersion)) return result
    const nextBookmark = cloneBookmark(
      this.#selectionPort?.bookmark ?? this.#selection.capture() ?? bookmark,
    )
    if (bookmark && nextBookmark && this.#isBackward(bookmark) !== this.#isBackward(nextBookmark)) {
      const anchor = nextBookmark.anchor
      nextBookmark.anchor = nextBookmark.focus
      nextBookmark.focus = anchor
    }
    if (!this.#canPresent(focusVersion)) return result
    if (nextBookmark) this.#restoreSelection(nextBookmark)
    if (!this.#canPresent(focusVersion)) return result
    this.show()
    this.#rememberOwnSelection()
    return result
  }

  #restoreSelection(bookmark) {
    if (!bookmark?.anchor || !bookmark?.focus) return false
    return this.#withOwnedSelectionFocus(bookmark, () => {
      if (typeof this.#selectionPort?.restore === 'function'
        && this.#selectionPort.restore(bookmark)) return true
      return this.#selection.restore(bookmark) === true
    })
  }

  #canPresent(focusVersion) {
    return !this.#destroyed && !this.#readOnly && !this.#runtime.readOnly
      && this.#runtime.health !== 'destroyed' && this.#runtime.health !== 'failed'
      && focusVersion === this.#focusVersion
  }

  #withOwnedSelectionFocus(bookmark, operation) {
    const points = [bookmark?.anchor, bookmark?.focus].filter(Boolean)
    return this.#withOwnedFocus(target => points.some(point =>
      this.#reconciler.getEditableField(point.blockId, point.fieldKey)?.element === target), operation)
  }

  #withOwnedFocus(accepts, operation) {
    const previous = this.#ownedFocus
    this.#ownedFocus = { generation: this.#runtime.generation, revision: this.#runtime.revision, accepts }
    try { return operation() }
    finally { this.#ownedFocus = previous }
  }


  #closeActions() {
    this.#actionVersion++
    this.#panelSelection?.revoke()
    this.#panelSelection = null
    this.#actionsToolType = null
    this.#tooltip.hide()
    const panel = this.#actions
    const keydown = this.#actionKeydown
    this.#actions = null
    this.#actionKeydown = null
    this.#buttonsPanel.style.display = ''
    if (keydown) panel?.removeEventListener('keydown', keydown)
    if (panel?.parentNode === this.#element) panel.remove()
  }
}
