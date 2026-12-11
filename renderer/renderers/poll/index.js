import { invokeObserver } from '../../../shared/invokeObserver.js'
import { synchronousResult } from '../../../shared/synchronousResult.js'
import { snapshotPollRendererConfig } from '../../pollConfigSnapshot.js'
// @ts-check
import { pollDataSchema } from '../../../shared/blockSchemas/poll.js'
import {
  applyLocalPollVote,
  normalizePollResults,
  shouldAcceptPollRevision,
} from '../../../shared/pollData.js'
import { setSafeUrlAttribute } from '../../../shared/sanitize/sanitizeUrl.js'
import { CONTENT_STYLE_FIELD, CONTENT_STYLE_OWNER } from '../../../shared/sanitize/contentClasses.js'
import { localeText } from '../locale.js'
import { registerBundledRendererStyle } from '../../bundledStyles.js'

const styles = registerBundledRendererStyle(new URL('./styles.css', import.meta.url).href)

/**
 * Interactive poll renderer. Author configuration stays in the document;
 * remote counts and voters are owned by the mounted renderer instance.
 * @param {string} classPrefix
 * @param {Record<string, any>} locale
 * @param {import('../../pollTypes.js').PollRendererConfig} [config]
 * @returns {import('../../runtimeTypes.js').BlockRendererDefinition<import('../../../shared/blockDataTypes.js').PollBlock>}
 */
export function createPollRenderer(classPrefix, locale, config = {}) {
  config = snapshotPollRendererConfig(config) ?? {}
  const p = `${classPrefix}-poll`
  // Poll rebuilds its controls on updates and can also run independently of
  // EditorRenderer. Every build supplies both its host and stylesheet classes.
  /** @param {string} suffix */
  const classes = suffix => classPrefix === 'editor' ? `${p}${suffix}` : `${p}${suffix} editor-poll${suffix}`
  /** @type {WeakMap<HTMLElement, {
   *   data: import('../../../shared/blockDataTypes.js').PollData,
   *   results: import('../../../shared/blockDataTypes.js').PollResults,
   *   selected: Set<string>,
   *   selectionPending: boolean,
   *   hasVoted: boolean,
   *   loading: boolean,
   *   submitting: boolean,
   *   error: boolean,
   *   connectionVersion: number,
   *   loadVersion: number,
   *   voteVersion: number,
   *   buildVersion: number,
   *   controlDisposers: Array<() => void>,
   *   pendingControlDisposers: Array<() => void> | null,
   *   controller: AbortController | null,
   *   unsubscribe: (() => void) | null,
   *   parseInline: import('../../runtimeTypes.js').InlineParser,
   *   ownerDocument: Document,
   * }>} */
  const states = new WeakMap()
  /** @type {WeakMap<Element, { wrapper: HTMLElement, key: string | null }>} */
  const controlOwners = new WeakMap()
  /** @type {WeakMap<Array<() => void>, () => void>} */
  const recoveryActions = new WeakMap()

  /** @param {string} key @param {string} fallback */
  const t = (key, fallback) => localeText(locale, `renderer.poll.${key}`, fallback)

  /** @param {HTMLElement} wrapper @param {any} state @param {unknown} input @param {'load' | 'vote' | 'subscription'} origin @param {boolean} [project] */
  function accept(wrapper, state, input, origin, project = true) {
    const previous = state.results
    const connection = state.controller
    const version = state.connectionVersion
    const active = () => states.get(wrapper) === state && state.results === previous
      && state.controller === connection && state.connectionVersion === version
      && !connection?.signal.aborted
    let next, accepted
    try {
      next = normalizePollResults(input, state.data.options.map(option => option.id), config.maxVoters, state.data.type)
      if (!active()) return
      accepted = shouldAcceptPollRevision(next.revision, previous.revision, config.compareRevisions)
    } catch (error) {
      // Only a current result can report a provider or comparator failure.
      if (active()) fail(wrapper, state, error, project)
      return
    }
    if (!active()) return
    if (origin === 'vote') {
      state.hasVoted = true
      state.selectionPending = false
    }
    if (origin === 'subscription') {
      if (!accepted) return
      state.loadVersion++
      state.loading = false
    }
    if (accepted) {
      state.results = next
      if ((!state.selectionPending || state.submitting) && next.currentUserVote) {
        state.selected = new Set(next.currentUserVote)
        state.selectionPending = false
      }
      state.hasVoted ||= (next.currentUserVote?.length || 0) > 0
    }
    state.error = false
    if (project) build(wrapper, state)
  }

  /** @param {HTMLElement} wrapper @param {any} state @param {unknown} error @param {boolean} [project] */
  function fail(wrapper, state, error, project = true) {
    state.error = true
    invokeObserver(config.onError, [error])
    if (project) build(wrapper, state)
  }

  /** Settle remote state before projecting it once. Projection errors are
   * not provider failures, and neither may escape the background task.
   * @param {HTMLElement} wrapper @param {any} state
   * @param {() => boolean} owns @param {'load' | 'vote'} operation
   * @param {() => void} complete
   */
  function finishRequest(wrapper, state, owns, operation, complete) {
    if (!owns()) return
    try { complete() }
    catch (error) {
      if (owns()) invokeObserver(config.onError, [error])
    }
    // Normalization or the error observer can retire this request.
    if (!owns()) return
    if (operation === 'load') state.loading = false
    else state.submitting = false
    try { build(wrapper, state) }
    catch (error) {
      if (!owns()) return
      const recover = recoveryActions.get(state.controlDisposers)
      invokeObserver(config.onError, [error])
      if (owns()) {
        try { recover?.() }
        catch (failure) { if (owns()) invokeObserver(config.onError, [failure]) }
      }
    }
  }

  /** @param {any} state */
  function showResults(state) {
    if (state.data.resultsMode === 'hidden') return false
    if (state.data.resultsMode === 'always') return true
    return state.hasVoted
  }

  /** @param {HTMLElement} wrapper @param {any} state */
  function build(wrapper, state) {
    const document = state.ownerDocument
    const active = document.activeElement
    const control = active && controlOwners.get(active)
    if (control?.wrapper !== wrapper || !wrapper.contains(active)) {
      buildView(wrapper, state)
      return
    }

    const parent = wrapper.parentNode
    const version = state.buildVersion + 1
    let focusClaimed = false
    const trackFocus = () => { focusClaimed = true }
    document.addEventListener('focusin', trackFocus, true)
    let nextControl
    try { nextControl = buildView(wrapper, state, control.key) }
    finally { document.removeEventListener('focusin', trackFocus, true) }
    if (!focusClaimed && nextControl && !nextControl.disabled
      && document.activeElement === document.body && wrapper.ownerDocument === document
      && wrapper.isConnected && wrapper.parentNode === parent && wrapper.contains(nextControl)
      && states.get(wrapper) === state && state.buildVersion === version) {
      nextControl.focus({ preventScroll: true })
    }
  }

  /** @param {Array<() => void>} disposers */
  function releaseControls(disposers) {
    recoveryActions.delete(disposers)
    for (const dispose of disposers.splice(0)) dispose()
  }

  /** @param {HTMLElement} wrapper @param {any} state @param {string | null} [focusedKey] */
  function buildView(wrapper, state, focusedKey) {
    if (states.get(wrapper) !== state) return
    const buildVersion = ++state.buildVersion
    const isCurrent = () => states.get(wrapper) === state && state.buildVersion === buildVersion
    const pending = state.pendingControlDisposers
    /** @type {Array<() => void>} */
    const disposers = []
    state.pendingControlDisposers = disposers
    if (pending) releaseControls(pending)
    if (!isCurrent()) return

    // The last published controls stay owned until a complete replacement
    // is ready. A retained view may be behind the authoritative result.
    const { results, loading, submitting, error, hasVoted, selectionPending } = state
    const selected = [...state.selected]
    const matchesView = () => state.results === results && state.loading === loading
      && state.submitting === submitting && state.error === error && state.hasVoted === hasVoted
      && state.selectionPending === selectionPending && state.selected.size === selected.length
      && selected.every(id => state.selected.has(id))
    let published = false
    const ownsView = () => published && states.get(wrapper) === state && state.controlDisposers === disposers
      && state.pendingControlDisposers === null

    /** @param {HTMLButtonElement} element @param {string | null} key @param {() => void} listener */
    const bindControl = (element, key, listener) => {
      let retryProjection = false
      const onClick = () => {
        if (!ownsView()) return
        if (retryProjection) {
          if (element.parentNode !== wrapper || element.ownerDocument !== state.ownerDocument) return
          try { build(wrapper, state) }
          catch (error) { if (ownsView()) invokeObserver(config.onError, [error]) }
          return
        }
        // Refresh a stale view rather than submitting an unseen revision or
        // changing an option based on a selection the user has not seen.
        if (!matchesView()) { build(wrapper, state); return }
        listener()
      }
      controlOwners.set(element, { wrapper, key })
      const dispose = () => {
        controlOwners.delete(element)
        element.removeEventListener('click', onClick)
      }
      disposers.push(dispose)
      try { element.addEventListener('click', onClick) }
      finally { if (!isCurrent()) dispose() }
      if (key === null && isCurrent()) {
        recoveryActions.set(disposers, () => {
          const canRecover = () => ownsView() && !matchesView() && element.parentNode === wrapper
            && element.ownerDocument === state.ownerDocument
          if (!canRecover()) return
          const label = t('refresh', 'Refresh poll')
          if (!canRecover()) return
          // The retained submit button may be physically disabled. Turn it
          // into a projection-only action, without replaying the remote vote.
          retryProjection = true
          element.textContent = label
          element.disabled = false
          element.removeAttribute('aria-disabled')
        })
      }
      return isCurrent()
    }

    /** @type {HTMLElement[]} */
    const children = []
    try {
      const next = projectView(wrapper, state, focusedKey, isCurrent, bindControl, children)
      if (!isCurrent()) return
      const previous = state.controlDisposers
      const previousChildren = Array.from(wrapper.childNodes)
      // Reserve ownership before connected callbacks can publish a successor.
      // Controls cannot act until the complete DOM operation succeeds.
      state.controlDisposers = disposers
      state.pendingControlDisposers = null
      try {
        wrapper.replaceChildren(...children)
        published = true
      } catch (error) {
        if (isCurrent()) {
          try {
            const actual = Array.from(wrapper.childNodes)
            if (actual.length !== previousChildren.length
              || actual.some((node, index) => node !== previousChildren[index])) {
              if (wrapper.ownerDocument !== state.ownerDocument
                || previousChildren.some(node => node.ownerDocument !== state.ownerDocument
                  || (node.parentNode && node.parentNode !== wrapper))) {
                throw new Error('Poll previous view no longer belongs to its renderer')
              }
              wrapper.replaceChildren(...previousChildren)
            }
            if (isCurrent()) state.controlDisposers = previous
          } catch (recovery) {
            // Neither partially published view may retain actionable controls
            // if restoration fails. Never retire a reentrant successor.
            if (isCurrent()) state.controlDisposers = []
            throw new AggregateError([error, recovery], 'Poll DOM publication failed and recovery was incomplete')
          }
        }
        throw error
      } finally {
        if (state.controlDisposers !== previous) releaseControls(previous)
      }
      if (isCurrent()) return next
    } finally {
      if (state.pendingControlDisposers === disposers) state.pendingControlDisposers = null
      if (state.controlDisposers !== disposers) releaseControls(disposers)
    }
  }

  /**
   * @param {HTMLElement} wrapper
   * @param {any} state
   * @param {string | null | undefined} focusedKey
   * @param {() => boolean} isCurrent
   * @param {(element: HTMLButtonElement, key: string | null, listener: () => void) => boolean} bindControl
   * @param {HTMLElement[]} children
   */
  function projectView(wrapper, state, focusedKey, isCurrent, bindControl, children) {
    if (!isCurrent()) return
    const contentStyleScope = wrapper.getAttribute(CONTENT_STYLE_OWNER)
    /** @type {HTMLButtonElement | undefined} */
    let nextControl

    if (state.data.question) {
      const question = state.ownerDocument.createElement('div')
      question.className = classes('__question')
      const content = state.parseInline(state.data.question)
      // Inline renderers may dispose this output or publish newer results.
      // A retired build cannot overwrite the caller's replacement DOM.
      if (!isCurrent()) return
      question.appendChild(content)
      if (contentStyleScope && question.hasChildNodes()) question.setAttribute(CONTENT_STYLE_FIELD, contentStyleScope)
      children.push(question)
      if (!isCurrent()) return
    }

    const options = state.ownerDocument.createElement('div')
    options.className = classes('__options')
    const votes = new Map(state.results.options.map(option => [option.id, option.votes]))
    for (const option of state.data.options) {
      const row = state.ownerDocument.createElement('div')
      row.className = classes('__option')
      const marker = state.ownerDocument.createElement('button')
      marker.type = 'button'
      if (focusedKey === option.id) nextControl = marker
      marker.className = `${classes('__marker')} ${classes(`__marker--${state.data.type}`)}`
      const selected = state.selected.has(option.id)
      marker.setAttribute('aria-pressed', String(selected))
      if (selected) marker.className += ` ${classes('__marker--selected')}`
      marker.disabled = state.submitting
      if (!bindControl(marker, option.id, () => {
        if (state.submitting) return
        if (state.data.type === 'single') state.selected = new Set([option.id])
        else if (state.selected.has(option.id)) state.selected.delete(option.id)
        else state.selected.add(option.id)
        const confirmed = state.results.currentUserVote ?? []
        state.selectionPending = state.selected.size !== confirmed.length || confirmed.some(id => !state.selected.has(id))
        build(wrapper, state)
      })) return
      row.appendChild(marker)

      const content = state.ownerDocument.createElement('div')
      content.className = classes('__option-content')
      const text = state.ownerDocument.createElement('span')
      text.className = classes('__option-text')
      const label = state.parseInline(option.text)
      if (!isCurrent()) return
      text.appendChild(label)
      if (contentStyleScope && text.hasChildNodes()) text.setAttribute(CONTENT_STYLE_FIELD, contentStyleScope)
      const selectLabel = t('selectOption', 'Select option')
      if (!isCurrent()) return
      marker.setAttribute('aria-label', `${selectLabel}: ${text.textContent || option.id}`)
      content.appendChild(text)

      if (showResults(state)) {
        const count = votes.get(option.id) || 0
        const pct = state.results.total > 0 ? Math.round((count / state.results.total) * 100) : 0
        const bar = state.ownerDocument.createElement('div')
        bar.className = classes('__bar')
        const fill = state.ownerDocument.createElement('div')
        fill.className = classes('__bar-fill')
        fill.style.width = `${pct}%`
        bar.appendChild(fill)
        const label = state.ownerDocument.createElement('span')
        label.className = classes('__pct')
        label.textContent = `${pct}%`
        content.append(bar, label)
      }
      row.appendChild(content)
      options.appendChild(row)
    }
    if (!isCurrent()) return
    children.push(options)
    if (!isCurrent()) return

    if (state.loading || state.error || (showResults(state) && state.results.total === 0)) {
      const status = state.ownerDocument.createElement('div')
      status.className = classes('__status')
      if (state.error) status.className += ` ${classes('__status--error')}`
      status.setAttribute('role', state.error ? 'alert' : 'status')
      const statusText = state.loading
        ? t('loading', 'Loading results…')
        : state.error
          ? t('loadError', 'Could not load poll results')
          : t('emptyResults', 'No votes yet')
      if (!isCurrent()) return
      status.textContent = statusText
      children.push(status)
      if (!isCurrent()) return
    }

    if (showResults(state) && state.results.voters?.length) {
      const voters = state.ownerDocument.createElement('div')
      voters.className = classes('__voters')
      const title = state.ownerDocument.createElement('strong')
      const votersLabel = t('voters', 'Voters')
      if (!isCurrent()) return
      title.textContent = `${votersLabel}: ${state.results.votersTotal ?? state.results.voters.length}`
      voters.appendChild(title)
      const list = state.ownerDocument.createElement('ul')
      for (const voter of state.results.voters) {
        const item = state.ownerDocument.createElement('li')
        if (voter.avatar) {
          const avatar = state.ownerDocument.createElement('img')
          setSafeUrlAttribute(avatar, 'src', voter.avatar, 'media')
          avatar.alt = ''
          avatar.width = 24
          avatar.height = 24
          item.appendChild(avatar)
        }
        const name = state.ownerDocument.createElement('span')
        const voterName = voter.name || t('anonymousVoter', 'Anonymous voter')
        if (!isCurrent()) return
        name.textContent = voterName
        item.appendChild(name)
        list.appendChild(item)
      }
      voters.appendChild(list)
      if (!isCurrent()) return
      children.push(voters)
      if (!isCurrent()) return
    }

    const submit = state.ownerDocument.createElement('button')
    submit.type = 'button'
    submit.className = classes('__submit')
    const unavailable = state.loading || state.submitting || state.selected.size === 0
    // Keep an owned submit control focusable when its availability changes.
    submit.disabled = unavailable && focusedKey !== null
    if (unavailable && !submit.disabled) submit.setAttribute('aria-disabled', 'true')
    const submitText = state.submitting ? t('submitting', 'Submitting…') : t('vote', 'Vote')
    if (!isCurrent()) return
    submit.textContent = submitText
    if (!bindControl(submit, null, () => { if (!unavailable) vote(wrapper, state) })) return
    children.push(submit)
    return focusedKey === null ? submit : nextControl
  }

  /** @param {HTMLElement} wrapper @param {any} state */
  function vote(wrapper, state) {
    if (states.get(wrapper) !== state || state.submitting || state.selected.size === 0) return
    const selected = [...state.selected]
    if (!config.dataSource) {
      state.results = applyLocalPollVote(
        state.results,
        state.results.currentUserVote || [],
        selected,
        state.data.options.map(option => option.id),
      )
      state.selectionPending = false
      state.hasVoted = true
      build(wrapper, state)
      return
    }
    if (!state.data.pollId || !state.controller || state.controller.signal.aborted) {
      fail(wrapper, state, new Error('Poll dataSource requires pollId'))
      return
    }
    const controller = state.controller
    // Keep the selected options and displayed revision from the same ballot.
    // Preparing the pending view can synchronously admit a newer result.
    const revision = state.results.revision
    const connectionVersion = state.connectionVersion
    const voteVersion = ++state.voteVersion
    const ownsVote = () => states.get(wrapper) === state && state.controller === controller
      && !controller.signal.aborted && connectionVersion === state.connectionVersion && voteVersion === state.voteVersion
    state.submitting = true
    state.error = false
    try { build(wrapper, state) }
    catch (error) {
      // No ballot has reached the provider yet. A failed view must not
      // retain the submission lock or discard the pending selection.
      if (ownsVote()) state.submitting = false
      throw error
    }
    // Rendering may synchronously destroy the result.
    if (!ownsVote()) return

    let voteRequest
    try {
      voteRequest = config.dataSource.vote({
        pollId: state.data.pollId,
        optionIds: selected,
        revision,
        signal: controller.signal,
      })
    } catch (error) {
      if (ownsVote()) {
        state.submitting = false
        fail(wrapper, state, error)
      }
      return
    }

    void Promise.resolve(voteRequest).then(
      result => finishRequest(wrapper, state, ownsVote, 'vote', () => accept(wrapper, state, result, 'vote', false)),
      error => finishRequest(wrapper, state, ownsVote, 'vote', () => fail(wrapper, state, error, false)),
    )
  }

  /** @param {HTMLElement} wrapper @param {any} state */
  function connect(wrapper, state) {
    if (states.get(wrapper) !== state || !config.dataSource || !state.data.pollId) return
    const AbortControllerCtor = state.ownerDocument.defaultView?.AbortController ?? AbortController
    const controller = new AbortControllerCtor()
    state.controller = controller
    const connectionVersion = ++state.connectionVersion
    const loadVersion = ++state.loadVersion
    state.voteVersion++
    state.loading = true
    build(wrapper, state)
    if (states.get(wrapper) !== state || controller.signal.aborted) return
    if (config.dataSource.subscribe) {
      try {
        const unsubscribe = synchronousResult(config.dataSource.subscribe({
          pollId: state.data.pollId,
          signal: controller.signal,
          onUpdate: result => {
            if (states.get(wrapper) !== state || controller.signal.aborted) return
            accept(wrapper, state, result, 'subscription')
          },
          onError: error => {
            if (states.get(wrapper) === state && !controller.signal.aborted) fail(wrapper, state, error)
          },
        }))
        if (typeof unsubscribe === 'function') {
          if (states.get(wrapper) !== state || controller.signal.aborted
            || connectionVersion !== state.connectionVersion) {
            // subscribe() may synchronously notify a consumer that destroys
            // this result before returning its acquired cleanup capability.
            try { synchronousResult(unsubscribe()) }
            catch (error) { invokeObserver(config.onError, [error]) }
          } else state.unsubscribe = unsubscribe
        }
      } catch (error) {
        if (states.get(wrapper) === state && !controller.signal.aborted
          && connectionVersion === state.connectionVersion) fail(wrapper, state, error)
      }
    }
    const ownsLoad = () => states.get(wrapper) === state && !controller.signal.aborted
      && connectionVersion === state.connectionVersion && loadVersion === state.loadVersion
    void Promise.resolve().then(() => {
      // A subscription can already have supplied authoritative results
      // before this deferred initial load gets its first turn.
      if (!ownsLoad()) return
      return config.dataSource.load({
        pollId: state.data.pollId,
        signal: controller.signal,
      })
    }).then(
      result => finishRequest(wrapper, state, ownsLoad, 'load', () => accept(wrapper, state, result, 'load', false)),
      error => finishRequest(wrapper, state, ownsLoad, 'load', () => fail(wrapper, state, error, false)),
    )
  }

  /** @param {HTMLElement} element */
  function retire(element) {
    const state = states.get(element)
    if (!state) return
    // Revoke the lease before invoking caller-owned abort/unsubscribe code.
    // Retained controls and a reentrant destroy must see an inactive result.
    states.delete(element)
    state.connectionVersion++
    state.loadVersion++
    state.voteVersion++
    const pending = state.pendingControlDisposers
    state.pendingControlDisposers = null
    if (pending) releaseControls(pending)
    releaseControls(state.controlDisposers)
    const controller = state.controller
    const unsubscribe = state.unsubscribe
    state.controller = null
    state.unsubscribe = null
    controller?.abort()
    try { synchronousResult(unsubscribe?.()) } catch (error) {
      invokeObserver(config.onError, [error])
    }
  }

  return {
    type: 'poll',
    schema: pollDataSchema,
    styles: [styles],
    render(block, parseInline, context = { ownerDocument: globalThis.document }) {
      const data = block.data
      const results = normalizePollResults(data.initialResults, data.options.map(option => option.id), config.maxVoters, data.type)
      const wrapper = context.ownerDocument.createElement('div')
      wrapper.className = classes('')
      const state = {
        data,
        results,
        selected: new Set(results.currentUserVote || []),
        selectionPending: false,
        hasVoted: (results.currentUserVote?.length || 0) > 0,
        loading: false,
        submitting: false,
        error: false,
        connectionVersion: 0,
        loadVersion: 0,
        voteVersion: 0,
        buildVersion: 0,
        controlDisposers: [],
        pendingControlDisposers: null,
        controller: null,
        unsubscribe: null,
        parseInline,
        ownerDocument: context.ownerDocument,
      }
      states.set(wrapper, state)
      try {
        build(wrapper, state)
        connect(wrapper, state)
        return wrapper
      } catch (error) {
        // Failed inline or provider projection must retire the unpublished output.
        try { retire(wrapper) } catch {}
        throw error
      }
    },
    destroy(element) { retire(element)
    },
  }
}
