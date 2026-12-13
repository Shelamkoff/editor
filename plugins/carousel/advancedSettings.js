// @ts-check
import { carouselDataSchema } from '../../shared/blockSchemas/carousel.js'
import { retainControlFocus } from '../shared/retainControlFocus.js'
import {
  accessibleName, appearancePlugins, carouselLabel, controlsLabelFields, layoutFields, motionFields,
  navigationPlugins, playbackPlugins, responsiveLoop, runtimePresetField,
  slideLazyField, slideMetadataField, startIndex, thumbField,
} from './settingsFields.js'

/** @typedef {import('../../plugin-kit/types').SettingsPanelContext<import('../../shared/blockDataTypes.js').CarouselData>} SettingsContext */
/** @typedef {import('../../shared/blockDataTypes.js').CarouselPluginSettings} PluginSettings */
/** @typedef {PluginSettings[keyof PluginSettings]} PluginSetting */
/** @typedef {import('./settingsFields.js').Field} Field */
/** @typedef {Record<string, any>} Patch */
/** @typedef {(current?:Patch) => [string, any] | null} ReadField */

const defaultLabel = carouselLabel('defaultSetting', 'Default')
let nextPresetList = 0

/** @param {Document} document @param {string} name @param {string} [className] */
function element(document, name, className = '') {
  const node = document.createElement(name)
  if (className) node.className = className
  return node
}

/** @param {HTMLElement} parent @param {string} title */
function group(parent, title) {
  const document = parent.ownerDocument
  const section = document.createElement('details')
  section.className = 'oe-carousel-block__advanced-group'
  const summary = document.createElement('summary')
  summary.textContent = title
  section.appendChild(summary)
  parent.appendChild(section)
  return section
}

/** @template {Patch} T @param {T | undefined} current @param {Patch} changes @returns {T} */
function patch(current, changes) {
  const next = /** @type {T} */ ({ ...current })
  const fields = /** @type {Patch} */ (next)
  for (const [name, value] of Object.entries(changes)) {
    if (value === undefined) delete fields[name]
    else fields[name] = value
  }
  return next
}

/** @param {ReadField[]} readers @param {Patch} [current] */
function readFields(readers, current) {
  return Object.fromEntries(readers.map(read => read(current)).filter(entry => entry !== null))
}

/** @param {HTMLLabelElement} label @param {HTMLElement} caption @param {HTMLInputElement} input */
function appendLocusCheckbox(label, caption, input) {
  const document = label.ownerDocument
  const box = element(document, 'span', 'locus-checkbox__box')
  const namespace = 'http://www.w3.org/2000/svg'
  const mark = document.createElementNS(namespace, 'svg')
  mark.setAttribute('class', 'locus-checkbox__mark')
  mark.setAttribute('viewBox', '0 0 21 21')
  mark.setAttribute('width', '17')
  mark.setAttribute('height', '17')
  mark.setAttribute('fill', 'none')
  mark.setAttribute('aria-hidden', 'true')
  mark.setAttribute('focusable', 'false')
  const path = document.createElementNS(namespace, 'path')
  // Calyth's default outline mark comes from Shelamkoff/blog CheckBox.vue (MIT).
  path.setAttribute('d', 'M5,10.75 L8.5,14.25 L19.4,2.3 C18.8333333,1.43333333 18.0333333,1 17,1 L4,1 C2.35,1 1,2.35 1,4 L1,17 C1,18.65 2.35,20 4,20 L17,20 C18.65,20 20,18.65 20,17 L20,7.99769186')
  mark.appendChild(path)
  label.classList.add('locus-checkbox')
  caption.className = 'locus-checkbox__label'
  input.className = 'locus-checkbox__input'
  box.append(input, mark)
  label.append(caption, box)
}

/** @param {SettingsContext} context @param {HTMLElement} parent @param {Field} field
 * @param {any} initial @param {string} prefix @returns {ReadField}
 */
function appendField(context, parent, field, initial, prefix) {
  if (field.type === 'transition') return appendTransition(context, parent, field, initial)
  if (field.type === 'scroll-step') return appendScrollStep(context, parent, field, initial)

  const document = context.ownerDocument
  const wrapper = document.createElement('label')
  wrapper.className = 'oe-carousel-block__field'
  const caption = document.createElement('span')
  caption.textContent = context.t(field.label)
  const choices = field.choices
  const select = choices && document.createElement('select')
  const control = select ?? (field.type === 'json' ? document.createElement('textarea') : document.createElement('input'))
  control.name = prefix + field.name
  if (select && choices) {
    const inherited = document.createElement('option')
    inherited.value = ''
    inherited.textContent = context.t(defaultLabel)
    select.appendChild(inherited)
    for (const [value, label] of choices) {
      const option = document.createElement('option')
      option.value = value === false ? 'off' : String(value)
      option.textContent = context.t(label)
      select.appendChild(option)
    }
    select.value = initial === false ? 'off' : String(initial ?? '')
  } else if (field.type !== 'json') {
    const box = /** @type {HTMLInputElement} */ (control)
    box.type = field.type
    if (field.type === 'number') {
      box.step = field.step === undefined ? 'any' : String(field.step)
      if (field.min !== undefined) box.min = String(field.min)
      if (field.max !== undefined) box.max = String(field.max)
    }
    if (field.type === 'checkbox') box.checked = initial ?? Boolean(field.initial)
    else {
      box.value = String(initial ?? '')
      if (field.initial !== undefined) box.placeholder = String(field.initial)
    }
  } else {
    control.value = initial === undefined ? '' : JSON.stringify(initial, null, 2)
    wrapper.classList.add('oe-carousel-block__field--multiline')
  }
  const checkbox = field.type === 'checkbox' ? /** @type {HTMLInputElement} */ (control) : null
  if (checkbox) appendLocusCheckbox(wrapper, caption, checkbox)
  else {
    wrapper.classList.add('locus-field')
    caption.className = 'locus-field__label'
    control.className = select ? 'locus-select' : field.type === 'json' ? 'locus-textarea' : 'locus-input'
    wrapper.append(caption, control)
  }
  parent.appendChild(wrapper)

  const before = checkbox ? checkbox.checked : control.value
  return () => {
    const raw = checkbox ? checkbox.checked : control.value
    if (raw === before) return null
    if (!control.checkValidity()) throw new Error('Invalid field')
    if (typeof raw === 'boolean') return [field.name, raw]
    if (!raw.trim()) return [field.name, undefined]
    if (field.type === 'number') return [field.name, Number(raw)]
    if (field.type === 'json') return [field.name, JSON.parse(raw)]
    if (choices) return [field.name, choices.find(([value]) => (value === false ? 'off' : String(value)) === raw)?.[0]]
    return [field.name, raw.trim()]
  }
}

/** @param {SettingsContext} context @param {HTMLElement} parent @param {Field} field @param {number | 'auto' | undefined} initial
 * @returns {ReadField} */
function appendScrollStep(context, parent, field, initial) {
  const automatic = initial === 'auto'
  const modeChanged = appendField(context, parent, {
    ...field, name: 'slidesPerScrollMode', type: 'select',
    choices: [['auto', carouselLabel('automaticScrollStep', 'Automatic')], ['fixed', carouselLabel('fixedScrollStep', 'Fixed')]],
  }, initial === undefined ? undefined : automatic ? 'auto' : 'fixed', '')
  const mode = parent.lastElementChild?.querySelector('select')
  const countChanged = appendField(context, parent, {
    ...field, label: carouselLabel('slidesPerScrollCount', 'Fixed step'), type: 'number', min: 1, step: 1,
  }, automatic ? undefined : initial, '')
  const count = parent.lastElementChild?.querySelector('input')
  if (!mode || !count) throw new Error('Missing scroll step controls')
  const reflect = () => { count.disabled = mode.value === 'auto' }
  mode.addEventListener('change', reflect)
  reflect()
  return () => {
    const nextMode = modeChanged()
    if (mode.value === 'auto') return automatic ? null : [field.name, 'auto']
    const nextCount = countChanged()
    if (nextCount) return [field.name, nextCount[1]]
    return nextMode ? [field.name, mode.value === 'fixed' ? Number(count.value || 1) : undefined] : null
  }
}

/** @param {SettingsContext} context @param {HTMLElement} parent @param {Field} field @param {any} initial
 * @returns {ReadField} */
function appendTransition(context, parent, field, initial) {
  const document = context.ownerDocument
  const currentName = typeof initial === 'string' ? initial : initial?.kind
  const choice = appendField(context, parent, { ...field, type: 'select' }, currentName, '')
  const select = parent.lastElementChild?.querySelector('select')
  if (!select) throw new Error('Missing transition control')
  const surface = document.createElement('div')
  const name = appendField(context, surface, {
    name: 'name', label: carouselLabel('transitionName', 'Transition name'), type: 'text',
  }, initial?.name, 'transition.')
  const commitAt = appendField(context, surface, {
    name: 'commitAt', label: carouselLabel('transitionCommitAt', 'Switch progress (0–1)'), type: 'number', min: 0, max: 1,
  }, initial?.commitAt, 'transition.')
  const perspective = appendField(context, surface, {
    name: 'perspective', label: carouselLabel('transitionPerspective', 'Perspective, px'), type: 'number', min: 0, initial: 1200,
  }, initial?.perspective, 'transition.')
  const perspectiveRow = /** @type {HTMLElement} */ (surface.lastElementChild)
  parent.appendChild(surface)
  const reflect = () => {
    surface.hidden = !select.value.startsWith('surface-')
    perspectiveRow.hidden = select.value !== 'surface-page-turn'
  }
  select.addEventListener('change', reflect)
  reflect()
  return current => {
    const changed = choice()
    if (!select.value.startsWith('surface-')) return changed
    const changes = readFields(select.value === 'surface-page-turn' ? [name, commitAt, perspective] : [name, commitAt])
    if (!changed && !Object.keys(changes).length) return null
    const previous = current?.transition?.kind === select.value ? current.transition : {}
    return [field.name, patch({ ...previous, kind: select.value }, changes)]
  }
}

/** @param {SettingsContext} context @param {HTMLElement} parent @param {Field[]} fields
 * @param {Patch} values @param {string} [prefix] */
function installFields(context, parent, fields, values, prefix = '') {
  return fields.map(field => appendField(context, parent, field, values[field.name], prefix))
}

/** @param {SettingsContext} context @param {HTMLElement} parent
 * @param {import('./settingsFields.js').PluginFields} definition @param {PluginSetting} initial */
function addPlugin(context, parent, definition, initial) {
  const { ownerDocument: document } = context
  const plugin = group(parent, context.t(definition.label))
  const values = document.createElement('fieldset')
  const defaultOn = definition.activation === 'default-on'
  const available = defaultOn ? initial !== false : !!initial
  const prefix = 'plugins.' + definition.name + '.'
  let enabled = null
  if (definition.activation !== 'always') {
    const label = document.createElement('label')
    label.className = 'oe-carousel-block__field'
    const caption = document.createElement('span')
    caption.textContent = context.t(carouselLabel('enableSetting', 'Enable'))
    enabled = document.createElement('input')
    enabled.type = 'checkbox'
    enabled.name = prefix + 'enabled'
    enabled.checked = available
    appendLocusCheckbox(label, caption, enabled)
    plugin.appendChild(label)
    const checkbox = enabled
    checkbox.addEventListener('change', () => { values.disabled = !checkbox.checked })
    values.disabled = !checkbox.checked
  }
  const readers = installFields(context, values, definition.fields, initial || {}, prefix)
  const labels = definition.name === 'controls'
    ? installFields(context, values, controlsLabelFields, initial && 'labels' in initial ? initial.labels || {} : {}, prefix + 'labels.')
    : []
  plugin.appendChild(values)
  return (/** @type {PluginSetting} */ current) => {
    const changed = enabled && enabled.checked !== available
    if (enabled && !enabled.checked) return changed ? { changed: true, value: defaultOn ? false : undefined } : { changed: false }
    const fields = readFields(readers)
    const labelChanges = readFields(labels)
    if (Object.keys(labelChanges).length) {
      const next = patch(current && 'labels' in current ? current.labels : undefined, labelChanges)
      fields.labels = Object.keys(next).length ? next : undefined
    }
    return changed || Object.keys(fields).length
      ? { changed: true, value: patch(current || {}, fields) }
      : { changed: false }
  }
}

/** @param {SettingsContext} context @param {HTMLFormElement} form @param {Patch | undefined} initial */
function addBreakpoints(context, form, initial) {
  const document = context.ownerDocument
  const container = group(form, context.t(carouselLabel('breakpoints', 'Responsive breakpoints')))
  const add = document.createElement('button')
  add.className = 'locus-button locus-button--secondary locus-button--sm'
  add.name = 'addBreakpoint'
  add.type = 'button'
  add.textContent = context.t(carouselLabel('addBreakpoint', 'Add breakpoint'))
  container.appendChild(add)
  /** @type {{original: string, width: ReadField, reads: ReadField[]}[]} */
  const entries = []

  const addRow = (/** @type {string} */ original, /** @type {Patch} */ overrides) => {
    const row = element(document, 'fieldset', 'oe-carousel-block__breakpoint')
    const rowTitle = document.createElement('legend')
    rowTitle.textContent = context.t(carouselLabel('breakpoint', 'Breakpoint'))
    row.appendChild(rowTitle)
    const width = appendField(context, row, {
      name: 'breakpointWidth', label: carouselLabel('breakpointWidth', 'Minimum width, px'),
      type: 'number', min: 0,
    }, original, '')
    const reads = installFields(context, row, [...layoutFields, ...motionFields, responsiveLoop, accessibleName], overrides)
    const entry = { original, width, reads }
    entries.push(entry)
    const remove = document.createElement('button')
    remove.className = 'locus-button locus-button--secondary locus-button--sm'
    remove.type = 'button'
    remove.name = 'removeBreakpoint'
    remove.textContent = context.t(carouselLabel('removeBreakpoint', 'Remove breakpoint'))
    remove.addEventListener('click', () => {
      const index = entries.indexOf(entry)
      if (index < 0) return
      entries.splice(index, 1)
      row.remove()
    })
    row.appendChild(remove)
    container.insertBefore(row, add)
    return /** @type {HTMLInputElement} */ (row.querySelector('[name="breakpointWidth"]'))
  }
  for (const [width, overrides] of Object.entries(initial || {})) addRow(width, overrides)
  add.addEventListener('click', () => addRow('', {}).focus())
  return (/** @type {Patch | undefined} */ current) => {
    const responsive = { ...current }
    const retained = new Set(entries.map(entry => entry.original))
    let changed = false
    for (const width of Object.keys(initial || {})) {
      if (!retained.has(width)) {
        delete responsive[width]
        changed = true
      }
    }
    const staged = new Set()
    const edited = []
    for (const entry of entries) {
      const newWidth = entry.width()
      if ((!entry.original && !newWidth) || (newWidth && newWidth[1] === undefined)) throw new Error('Missing breakpoint width')
      const width = newWidth ? String(newWidth[1]) : entry.original
      if (staged.has(width)) throw new Error('Duplicate breakpoint width')
      if (width !== entry.original && Object.hasOwn(current ?? {}, width) && !Object.hasOwn(initial ?? {}, width)) {
        throw new Error('The breakpoint was added while editing')
      }
      staged.add(width)
      const changes = readFields(entry.reads, responsive[entry.original])
      if (!newWidth && !Object.keys(changes).length) continue
      edited.push([width, patch(responsive[entry.original], changes)])
      delete responsive[entry.original]
      changed = true
    }
    for (const [width, overrides] of edited) responsive[width] = overrides
    return changed ? { breakpoints: Object.keys(responsive).length ? responsive : undefined } : {}
  }
}

/** @param {SettingsContext} context @param {HTMLElement} parent @param {string[]} presets @param {string | undefined} initial */
function addRuntimePreset(context, parent, presets, initial) {
  const read = appendField(context, parent, runtimePresetField, initial, '')
  if (presets.length) {
    const list = context.ownerDocument.createElement('datalist')
    list.id = 'oe-carousel-runtime-presets-' + ++nextPresetList
    for (const name of presets) {
      const option = context.ownerDocument.createElement('option')
      option.value = name
      list.appendChild(option)
    }
    parent.querySelector('[name="runtimePreset"]')?.setAttribute('list', list.id)
    parent.appendChild(list)
  }
  return read
}

/**
 * Add the editable draft form to a settings panel and own it until the section closes.
 * @param {HTMLElement} outer @param {SettingsContext} context
 * @param {import('./settings.js').CarouselSettingsOptions} options @param {AbortSignal} parentSignal
 * @param {string} [slideId] @param {() => void} [onCommit]
 * @returns {void}
 */
export function appendAdvancedSettings(outer, context, options, parentSignal, slideId, onCommit) {
  const details = group(outer, context.t(carouselLabel('advancedSettings', 'Advanced settings')))
  details.className = 'oe-carousel-block__advanced'
  const Ctor = context.ownerDocument.defaultView?.AbortController ?? AbortController
  /** @type {AbortController | null} */
  let controller = null
  /** @type {HTMLFormElement | null} */
  let form = null
  const close = () => {
    controller?.abort()
    controller = null
    form?.remove()
    form = null
  }
  parentSignal.addEventListener('abort', close, { once: true })
  details.addEventListener('toggle', () => {
    if (!details.open) close()
    else if (!controller && details.isConnected && details.getClientRects().length) {
      controller = new Ctor()
      form = renderAdvancedSettings(context, options, controller.signal, slideId, onCommit)
      details.appendChild(form)
    }
  }, { signal: parentSignal })
}

/** @param {SettingsContext} context @param {import('./settings.js').CarouselSettingsOptions} options
 * @param {AbortSignal} signal @param {string} [slideId] @param {() => void} [onCommit] */
function renderAdvancedSettings(context, options, signal, slideId, onCommit) {
  const { ownerDocument: document } = context
  const initial = context.getData()
  const form = document.createElement('form')
  form.className = 'oe-carousel-block__advanced-form'
  form.noValidate = true
  const layout = group(form, context.t(carouselLabel('layoutOptions', 'Layout')))
  layout.open = true
  const core = installFields(context, layout, [...layoutFields, startIndex, accessibleName], initial.options)
  const motion = group(form, context.t(carouselLabel('motionOptions', 'Motion')))
  core.push(...installFields(context, motion, motionFields, initial.options))
  /** @type {[import('./settingsFields.js').Label, import('./settingsFields.js').PluginFields[]][]} */
  const pluginSections = [
    [carouselLabel('navigationOptions', 'Navigation'), navigationPlugins],
    [carouselLabel('playbackOptions', 'Playback'), playbackPlugins],
    [carouselLabel('appearanceOptions', 'Effects'), appearancePlugins],
  ]
  /** @type {Map<keyof PluginSettings, ReturnType<typeof addPlugin>>} */
  const pluginReads = new Map()
  for (const [title, definitions] of pluginSections) {
    const section = group(form, context.t(title))
    for (const definition of definitions) {
      pluginReads.set(definition.name, addPlugin(context, section, definition, initial.options.plugins?.[definition.name]))
    }
  }
  const readBreakpoints = addBreakpoints(context, form, initial.options.breakpoints)
  core.push(addRuntimePreset(context, form, Object.keys(options.runtimePresets ?? {}), initial.options.runtimePreset))
  const selected = initial.slides.find(slide => slide.id === slideId)
  const slideReads = selected ? installFields(context,
    group(form, context.t(carouselLabel('slideOptions', 'Slide delivery'))),
    [thumbField, slideLazyField, slideMetadataField], selected) : []

  const feedback = document.createElement('div')
  feedback.className = 'oe-carousel-block__settings-message locus-field__error'
  feedback.setAttribute('role', 'alert')
  feedback.hidden = true
  const showError = (/** @type {import('./settingsFields.js').Label} */ label) => {
    feedback.hidden = false
    feedback.textContent = context.t(label)
  }
  const invalid = carouselLabel('invalidSettings', 'Check the carousel settings.')
  const actions = element(document, 'div', 'oe-carousel-block__advanced-actions')
  const apply = document.createElement('button')
  apply.className = 'locus-button locus-button--primary'
  apply.type = 'submit'
  apply.textContent = context.t(carouselLabel('applySettings', 'Apply'))
  actions.appendChild(apply)
  form.append(feedback, actions)
  const active = () => !signal.aborted && form.isConnected && form.getClientRects().length > 0

  const draft = (/** @type {Readonly<import('../../shared/blockDataTypes.js').CarouselData>} */ current) => {
    const options = patch(current.options, { ...readFields(core, current.options), ...readBreakpoints(current.options.breakpoints) })
    /** @type {Partial<Record<keyof PluginSettings, unknown>>} */
    const changes = {}
    for (const [name, read] of pluginReads) {
      const result = read(current.options.plugins?.[name])
      if (result.changed) changes[name] = result.value
    }
    if (Object.keys(changes).length) {
      const plugins = patch(current.options.plugins, changes)
      if (Object.keys(plugins).length) options.plugins = plugins
      else delete options.plugins
    }
    const slideChanges = readFields(slideReads)
    let slides = current.slides
    if (Object.keys(slideChanges).length) {
      if (!slides.some(slide => slide.id === slideId)) throw new Error('The selected slide was removed')
      slides = slides.map(slide => slide.id === slideId ? patch(slide, slideChanges) : slide)
    }
    return carouselDataSchema.encode({ slides, options }).data
  }

  form.addEventListener('submit', event => {
    event.preventDefault()
    if (!active()) return
    let committed = false
    let rejected = false
    const update = () => context.updateData(current => {
      if (!active()) return current
      try {
        const next = draft(current)
        committed = true
        return next
      } catch {
        rejected = true
        return current
      }
    })
    if (options.focusOwner) retainControlFocus(options.focusOwner, update, event.submitter ?? undefined)
    else update()
    if (!active()) return
    if (rejected) showError(invalid)
    else if (committed) onCommit?.()
  }, { signal })

  const previewContext = options.preview
  if (previewContext) {
    const host = element(document, 'div', 'oe-carousel-block__preview')
    const button = document.createElement('button')
    button.className = 'locus-button locus-button--secondary'
    const show = carouselLabel('previewSettings', 'Preview')
    const hide = carouselLabel('closePreview', 'Close preview')
    button.type = 'button'
    button.name = 'previewSettings'
    button.textContent = context.t(show)
    actions.appendChild(button)
    form.appendChild(host)
    const Ctor = document.defaultView?.AbortController ?? AbortController
    /** @type {AbortController | null} */
    let previewController = null
    /** @type {ReturnType<typeof import('./preview.js').mountCarouselPreview> | null} */
    let preview = null
    const closePreview = () => {
      const retired = previewController
      previewController = null
      preview = null
      retired?.abort()
      if (previewController) return
      host.replaceChildren()
      if (!signal.aborted) button.textContent = context.t(show)
    }
    signal.addEventListener('abort', closePreview, { once: true })
    button.addEventListener('click', async () => {
      if (!active()) return
      if (previewController) { closePreview(); return }
      try { draft(context.getData()) } catch { showError(invalid); return }
      const controller = new Ctor()
      previewController = controller
      button.textContent = context.t(hide)
      try {
        const { mountCarouselPreview } = await import('./preview.js')
        if (!active() || controller.signal.aborted) return
        const candidate = mountCarouselPreview({
          container: host, data: draft(context.getData()), runtimePresets: options.runtimePresets,
          context: { ...previewContext, ownerDocument: document, signal: controller.signal },
        })
        if (!active() || controller.signal.aborted) {
          candidate.destroy()
          return
        }
        preview = candidate
        feedback.hidden = true
      } catch {
        if (!active() || controller.signal.aborted) return
        closePreview()
        showError(carouselLabel('previewLoadError', 'Could not show the preview.'))
      }
    }, { signal })
    form.addEventListener('change', () => {
      if (!preview || !active()) return
      try {
        preview.update(draft(context.getData()))
        feedback.hidden = true
      } catch { showError(invalid) }
    }, { signal })
  }
  return form
}
