import test from 'node:test'
import assert from 'node:assert/strict'
import { getEventListeners } from 'node:events'
import { InlineTriggerController } from './InlineTriggerController.js'

// Model the editor's registered field and native selection boundary, not the
// trigger parser. Real EventTargets own the controller's listener lifetime.
// Browser Range behavior remains covered by the native integration fixtures.
function authoring(t) {
  const queries = [], cancellations = [], keys = [], commits = [], errors = []
  const root = new EventTarget(), document = new EventTarget()
  const fields = new Map()
  let native = null, bookmark = null, composing = false, route = null
  let readOnly = false, accept = true, widgetOwned = false
  const point = (field, offset) => ({ blockId: field.blockId, fieldKey: field.fieldKey, offset })
  const createField = (blockId, fieldKey, mode = 'rich-text') => {
    const text = { nodeType: 3, textContent: '' }
    const element = { nodeType: 1, tagName: 'P', isConnected: true, childNodes: [text],
      hasAttribute: () => false, contains: node => node === element || node === text }
    text.parentNode = element
    const field = { blockId, fieldKey, mode, element, text }
    fields.set(blockId + ':' + fieldKey, field)
    return field
  }
  const select = (field, value, offset, anchor = point(field, offset)) => {
    field.text.textContent = value
    native = { focusNode: field.text, focusOffset: offset }
    bookmark = { anchor, focus: point(field, offset) }
    document.activeElement = field.element
  }
  document.defaultView = { AbortController, getSelection: () => native }
  root.ownerDocument = document
  root.contains = node => [...fields.values()].some(field => field.element.isConnected && field.element.contains(node))
  const definitions = { mention: { trigger: '@' }, tag: { trigger: '#' }, fox: { trigger: '🦊' } }
  const runtimes = Object.fromEntries(Object.keys(definitions).map(type => [type, {
    onTriggerQuery(session) { queries.push({ type, session }) },
    onTriggerKeydown(event, session) { keys.push({ type, event, session }); return 'handled' },
    onTriggerCancel() { cancellations.push(type) },
  }]))
  const controller = new InlineTriggerController({ root,
    registry: { inlineTypes: Object.keys(definitions), getInlineDefinition: type => definitions[type], getInlineRuntime: type => runtimes[type] },
    reconciler: {
      getEditableField: (id, key) => fields.get(id + ':' + key) ?? null,
      resolveEditableTarget: target => [...fields.values()].find(field => field.element.contains(target)) ?? null,
    },
    selection: { capture: () => bookmark },
    commands: { commitTrigger(type, session, data, options) { commits.push({ type, session, data, options }); return accept } },
    isComposing: () => composing, isReadOnly: () => readOnly,
    projection: { resolveWidgetElement: node => widgetOwned ? node : null },
    nativeInputRoute: () => route,
    reportError: error => errors.push(error),
  })
  t.after(() => controller.destroy())
  const emit = (target, type, properties = {}) => {
    const event = new Event(type, { cancelable: true })
    Object.defineProperty(event, 'target', { value: target })
    Object.assign(event, properties)
    root.dispatchEvent(event)
    return event
  }
  const a = createField('a', 'text'), b = createField('b', 'caption')
  return { root, document, controller, a, b, createField, select, emit, queries, cancellations, keys, commits, errors,
    get session() { return queries.at(-1)?.session },
    setRoute: value => { route = value }, setComposing: value => { composing = value },
    setReadOnly(value) { readOnly = value; controller.setReadOnly(value) },
    setNative: value => { native = value }, setWidgetOwned: value => { widgetOwned = value },
    setAccept: value => { accept = value },
  }
}

for (const [type, text, offset, start, query] of [
  ['mention', '@Ada', 4, 0, 'Ada'],
  ['mention', 'Before @Al tail', 10, 7, 'Al'],
  ['mention', 'Hi\u00a0@Zoë', 7, 3, 'Zoë'],
  ['tag', '@old #new', 9, 5, 'new'],
  ['fox', 'Say 🦊Zo tail', 8, 4, 'Zo'],
]) {
  test(`trigger ${type} publishes the exact query and UTF-16 interval at ${offset} in ${text}`, t => {
    const h = authoring(t)
    h.select(h.b, text, offset)
    assert.equal(h.controller.refresh(), true)
    assert.equal(h.queries.length, 1)
    assert.equal(h.queries[0].type, type)
    const session = h.session
    assert.equal(session.anchor, h.b.element)
    assert.deepEqual({ blockId: session.blockId, fieldKey: session.fieldKey, query: session.query, range: session.range },
      { blockId: 'b', fieldKey: 'caption', query, range: { start, end: offset } })
    assert.equal(Object.isFrozen(session), true)
    assert.equal(Object.isFrozen(session.range), true)
    const data = Object.freeze({ id: '0042', name: 'Selected entity' })
    const options = Object.freeze({ trailingText: '\u00a0' })
    assert.equal(session.commit(data, options), true)
    assert.equal(h.commits.length, 1)
    const { session: actual, ...request } = h.commits[0]
    assert.deepEqual(request, { type, data, options })
    assert.equal(request.data, data)
    assert.equal(request.options, options)
    assert.deepEqual({ blockId: actual.blockId, fieldKey: actual.fieldKey, query: actual.query, range: actual.range },
      { blockId: 'b', fieldKey: 'caption', query, range: { start, end: offset } })
    assert.equal(actual.anchor, h.b.element)
    assert.equal(h.controller.isActive, false)
    assert.equal(session.commit(data, options), false)
    assert.equal(h.commits.length, 1)
    assert.deepEqual(h.cancellations, [])
    assert.deepEqual(h.errors, [])
  })
}

for (const [name, arrange] of [
  ['embedded trigger', h => h.select(h.a, 'mail@Ada', 8)],
  ['whitespace after trigger', h => h.select(h.a, '@Ada Lovelace', 13)],
  ['trigger beyond caret', h => h.select(h.a, 'Before @Ada', 6)],
  ['noncollapsed author selection', h => h.select(h.a, '@Ada', 4, { blockId: 'a', fieldKey: 'text', offset: 1 })],
  ['another block anchor', h => h.select(h.a, '@Ada', 4, { blockId: 'b', fieldKey: 'text', offset: 4 })],
  ['another field anchor', h => h.select(h.a, '@Ada', 4, { blockId: 'a', fieldKey: 'caption', offset: 4 })],
  ['plain-text field', h => { h.a.mode = 'plain-text'; h.select(h.a, '@Ada', 4) }],
  ['native caret disagrees with bookmark', h => { h.select(h.a, '@Ada', 4); h.setNative({ focusNode: h.a.text, focusOffset: 3 }) }],
  ['native caret belongs to widget', h => { h.select(h.a, '@Ada', 4); h.setWidgetOwned(true) }],
  ['retired author field', h => { h.select(h.a, '@Ada', 4); h.a.element.isConnected = false }],
]) {
  test(`a trigger never opens for ${name}`, t => {
    const h = authoring(t)
    arrange(h)
    assert.equal(h.controller.refresh(), false)
    assert.equal(h.controller.isActive, false)
    assert.deepEqual(h.queries, [])
    assert.deepEqual(h.commits, [])
    assert.deepEqual(h.errors, [])
    // Independently prove the fixture can admit a real query after rejection.
    h.setWidgetOwned(false)
    h.select(h.b, ' @Valid', 7)
    assert.equal(h.controller.refresh(), true)
    assert.equal(h.session.query, 'Valid')
  })
}

test('successive query sessions preserve the original trigger start and only the latest can commit', t => {
  const h = authoring(t)
  h.select(h.a, 'Before @A', 9)
  h.emit(h.a.element, 'input')
  assert.equal(h.session.query, 'A')
  const first = h.session
  h.select(h.a, 'Before @Ada', 11)
  h.emit(h.a.element, 'input')
  assert.equal(h.queries.length, 2)
  const second = h.session
  assert.notEqual(first, second)
  assert.deepEqual(second.range, { start: 7, end: 11 })
  assert.equal(second.query, 'Ada')
  assert.equal(first.commit({ id: 'old' }), false)
  first.cancel()
  assert.equal(h.controller.isActive, true)
  assert.deepEqual(h.commits, [])
  assert.deepEqual(h.cancellations, [])
  // Re-read the live caret rather than replacing just the old query length.
  h.select(h.a, 'Before @Adams', 13)
  h.setAccept(false)
  assert.equal(second.commit({ id: 'denied' }), false)
  assert.equal(h.controller.isActive, true)
  assert.equal(h.commits.length, 1)
  assert.deepEqual(h.commits[0].session.range, { start: 7, end: 13 })
  h.setAccept(true)
  assert.equal(second.commit({ id: 'chosen' }), true)
  assert.equal(h.commits.length, 2)
  assert.deepEqual(h.commits[1].session.range, { start: 7, end: 13 })
  assert.equal(h.controller.isActive, false)
  assert.deepEqual(h.errors, [])
})

for (const [name, arrange] of [
  ['a changed prefix', h => h.select(h.a, 'Other! @Ada', 11)],
  ['removed trigger', h => h.select(h.a, 'Before  Ada', 11)],
  ['whitespace appended to the query', h => h.select(h.a, 'Before @Ada ', 12)],
  ['caret before the trigger', h => h.select(h.a, 'Before @Ada', 7)],
  ['another editable field', h => h.select(h.b, 'Before @Ada', 11)],
  ['replaced registered field', h => h.select(h.createField('a', 'text'), 'Before @Ada', 11)],
  ['new noncollapsed selection', h => h.select(h.a, 'Before @Ada', 11, { blockId: 'a', fieldKey: 'text', offset: 7 })],
]) {
  test(`a previously admitted trigger cannot commit after ${name}`, t => {
    const h = authoring(t)
    h.select(h.a, 'Before @Ada', 11)
    assert.equal(h.controller.refresh(), true)
    const retained = h.session
    arrange(h)
    assert.equal(retained.commit({ id: 'stale' }), false)
    assert.deepEqual(h.commits, [])
    h.document.dispatchEvent(new Event('selectionchange'))
    assert.equal(h.controller.isActive, false)
    assert.deepEqual(h.cancellations, ['mention'])
    assert.deepEqual(h.errors, [])
  })
}

for (const route of [{ status: 'stale' }, { status: 'failed' }, { status: 'committed', inside: true }]) {
  test(`native inline route ${JSON.stringify(route)} cannot open an unrelated trigger`, t => {
    const h = authoring(t)
    h.select(h.a, '@Ada', 4)
    h.setRoute(route)
    h.emit(h.a.element, 'input')
    assert.deepEqual(h.queries, [])
    assert.equal(h.controller.isActive, false)
    h.setRoute({ status: 'committed', inside: false })
    h.emit(h.a.element, 'input')
    assert.equal(h.session.query, 'Ada')
    assert.equal(h.controller.isActive, true)
  })
}

for (const [name, arrange] of [
  ['already prevented key', (h, event) => event.preventDefault()],
  ['composing key', (_h, event) => { event.isComposing = true }],
  ['legacy IME key', (_h, event) => { event.keyCode = 229 }],
  ['active composition', h => h.setComposing(true)],
]) {
  test(`active trigger leaves ${name} to the original owner`, t => {
    const h = authoring(t)
    h.select(h.a, '@Ada', 4)
    assert.equal(h.controller.refresh(), true)
    const event = new Event('keydown', { cancelable: true })
    Object.assign(event, { key: 'Enter' })
    arrange(h, event)
    const prevented = event.defaultPrevented
    h.root.dispatchEvent(event)
    assert.equal(event.defaultPrevented, prevented)
    assert.deepEqual(h.keys, [])
    assert.equal(h.controller.isActive, true)
    h.setComposing(false)
    const healthy = h.emit(h.a.element, 'keydown', { key: 'Enter' })
    assert.equal(healthy.defaultPrevented, true)
    assert.equal(h.keys.length, 1)
    assert.equal(h.keys[0].event, healthy)
    assert.equal(h.keys[0].session, h.session)
  })
}

test('popup query survives focus within the editor and retires when focus leaves; destruction removes its listeners', async t => {
  const h = authoring(t)
  h.select(h.a, '@Ada', 4)
  assert.equal(h.controller.refresh(), true)
  for (const type of ['compositionstart', 'compositionend', 'input', 'keydown', 'focusout']) {
    assert.equal(getEventListeners(h.root, type).length, 1)
  }
  assert.equal(getEventListeners(h.document, 'selectionchange').length, 1)
  h.document.activeElement = h.b.element
  h.emit(h.a.element, 'focusout')
  await Promise.resolve()
  assert.equal(h.controller.isActive, true)
  h.document.activeElement = {}
  h.emit(h.b.element, 'focusout')
  await Promise.resolve()
  assert.equal(h.controller.isActive, false)
  assert.deepEqual(h.cancellations, ['mention'])
  h.controller.destroy()
  for (const type of ['compositionstart', 'compositionend', 'input', 'keydown', 'focusout']) {
    assert.equal(getEventListeners(h.root, type).length, 0)
  }
  assert.equal(getEventListeners(h.document, 'selectionchange').length, 0)
  assert.deepEqual(h.cancellations, ['mention'])
})
