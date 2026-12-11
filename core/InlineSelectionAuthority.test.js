import test from 'node:test'
import assert from 'node:assert/strict'

import { InlineSelectionAuthority } from './InlineSelectionAuthority.js'

function fixture({ onReadSelection = null, restoreResult = true } = {}) {
  const ownerDocument = {
    createRange() {
      return {
        startContainer: null, endContainer: null,
        startOffset: 0, endOffset: 0, collapsed: true,
        setStart(node, offset) { this.startContainer = node; this.startOffset = offset; this.collapsed = false },
        setEnd(node, offset) { this.endContainer = node; this.endOffset = offset; this.collapsed = this.startContainer === node && this.startOffset === offset },
        cloneRange() { return { ...this } },
      }
    },
  }
  const field = {
    nodeType: 1,
    tagName: 'P',
    ownerDocument,
    contentEditable: 'true',
    hidden: false,
    isConnected: true,
    childNodes: [],
    closest() { return null },
    hasAttribute() { return false },
    contains(node) { return node === this || this.childNodes.includes(node) },
  }
  const text = {
    nodeType: 3,
    ownerDocument,
    textContent: 'Alpha',
    parentElement: field,
    parentNode: field,
    previousSibling: null,
  }
  field.childNodes.push(text)
  const root = {
    ownerDocument,
    isConnected: true,
    contains(node) { return node === field || node === text },
  }
  const runtime = {
    health: 'ready',
    readOnly: false,
    generation: 1,
    revision: 2,
    indexOf: id => id === 'block' ? 0 : -1,
    prepareExtensionValue: run => run(),
  }
  const shell = { ownerDocument, contains: node => field.contains(node) }
  const reconciler = {
    getElement: id => id === 'block' ? shell : null,
    getEditableField: (id, key) => id === 'block' && key === 'text'
      ? { key: 'text', mode: 'rich-text', element: field } : null,
    getEditableFields: id => id === 'block'
      ? [{ key: 'text', mode: 'rich-text', element: field }] : [],
  }
  let lease = 7
  let access = true
  let mutating = false
  let applied = []
  let bookmark = {
    anchor: { blockId: 'block', fieldKey: 'text', offset: 1 },
    focus: { blockId: 'block', fieldKey: 'text', offset: 4 },
  }
  let range = {
    startContainer: text, startOffset: 1,
    endContainer: text, endOffset: 4,
    collapsed: false,
    cloneRange() { return { ...this } },
  }
  const port = new InlineSelectionAuthority({
    root,
    runtime,
    reconciler,
    readSelection: () => {
      onReadSelection?.()
      return { range, bookmark }
    },
    restoreSelection(value) { applied.push(value); return restoreResult },
    lease: () => lease,
    canAccess: () => access,
    isMutating: () => mutating,
  })
  return {
    port, root, runtime, reconciler, field, text, ownerDocument,
    setLease(value) { lease = value },
    setAccess(value) { access = value },
    setMutation(value) { mutating = value },
    setBookmark(value) { bookmark = value },
    setRange(value) { range = value },
    get applied() { return applied },
  }
}

test('staged and retired scoped ports expose no range or selection authority', () => {
  const state = fixture()
  assert.equal(state.port.range, null)
  assert.equal(state.port.capture(), null)
  assert.equal(state.port.restore({}), false)
  assert.equal(state.port.activate(), true)
  assert.notEqual(state.port.range, null)
  const token = state.port.capture()
  assert.ok(token)
  assert.equal(state.port.isValid(token), true)
  state.port.revoke()
  assert.equal(state.port.isValid(token), false)
  assert.equal(state.port.range, null)
  assert.equal(state.port.capture(), null)
  assert.equal(state.port.restore(token), false)
  assert.equal(state.port.activate(), false)
  assert.deepEqual(state.applied, [])
})

test('foreign and forged tokens cannot restore or inspect their option getters', () => {
  const state = fixture()
  state.port.activate()
  const token = state.port.capture()
  const foreign = fixture()
  foreign.port.activate()
  const access = { get endOffsetDelta() { throw new Error('accessor invoked') } }
  assert.equal(state.port.restore({ ...token }, access), false)
  assert.equal(foreign.port.restore(token, access), false)
  assert.deepEqual(state.applied, [])
})

test('scoped restore preserves the owner-defined converted-range caret presentation', () => {
  const state = fixture()
  state.setBookmark({
    anchor: { blockId: 'block', fieldKey: 'text', offset: 1 },
    focus: { blockId: 'block', fieldKey: 'text', offset: 4 },
    conversionCaret: true,
  })
  state.port.activate()
  const token = state.port.capture()
  assert.equal(state.port.restore(token), true)
  assert.deepEqual(state.applied, [{
    anchor: { blockId: 'block', fieldKey: 'text', offset: 1 },
    focus: { blockId: 'block', fieldKey: 'text', offset: 4 },
    conversionCaret: true,
  }])
})

// Each condition starts with a live token. Never use an already stale token
// to prove that a second, independent authority boundary rejects restoration.
for (const [name, retire, permitsFreshCapture] of [
  ['revision', state => { state.runtime.revision++ }, true],
  ['generation', state => { state.runtime.generation++ }, true],
  ['native lease', state => state.setLease(9), true],
  ['read-only mode', state => { state.runtime.readOnly = true }, false],
  ['disallowed phase', state => state.setAccess(false), false],
  ['detached root', state => { state.root.isConnected = false }, false],
  ['failed runtime', state => { state.runtime.health = 'failed' }, false],
  ['destroyed runtime', state => { state.runtime.health = 'destroyed' }, false],
]) {
  test(`${name} independently retires a previously valid restoration token`, () => {
    const state = fixture()
    state.port.activate()
    const token = state.port.capture()
    assert.ok(token)
    assert.equal(state.port.isValid(token), true)
    retire(state)
    let optionReads = 0
    assert.equal(state.port.isValid(token), false)
    assert.equal(state.port.restore(token, { get endOffsetDelta() { optionReads++; return 0 } }), false)
    assert.equal(optionReads, 0, 'retired authority evaluated caller options')
    assert.deepEqual(state.applied, [])
    if (permitsFreshCapture) {
      const fresh = state.port.capture()
      assert.ok(fresh, 'the current presentation must still be usable')
      assert.equal(state.port.restore(fresh), true)
      assert.deepEqual(state.applied, [{
        anchor: { blockId: 'block', fieldKey: 'text', offset: 1 },
        focus: { blockId: 'block', fieldKey: 'text', offset: 4 },
      }])
    } else {
      assert.equal(state.port.range, null)
      assert.equal(state.port.capture(), null)
    }
  })
}

test('bookmark restore preserves direction, is non-cumulative and adjusts only DOM-order end', () => {
  const state = fixture()
  state.setBookmark({
    anchor: { blockId: 'block', fieldKey: 'text', offset: 4 },
    focus: { blockId: 'block', fieldKey: 'text', offset: 1 },
  })
  state.port.activate()
  const token = state.port.capture()
  assert.ok(token)
  assert.throws(() => state.port.restore(token, { endOffsetDelta: 1 }), /active formatting mutation/)
  state.setMutation(true)
  assert.equal(state.port.restore(token, { endOffsetDelta: 1 }), true)
  assert.equal(state.port.restore(token, { endOffsetDelta: 1 }), true)
  assert.deepEqual(state.applied, [
    { anchor: { blockId: 'block', fieldKey: 'text', offset: 5 }, focus: { blockId: 'block', fieldKey: 'text', offset: 1 } },
    { anchor: { blockId: 'block', fieldKey: 'text', offset: 5 }, focus: { blockId: 'block', fieldKey: 'text', offset: 1 } },
  ])
})

test('invalid end adjustments have no effect and malformed options reject before any focus', () => {
  const state = fixture()
  state.port.activate()
  const token = state.port.capture()
  assert.ok(token)
  state.setMutation(true)
  for (const options of [null, [], 7, 'delta']) {
    assert.throws(() => state.port.restore(token, options), TypeError)
  }
  for (const offset of [NaN, Infinity, 0.5, '1']) {
    assert.throws(() => state.port.restore(token, { endOffsetDelta: offset }), TypeError)
  }
  assert.equal(state.port.restore(token, { endOffsetDelta: 5 }), false)
  assert.equal(state.port.restore(token, { endOffsetDelta: -4 }), false)
  assert.deepEqual(state.applied, [])
})

test('a stale start or end boundary alone cannot mint new rights', () => {
  const state = fixture()
  state.port.activate()
  const current = state.port.range
  assert.ok(current)
  for (const staleRange of [{ ...current, startOffset: 0 }, { ...current, endOffset: 3 }]) {
    assert.equal(state.port.capture(staleRange), null)
  }
  assert.ok(state.port.capture(current))
  const second = state.port.range
  assert.notEqual(current, second)
  // Consumers can edit their own snapshot, not the live presentation.
  current.startOffset = 0
  assert.equal(state.port.range.startOffset, 1)
  assert.equal(state.port.range.endOffset, 4)
  const token = state.port.capture()
  assert.ok(token)
  assert.equal(state.port.restore(token), true)
  assert.deepEqual(state.applied, [{
    anchor: { blockId: 'block', fieldKey: 'text', offset: 1 },
    focus: { blockId: 'block', fieldKey: 'text', offset: 4 },
  }])
})

test('a native boundary inside an inline widget is rejected even at the correct logical offset', () => {
  const state = fixture()
  const widget = {
    nodeType: 1, tagName: 'SPAN', ownerDocument: state.ownerDocument,
    childNodes: [], parentNode: state.field, parentElement: state.field,
    previousSibling: null, hasAttribute: key => key === 'data-inline-plugin',
    getAttribute: () => null,
    closest(query) { return query === '[data-inline-plugin]' ? this : null },
  }
  state.text.previousSibling = widget
  state.field.childNodes = [widget, state.text]
  state.root.contains = node => state.field.contains(node)
  state.setBookmark({
    anchor: { blockId: 'block', fieldKey: 'text', offset: 0 },
    focus: { blockId: 'block', fieldKey: 'text', offset: 3 },
  })
  const legal = {
    startContainer: state.field, startOffset: 0,
    endContainer: state.text, endOffset: 2,
    collapsed: false, cloneRange() { return { ...this } },
  }
  state.port.activate()
  state.setRange(legal)
  const token = state.port.capture()
  assert.ok(token, 'the surrounding author boundary must be admitted')
  // Both starts map to offset zero. Only the native ownership is different.
  state.setRange({ ...legal, startContainer: widget })
  assert.equal(state.port.range, null)
  assert.equal(state.port.capture(), null)
  assert.equal(state.port.isValid(token), false)
  assert.equal(state.port.restore(token), false)
  assert.deepEqual(state.applied, [])
})

test('native endpoints that agree with the bookmark cannot divide a Unicode character', () => {
  const state = fixture()
  state.text.textContent = 'A😀Z'
  state.port.activate()
  const select = (start, end) => {
    state.setBookmark({ anchor: { blockId: 'block', fieldKey: 'text', offset: start },
      focus: { blockId: 'block', fieldKey: 'text', offset: end } })
    state.setRange({ startContainer: state.text, startOffset: start, endContainer: state.text, endOffset: end,
      collapsed: false, cloneRange() { return { ...this } } })
  }
  select(1, 3)
  const token = state.port.capture()
  assert.ok(token, 'selecting the entire character must work')
  assert.equal(state.port.restore(token), true)
  assert.deepEqual(state.applied, [{
    anchor: { blockId: 'block', fieldKey: 'text', offset: 1 },
    focus: { blockId: 'block', fieldKey: 'text', offset: 3 },
  }])
  for (const [start, end] of [[2, 4], [0, 2]]) {
    select(start, end)
    assert.equal(state.port.range, null)
    assert.equal(state.port.capture(), null)
  }
  assert.equal(state.applied.length, 1)
})

test('restoration returns the actual acceptance of its native selection owner', () => {
  const state = fixture({ restoreResult: false })
  state.port.activate()
  const token = state.port.capture()
  assert.ok(token)
  assert.equal(state.port.isValid(token), true)
  assert.equal(state.port.restore(token), false)
  assert.deepEqual(state.applied, [{
    anchor: { blockId: 'block', fieldKey: 'text', offset: 1 },
    focus: { blockId: 'block', fieldKey: 'text', offset: 4 },
  }])
})

test('split surrogate pair across authored text nodes is not an admissible logical caret', () => {
  const state = fixture()
  const low = {
    nodeType: 3,
    ownerDocument: state.ownerDocument,
    textContent: '\uDE00B',
    parentElement: state.field,
    parentNode: state.field,
    previousSibling: state.text,
  }
  state.text.textContent = 'A\uD83D'
  state.field.childNodes = [state.text, low]
  state.root.contains = node => node === state.field || state.field.childNodes.includes(node)
  state.port.activate()

  const split = {
    anchor: { blockId: 'block', fieldKey: 'text', offset: 0 },
    focus: { blockId: 'block', fieldKey: 'text', offset: 2 },
  }
  assert.equal(state.port.resolveOwnResult(split), null,
    'a logical split in a surrogate pair was admitted only because its halves occupy separate DOM Text nodes')

  const wholePair = {
    anchor: { blockId: 'block', fieldKey: 'text', offset: 1 },
    focus: { blockId: 'block', fieldKey: 'text', offset: 3 },
  }
  assert.notEqual(state.port.resolveOwnResult(wholePair), null,
    'surrounding a whole Unicode character should remain valid')

  state.text.textContent = 'A😀B'
  state.field.childNodes = [state.text]
  assert.equal(state.port.resolveOwnResult(split), null,
    'native normalization must not change whether a logical UTF-16 offset is admissible')
})

test('a removed or renamed field rejects token restoration without fallback', () => {
  const detached = fixture()
  detached.port.activate()
  const detachedToken = detached.port.capture()
  assert.ok(detachedToken)
  detached.field.isConnected = false
  assert.equal(detached.port.restore(detachedToken), false)
  assert.deepEqual(detached.applied, [])

  const renamed = fixture()
  renamed.port.activate()
  const oldToken = renamed.port.capture()
  assert.ok(oldToken)
  const field = { key: 'renamed', mode: 'rich-text', element: renamed.field }
  renamed.reconciler.getEditableField = (id, key) => id === 'block' && key === field.key ? field : null
  renamed.reconciler.getEditableFields = id => id === 'block' ? [field] : []
  renamed.setMutation(true)
  assert.equal(renamed.port.restore(oldToken), false)
  assert.deepEqual(renamed.applied, [])
  renamed.setMutation(false)
  const bookmark = {
    anchor: { blockId: 'block', fieldKey: 'renamed', offset: 1 },
    focus: { blockId: 'block', fieldKey: 'renamed', offset: 4 },
  }
  renamed.setBookmark(bookmark)
  const token = renamed.port.capture()
  assert.ok(token)
  assert.equal(renamed.port.restore(token), true)
  assert.deepEqual(renamed.applied, [bookmark])
})

test('a model-first operation can validate but does not restore native selection', () => {
  const state = fixture()
  state.port.activate()
  const token = state.port.capture()
  assert.equal(state.port.isValid(token), true)
  assert.deepEqual(state.applied, [])
  state.runtime.revision += 1
  assert.equal(state.port.isValid(token), false)
  assert.deepEqual(state.applied, [])
})

test('successful own panel result retargets current keyed fields without restoring native focus', () => {
  const state = fixture()
  state.port.activate()
  const original = state.port.capture()
  assert.ok(original)
  state.runtime.revision++
  const result = {
    anchor: { blockId: 'block', fieldKey: 'text', offset: 1 },
    focus: { blockId: 'block', fieldKey: 'text', offset: 4 },
  }
  const field = { ...state.field, childNodes: [] }
  const text = { ...state.text, textContent: 'Bravo', parentNode: field, parentElement: field }
  field.childNodes.push(text)
  const registration = { key: 'text', mode: 'rich-text', element: field }
  state.reconciler.getElement('block').contains = node => field.contains(node)
  state.reconciler.getEditableField = (id, key) => id === 'block' && key === registration.key ? registration : null
  state.reconciler.getEditableFields = id => id === 'block' ? [registration] : []
  state.root.contains = node => field.contains(node)

  const fresh = state.port.resolveOwnResult(result)
  assert.ok(fresh)
  assert.equal(fresh.startContainer, text)
  assert.equal(fresh.startOffset, 1)
  assert.equal(fresh.endContainer, text)
  assert.equal(fresh.endOffset, 4)
  assert.deepEqual(state.applied, [])
  state.setRange(fresh)
  state.setBookmark(result)
  const next = state.port.capture()
  assert.ok(next)
  assert.equal(state.port.isValid(original), false)
  assert.equal(state.port.isValid(next), true)
})


test('native selection drift rejects an old token before a queued selectionchange event', () => {
  const state = fixture()
  state.port.activate()
  const token = state.port.capture()
  assert.ok(token)
  state.setRange({
    startContainer: state.text, startOffset: 0,
    endContainer: state.text, endOffset: 3,
    collapsed: false,
    cloneRange() { return { ...this } },
    compareBoundaryPoints(which, expected) {
      return which === 0
        ? this.startOffset - expected.startOffset
        : this.endOffset - expected.endOffset
    },
  })
  state.setBookmark({
    anchor: { blockId: 'block', fieldKey: 'text', offset: 0 },
    focus: { blockId: 'block', fieldKey: 'text', offset: 3 },
  })
  assert.equal(state.port.isValid(token), false)
  assert.equal(state.port.restore(token), false)
  assert.deepEqual(state.applied, [])
})

for (const [name, change] of [['start', { startOffset: 0 }], ['end', { endOffset: 3 }]]) {
  test(`a mismatched native ${name} boundary cannot mint or restore formatting authority`, () => {
    const state = fixture()
    state.port.activate()
    const current = state.port.range
    const token = state.port.capture()
    assert.ok(token)
    assert.equal(state.port.isValid(token), true)
    state.setRange({ ...current, ...change })
    assert.equal(state.port.range, null)
    assert.equal(state.port.capture(), null)
    assert.equal(state.port.isValid(token), false)
    assert.equal(state.port.restore(token), false)
    assert.deepEqual(state.applied, [])
  })
}

test('hidden and no-longer-editable rich fields cannot receive scoped restorations', () => {
  const state = fixture()
  state.port.activate()
  const token = state.port.capture()
  assert.ok(token)
  state.field.hidden = true
  assert.equal(state.port.restore(token), false)
  assert.equal(state.port.range, null)
  state.field.hidden = false
  state.field.contentEditable = 'false'
  assert.equal(state.port.restore(token), false)
  assert.equal(state.port.capture(), null)
  assert.deepEqual(state.applied, [])
})
test('revoked selection owner cannot return a retained range after health observation', () => {
  const state = fixture()
  state.port.activate()
  Object.defineProperty(state.runtime, 'health', {
    configurable: true,
    get() {
      state.port.revoke()
      return 'ready'
    },
  })
  assert.equal(state.port.range, null,
    'a runtime health callback retired the range owner during its admission')
})

test('inline selection capture cannot mint authority after scope revocation in preparation', () => {
  const state = fixture()
  state.port.activate()
  state.runtime.prepareExtensionValue = operation => {
    state.port.revoke()
    return operation()
  }
  assert.equal(state.port.capture(), null,
    'capture issued a token after its plugin preparation revoked its owner')
})

test('inline selection resolution cannot return a range after its preparation revokes scope', () => {
  const state = fixture()
  state.port.activate()
  state.runtime.prepareExtensionValue = operation => {
    state.port.revoke()
    return operation()
  }
  const bookmark = {
    anchor: { blockId: 'block', fieldKey: 'text', offset: 1 },
    focus: { blockId: 'block', fieldKey: 'text', offset: 4 },
  }
  assert.equal(state.port.resolveOwnResult(bookmark), null,
    'a retired plugin was handed a fresh editable DOM range')
})

test('inline range access cannot return a selection after native read revokes its owner', () => {
  let state
  state = fixture({ onReadSelection: () => state.port.revoke() })
  state.port.activate()
  assert.equal(state.port.range, null,
    'the native reader retired the authority but a range was still returned')
})

test('inline token validity cannot survive revocation from an endpoint check', () => {
  const state = fixture()
  state.port.activate()
  const token = state.port.capture()
  assert.ok(token)
  const closest = state.field.closest
  let invoked = 0
  state.field.closest = (...args) => {
    if (++invoked === 1) state.port.revoke()
    return closest.apply(state.field, args)
  }
  assert.equal(state.port.isValid(token), false,
    'endpoint metadata observer retired the owner while its old token stayed valid')
  assert.equal(invoked > 0, true)
})
test('inline restore cannot move native selection after its final reader revokes authority', () => {
  const state = fixture()
  state.port.activate()
  const token = state.port.capture()
  assert.ok(token)
  const normalPrepare = state.runtime.prepareExtensionValue
  const oldClosest = state.field.closest
  let revokedDuringFinalRead = false
  state.runtime.prepareExtensionValue = operation => {
    const result = normalPrepare(operation)
    // The candidate has been calculated, but its final native-selection
    // verification has not yet begun.
    state.field.closest = (...args) => {
      if (!revokedDuringFinalRead) {
        revokedDuringFinalRead = true
        state.port.revoke()
      }
      return oldClosest.apply(state.field, args)
    }
    return result
  }
  assert.equal(state.port.restore(token), false,
    'a native selection read revoked the owner immediately before stale focus restoration')
  assert.equal(revokedDuringFinalRead, true)
  assert.deepEqual(state.applied, [],
    'a callback moved the caret after its owning inline presentation was destroyed')
})
test('inline selection capture refuses a token invalidated during revision observation', () => {
  for (const retirement of ['generation', 'lease']) {
    const state = fixture()
    state.port.activate()
    let observed = 0
    Object.defineProperty(state.runtime, 'revision', {
      configurable: true,
      get() {
        observed++
        if (observed === 1) {
          if (retirement === 'generation') state.runtime.generation++
          else state.setLease(8)
        }
        return 2
      },
    })
    assert.equal(state.port.capture(), null,
      retirement + ' changed while capture built its token; stale rights escaped')
    assert.equal(observed > 0, true)
  }
})

test('unproven native offsets reject even when a Range adapter has no comparator', () => {
  const state = fixture()
  state.port.activate()
  state.setRange({
    startContainer: state.text, startOffset: 0,
    endContainer: state.text, endOffset: 3,
    collapsed: false,
    cloneRange() { return { ...this } },
  })
  assert.equal(state.port.capture(), null)
  assert.equal(state.port.range, null)
  assert.deepEqual(state.applied, [])
})

test('capture accepts equivalent parent boundaries and retains authoritative backward direction', () => {
  const state = fixture()
  state.setBookmark({
    anchor: { blockId: 'block', fieldKey: 'text', offset: 5 },
    focus: { blockId: 'block', fieldKey: 'text', offset: 0 },
  })
  state.setRange({
    startContainer: state.text, startOffset: 0,
    endContainer: state.text, endOffset: 5,
    collapsed: false, cloneRange() { return { ...this } },
  })
  state.port.activate()
  const equivalent = {
    startContainer: state.field, startOffset: 0,
    endContainer: state.field, endOffset: 1,
    collapsed: false,
    // Distinct structural DOM points can still denote the same author offsets.
    compareBoundaryPoints() { return 1 },
  }
  const token = state.port.capture(equivalent)
  assert.ok(token, 'equivalent parent boundaries were rejected')
  assert.equal(state.port.restore(token), true)
  assert.deepEqual(state.applied, [{
    anchor: { blockId: 'block', fieldKey: 'text', offset: 5 },
    focus: { blockId: 'block', fieldKey: 'text', offset: 0 },
  }])
})

test('a field adopted into another document cannot supply a formatting range', () => {
  const state = fixture()
  state.port.activate()
  const token = state.port.capture()
  assert.ok(token)
  state.field.ownerDocument = {}
  assert.equal(state.port.range, null)
  assert.equal(state.port.capture(), null)
  assert.equal(state.port.restore(token), false)
  assert.deepEqual(state.applied, [])
})

test('a replaced same-key field cannot inherit a retained formatting token', () => {
  const state = fixture()
  state.port.activate()
  const token = state.port.capture()
  assert.ok(token)
  const replacement = { ...state.field, childNodes: [] }
  const text = { ...state.text, parentNode: replacement, parentElement: replacement }
  replacement.childNodes.push(text)
  state.reconciler.getElement('block').contains = node => node === replacement || node === text
  state.reconciler.getEditableField = () => ({ key: 'text', mode: 'rich-text', element: replacement })
  state.reconciler.getEditableFields = () => [{ key: 'text', mode: 'rich-text', element: replacement }]
  state.root.contains = node => node === replacement || node === text
  state.setRange({ startContainer: text, startOffset: 1, endContainer: text, endOffset: 4,
    collapsed: false, cloneRange() { return { ...this } } })
  let reads = 0
  assert.equal(state.port.restore(token, { get endOffsetDelta() { reads++; return 0 } }), false)
  assert.equal(reads, 0)
  assert.equal(state.port.isValid(token), false)
  assert.deepEqual(state.applied, [])
  assert.ok(state.port.capture(), 'a fresh token should address the current occurrence')
})

for (const offset of [-1, 0.5, Infinity, NaN, 6]) {
  test(`out-of-bounds native boundary ${offset} cannot be clamped into formatting authority`, () => {
    const state = fixture()
    state.port.activate()
    state.setRange({
      startContainer: state.text, startOffset: offset,
      endContainer: state.text, endOffset: 4,
      collapsed: false, cloneRange() { return { ...this } },
    })
    assert.equal(state.port.capture(), null)
    assert.equal(state.port.range, null)
  })
}

test('same-position DOM normalization preserves an existing token inside the same field', () => {
  const state = fixture()
  state.setRange({ startContainer: state.text, startOffset: 0,
    endContainer: state.text, endOffset: 5,
    collapsed: false, cloneRange() { return { ...this } } })
  state.setBookmark({ anchor: { blockId: 'block', fieldKey: 'text', offset: 0 },
    focus: { blockId: 'block', fieldKey: 'text', offset: 5 } })
  state.port.activate()
  const token = state.port.capture()
  assert.ok(token)
  state.setRange({ startContainer: state.field, startOffset: 0,
    endContainer: state.field, endOffset: 1,
    collapsed: false, cloneRange() { return { ...this } } })
  assert.equal(state.port.isValid(token), true)
  assert.equal(state.port.restore(token), true)
  assert.equal(state.applied.length, 1)
})

test('same-ID block replacement cannot adopt an existing field token', () => {
  const state = fixture()
  state.port.activate()
  const token = state.port.capture()
  const replacement = { ownerDocument: state.ownerDocument,
    contains: node => state.field.contains(node) }
  state.reconciler.getElement = () => replacement
  assert.equal(state.port.isValid(token), false)
  assert.equal(state.port.restore(token), false)
  assert.deepEqual(state.applied, [])
})

test('a hidden descendant cannot receive a retained token during its owning mutation', () => {
  const state = fixture()
  const span = { nodeType: 1, tagName: 'SPAN', ownerDocument: state.ownerDocument,
    childNodes: [state.text], parentNode: state.field, parentElement: state.field,
    closest: () => null, hasAttribute: () => false, getAttribute: () => null }
  state.field.childNodes = [span]
  state.text.parentNode = state.text.parentElement = span
  state.field.contains = node => node === state.field || node === span || node === state.text
  state.root.contains = state.field.contains
  state.port.activate()
  const token = state.port.capture()
  assert.ok(token)
  state.setMutation(true)
  state.ownerDocument.defaultView = {
    getComputedStyle: element => ({ display: element === span ? 'none' : 'block', visibility: 'visible' }),
  }
  assert.equal(state.port.restore(token), false)
  assert.deepEqual(state.applied, [])
})

for (const separateBlocks of [false, true]) {
  test(`backward selection follows declared ${separateBlocks ? 'block' : 'field'} order rather than endpoint offsets`, () => {
    const h = fixture()
    const second = { ...h.field, childNodes: [] }
    const secondText = { ...h.text, textContent: 'Bravo', parentNode: second, parentElement: second }
    second.childNodes.push(secondText)
    h.root.contains = node => h.field.contains(node) || second.contains(node)
    const firstId = separateBlocks ? 'z' : 'block'
    const secondId = separateBlocks ? 'a' : 'block'
    const firstField = { key: 'text', mode: 'rich-text', element: h.field }
    const secondField = { key: 'caption', mode: 'rich-text', element: second }
    const firstShell = { contains: node => h.field.contains(node) || (!separateBlocks && second.contains(node)) }
    const secondShell = separateBlocks ? { contains: node => second.contains(node) } : firstShell
    h.runtime.indexOf = id => id === firstId ? 0 : id === secondId ? 1 : -1
    h.reconciler.getElement = id => id === firstId ? firstShell : id === secondId ? secondShell : null
    h.reconciler.getEditableFields = id => separateBlocks
      ? id === firstId ? [firstField] : id === secondId ? [secondField] : []
      : id === firstId ? [firstField, secondField] : []
    h.reconciler.getEditableField = (id, key) => h.reconciler.getEditableFields(id).find(field => field.key === key)
    const start = { blockId: firstId, fieldKey: 'text', offset: 4 }
    const end = { blockId: secondId, fieldKey: 'caption', offset: 1 }
    const selected = { anchor: end, focus: start }
    h.setBookmark(selected)
    h.setRange({ startContainer: h.text, startOffset: 4, endContainer: secondText, endOffset: 1,
      collapsed: false, cloneRange() { return { ...this } } })
    h.port.activate()
    const token = h.port.capture()
    assert.ok(token)
    assert.equal(h.port.isValid(token), true)
    const range = h.port.resolveOwnResult(selected)
    assert.equal(range.startContainer, h.text)
    assert.equal(range.startOffset, 4)
    assert.equal(range.endContainer, secondText)
    assert.equal(range.endOffset, 1)
    assert.deepEqual(h.applied, [])
    assert.equal(h.port.restore(token), true)
    h.setMutation(true)
    assert.equal(h.port.restore(token, { endOffsetDelta: 2 }), true)
    assert.deepEqual(h.applied, [selected, { anchor: { ...end, offset: 3 }, focus: start }])
  })
}

test('range cloning cannot return a snapshot after the native adapter retires its owner', () => {
  const h = fixture()
  h.port.activate()
  let cloned = 0
  h.setRange({ ...h.port.range, cloneRange() {
    cloned++
    h.port.revoke()
    return { ...this }
  } })
  assert.equal(h.port.range, null)
  assert.equal(cloned, 1)
  assert.equal(h.port.capture(), null)
  assert.deepEqual(h.applied, [])
})
