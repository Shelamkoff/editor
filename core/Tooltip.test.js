import assert from 'node:assert/strict'
import test from 'node:test'
import { getEventListeners } from 'node:events'
import { Tooltip, formatShortcut } from './Tooltip.js'

function tooltipHarness() {
  const callbacks = []
  const cleared = []
  const attributes = new Map()
  const anchor = Object.assign(new EventTarget(), {
    getBoundingClientRect: () => ({ left: 20, width: 80, top: 20, bottom: 40, height: 20 }),
    getAttribute: name => attributes.get(name) ?? null,
    setAttribute: (name, value) => attributes.set(name, value),
    removeAttribute: name => attributes.delete(name),
  })
  let popup = null
  const document = Object.assign(new EventTarget(), {
    createElement() {
      return {
        className: '',
        style: { display: '' },
        textContent: '',
        children: [],
        attributes: new Map(),
        setAttribute(name, value) { this.attributes.set(name, value) },
        replaceChildren(...children) { this.children = children },
        append(...children) { this.children.push(...children) },
        getBoundingClientRect() { return { width: 100, height: 24 } },
        remove() { this.removed = true },
      }
    },
  })
  document.defaultView = Object.assign(new EventTarget(), {
    AbortController,
    navigator: { userAgent: 'Test' },
    innerWidth: 400,
    innerHeight: 300,
    setTimeout(callback) { callbacks.push(callback); return callbacks.length },
    clearTimeout(id) { cleared.push(id) },
  })
  const root = Object.assign(new EventTarget(), {
    ownerDocument: document,
    isConnected: true,
    contains: candidate => candidate === anchor,
    append(element) { popup = element },
  })
  return { root, anchor, callbacks, cleared, get popup() { return popup } }
}

test('a cancelled tooltip callback cannot recreate presentation or aria-describedby', () => {
  const h = tooltipHarness()
  const tooltip = new Tooltip(h.root)
  tooltip.show(h.anchor, 'Old')
  tooltip.hide()
  // The timer was already queued before clearTimeout was observed.
  h.callbacks[0]()
  assert.equal(h.popup.style.display, 'none')
  assert.equal(h.anchor.getAttribute('aria-describedby'), null)
  assert.deepEqual(h.cleared, [1])
  tooltip.destroy()
})

test('an earlier queued tooltip callback cannot overwrite a newer pending tooltip', () => {
  const h = tooltipHarness()
  const tooltip = new Tooltip(h.root)
  tooltip.show(h.anchor, 'Old')
  tooltip.show(h.anchor, 'New')
  h.callbacks[0]()
  assert.equal(h.popup.style.display, 'none', 'stale callback presented old content')
  tooltip.hide()
  assert.deepEqual(h.cleared, [1, 2], 'stale callback lost the newer cancellable timer')
  h.callbacks[1]()
  assert.equal(h.popup.style.display, 'none')
  assert.equal(h.anchor.getAttribute('aria-describedby'), null)

  tooltip.show(h.anchor, 'New')
  h.callbacks[2]()
  assert.equal(h.popup.style.display, 'flex')
  assert.equal(h.popup.children[0].textContent, 'New')
  assert.equal(h.anchor.getAttribute('aria-describedby'), h.popup.id)
  tooltip.hide()
  assert.equal(h.anchor.getAttribute('aria-describedby'), null)
  tooltip.destroy()
})

test('a retired timer cannot expose an already destroyed tooltip', () => {
  const h = tooltipHarness()
  const tooltip = new Tooltip(h.root)
  tooltip.show(h.anchor, 'Old')
  tooltip.destroy()
  h.callbacks[0]()
  assert.equal(h.popup.removed, true)
  assert.equal(h.popup.style.display, 'none')
  assert.equal(h.anchor.getAttribute('aria-describedby'), null)
})

function boundAnchor(rect = { left: 20, width: 80, top: 20, bottom: 40, height: 20 }) {
  const handlers = new Map()
  const attrs = new Map()
  return {
    handlers,
    addEventListener(type, fn) { handlers.set(type, fn) },
    fire(type) { handlers.get(type)?.() },
    getBoundingClientRect: () => rect,
    getAttribute: name => attrs.get(name) ?? null,
    setAttribute(name, value) { attrs.set(name, value) },
    removeAttribute(name) { attrs.delete(name) },
  }
}

test('an obsolete mouseleave does not cancel a newer anchor tooltip', () => {
  const h = tooltipHarness()
  const a = boundAnchor()
  const b = boundAnchor({ left: 120, width: 60, top: 20, bottom: 40, height: 20 })
  h.root.contains = node => node === a || node === b
  const tooltip = new Tooltip(h.root)
  tooltip.bind(a, () => 'Old')
  tooltip.bind(b, () => 'New')

  a.fire('mouseenter')
  b.fire('mouseenter')
  a.fire('mouseleave')
  h.callbacks[1]()
  assert.equal(h.popup.style.display, 'flex',
    'old anchor mouseleave canceled the new anchor pending tooltip')
  assert.equal(h.popup.children[0].textContent, 'New')
  assert.equal(b.getAttribute('aria-describedby'), h.popup.id)
  tooltip.destroy()
})

test('an obsolete blur does not hide another anchor already showing a tooltip', () => {
  const h = tooltipHarness()
  const a = boundAnchor()
  const b = boundAnchor({ left: 120, width: 60, top: 20, bottom: 40, height: 20 })
  h.root.contains = node => node === a || node === b
  const tooltip = new Tooltip(h.root)
  tooltip.bind(a, () => 'Old')
  tooltip.bind(b, () => 'New')
  a.fire('focus')
  h.callbacks[0]()
  b.fire('focus')
  h.callbacks[1]()
  a.fire('blur')
  assert.equal(h.popup.style.display, 'flex',
    'old anchor blur retired a newer active tooltip')
  assert.equal(b.getAttribute('aria-describedby'), h.popup.id)
  tooltip.destroy()
})

test('queued bound event after destroy never evaluates extension tooltip labels', () => {
  const h = tooltipHarness()
  const a = boundAnchor()
  h.root.contains = node => node === a
  const tooltip = new Tooltip(h.root)
  let labelCalls = 0
  tooltip.bind(a, () => { labelCalls++; return 'Unavailable' })
  tooltip.destroy()
  a.fire('mouseenter')
  assert.equal(labelCalls, 0,
    'retired tooltip still ran author-provided label callback')
  assert.equal(h.popup.removed, true)
})

test('throwing tooltip label does not leak the previous visible presentation', () => {
  const h = tooltipHarness()
  const b = boundAnchor({ left: 120, width: 60, top: 20, bottom: 40, height: 20 })
  h.root.contains = node => node === h.anchor || node === b
  const tooltip = new Tooltip(h.root)
  tooltip.show(h.anchor, 'Old')
  h.callbacks[0]()
  assert.equal(h.popup.style.display, 'flex')

  tooltip.bind(b, () => { throw new Error('extension tooltip label failed') })
  assert.doesNotThrow(() => b.fire('mouseenter'),
    'failed extension tooltip label propagated from a native mouse event')
  assert.equal(h.popup.style.display, 'none')
  assert.equal(h.anchor.getAttribute('aria-describedby'), null)
  tooltip.destroy()
})

test('tooltip label reentry cannot overwrite a newer owner', () => {
  const h = tooltipHarness()
  const first = boundAnchor()
  const successor = boundAnchor({left:120,width:60,top:20,bottom:40,height:20})
  h.root.contains = node => node === first || node === successor
  const tooltip = new Tooltip(h.root)
  tooltip.bind(first, () => {
    tooltip.show(successor, 'Successor')
    return 'Obsolete'
  })
  first.fire('mouseenter')
  assert.equal(h.callbacks.length, 1,
    'stale label result scheduled a second tooltip over the new presentation')
  h.callbacks[0]()
  assert.equal(h.popup.style.display, 'flex')
  assert.equal(h.popup.children[0].textContent, 'Successor')
  assert.equal(successor.getAttribute('aria-describedby'), h.popup.id)
  assert.equal(first.getAttribute('aria-describedby'), null)
  tooltip.destroy()
})

test('tooltip geometry reentry cannot publish an obsolete tooltip', () => {
  const h = tooltipHarness()
  const first = boundAnchor()
  const successor = boundAnchor({left:120,width:60,top:20,bottom:40,height:20})
  h.root.contains = node => node === first || node === successor
  const tooltip = new Tooltip(h.root)
  const originalRect = first.getBoundingClientRect
  let reentered = false
  first.getBoundingClientRect = () => {
    if (!reentered) {
      reentered = true
      tooltip.show(successor, 'Successor')
    }
    return originalRect()
  }
  tooltip.show(first, 'Obsolete')
  h.callbacks[0]()
  assert.equal(h.popup.style.display, 'none',
    'a retired geometry callback published its old tooltip over the new owner')
  assert.equal(first.getAttribute('aria-describedby'), null)
  h.callbacks[1]()
  assert.equal(h.popup.children[0].textContent, 'Successor')
  assert.equal(successor.getAttribute('aria-describedby'), h.popup.id)
  tooltip.destroy()
})
test('reentrant timer registration cannot replace the newest tooltip owner', () => {
  const h = tooltipHarness()
  const view = h.root.ownerDocument.defaultView
  const pending = new Map()
  let issued = 0
  let tooltip
  view.setTimeout = callback => {
    const id = ++issued
    pending.set(id, callback)
    if (id === 1) tooltip.show(h.anchor, 'Newest')
    return id
  }
  view.clearTimeout = id => pending.delete(id)
  tooltip = new Tooltip(h.root)
  tooltip.show(h.anchor, 'Obsolete')
  assert.deepEqual([...pending.keys()], [2],
    'a superseded registration left a stale tooltip timer alive')
  const current = pending.get(2)
  pending.delete(2)
  current()
  assert.equal(h.popup.children[0].textContent, 'Newest')
  tooltip.destroy()
  assert.deepEqual([...pending.keys()], [],
    'destroy must not retain or recreate a superseded host timer')
})

test('destroy during timer registration does not leave a tooltip timer alive', () => {
  const h = tooltipHarness()
  const view = h.root.ownerDocument.defaultView
  const pending = new Map()
  let tooltip
  view.setTimeout = callback => {
    pending.set(1, callback)
    tooltip.destroy()
    return 1
  }
  view.clearTimeout = id => pending.delete(id)
  tooltip = new Tooltip(h.root)
  tooltip.show(h.anchor, 'Retired')
  assert.deepEqual([...pending.keys()], [],
    'a destroyed tooltip retained a timer returned by its obsolete host registration')
  assert.equal(h.popup.removed, true)
})
test('reentrant timer cancellation cannot schedule over a newer tooltip owner', () => {
  const h = tooltipHarness()
  const view = h.root.ownerDocument.defaultView
  const timers = new Map()
  let nextId = 0
  let entered = false
  let tooltip
  view.setTimeout = callback => {
    const id = ++nextId
    timers.set(id, callback)
    return id
  }
  view.clearTimeout = id => {
    timers.delete(id)
    if (!entered) {
      entered = true
      tooltip.show(h.anchor, 'Newest')
    }
  }
  tooltip = new Tooltip(h.root)
  tooltip.show(h.anchor, 'Initial')
  tooltip.show(h.anchor, 'Obsolete')
  assert.equal(entered, true)
  assert.deepEqual([...timers.keys()], [2],
    'outer show() reentered after clearTimeout and stole the newer tooltip timer')
  const newest = timers.get(2)
  timers.delete(2)
  newest()
  assert.equal(h.popup.children[0].textContent, 'Newest')
  tooltip.destroy()
  assert.deepEqual([...timers.keys()], [])
})
test('synchronously fired tooltip registration does not resurrect a completed timer', () => {
  const h = tooltipHarness()
  const view = h.root.ownerDocument.defaultView
  const cleared = []
  view.setTimeout = callback => {
    callback()
    return 1
  }
  view.clearTimeout = id => cleared.push(id)
  const tooltip = new Tooltip(h.root)
  tooltip.show(h.anchor, 'Immediate')
  assert.equal(h.popup.style.display, 'flex')
  assert.equal(h.popup.children[0].textContent, 'Immediate')
  tooltip.destroy()
  assert.deepEqual(cleared, [],
    'an expired inline timer was wrongly resurrected as a pending lease')
  assert.equal(h.anchor.getAttribute('aria-describedby'), null)
})
test('tooltip child replacement reentry cannot display an obsolete owner', () => {
  const h = tooltipHarness()
  const successor = boundAnchor({ left: 120, width: 60, top: 30, bottom: 50, height: 20 })
  h.root.contains = node => node === h.anchor || node === successor
  const tooltip = new Tooltip(h.root)
  const replace = h.popup.replaceChildren.bind(h.popup)
  let reentered = false
  h.popup.replaceChildren = (...children) => {
    replace(...children)
    // Replacing a previously mounted child can synchronously notify an
    // external custom-element lifecycle, which may install a newer tooltip.
    if (!reentered) {
      reentered = true
      tooltip.show(successor, 'Newest')
    }
  }
  tooltip.show(h.anchor, 'Stale')
  h.callbacks[0]()
  assert.equal(reentered, true, 'test did not exercise child-replacement reentry')
  assert.equal(h.popup.style.display, 'none',
    'retired callback made an obsolete tooltip visible over a pending successor')
  assert.equal(h.anchor.getAttribute('aria-describedby'), null)
  h.callbacks[1]()
  assert.equal(h.popup.style.display, 'flex')
  assert.equal(h.popup.children[0].textContent, 'Newest')
  assert.equal(successor.getAttribute('aria-describedby'), h.popup.id)
  tooltip.destroy()
})
test('tooltip ARIA read reentry cannot assign a retired description', () => {
  const h = tooltipHarness()
  const successor = boundAnchor({ left: 140, width: 50, top: 40, bottom: 60, height: 20 })
  h.root.contains = node => node === h.anchor || node === successor
  const tooltip = new Tooltip(h.root)
  const getAttribute = h.anchor.getAttribute
  let reentered = false
  h.anchor.getAttribute = name => {
    if (name === 'aria-describedby' && !reentered) {
      reentered = true
      tooltip.show(successor, 'Newest')
    }
    return getAttribute(name)
  }
  tooltip.show(h.anchor, 'Retired')
  h.callbacks[0]()
  assert.equal(reentered, true)
  assert.equal(h.anchor.getAttribute('aria-describedby'), null,
    'stale ARIA description was published after a successor tooltip was acquired')
  h.callbacks[1]()
  assert.equal(h.popup.children[0].textContent, 'Newest')
  assert.equal(successor.getAttribute('aria-describedby'), h.popup.id)
  tooltip.destroy()
})


// Real event subscriptions and a deterministic timer/geometry port. This does
// not claim to model browser layout, native bubbling, or actual timer timing.
test('tooltip dismisses on its document events and removes only its own subscriptions', t => {
  const h = tooltipHarness(), doc = h.root.ownerDocument, view = doc.defaultView
  const eventSources = [[h.root, 'mousedown'], [doc, 'scroll'], [view, 'resize'],
    ...['mouseenter', 'mouseleave', 'focus', 'blur'].map(type => [h.anchor, type])]
  const external = () => {}
  for (const [target, type] of eventSources) target.addEventListener(type, external)
  const tooltip = new Tooltip(h.root)
  t.after(() => tooltip.destroy())
  let labels = 0
  tooltip.bind(h.anchor, () => { labels++; return 'Editor action' })
  for (const [target, type] of eventSources) assert.equal(getEventListeners(target, type).length, 2, type)
  for (const [target, type] of eventSources.slice(0, 3)) {
    h.anchor.dispatchEvent(new Event('mouseenter'))
    const queued = h.callbacks.at(-1)
    target.dispatchEvent(new Event(type))
    queued() // A callback already queued by the host cannot revive the tooltip.
    assert.equal(h.popup.style.display, 'none')
    assert.equal(h.anchor.getAttribute('aria-describedby'), null)
    h.anchor.dispatchEvent(new Event('focus'))
    h.callbacks.at(-1)()
    assert.equal(h.popup.style.display, 'flex')
    target.dispatchEvent(new Event(type))
    assert.equal(h.popup.style.display, 'none')
    assert.equal(h.anchor.getAttribute('aria-describedby'), null)
  }
  tooltip.destroy()
  tooltip.destroy()
  for (const [target, type] of eventSources) assert.deepEqual(getEventListeners(target, type), [external], type)
  assert.equal(labels, 6)
  h.anchor.dispatchEvent(new Event('focus'))
  assert.equal(labels, 6)
  assert.equal(h.popup.removed, true)
})

test('tooltip keeps unrelated accessible descriptions and positions its own presentation in the viewport', t => {
  const h = tooltipHarness(), view = h.root.ownerDocument.defaultView
  const tooltip = new Tooltip(h.root)
  t.after(() => tooltip.destroy())
  view.navigator.userAgent = 'Macintosh'
  h.anchor.setAttribute('aria-describedby', 'description hint')
  h.anchor.getBoundingClientRect = () => ({ left: 370, width: 20, top: 265, bottom: 285, height: 20 })
  tooltip.show(h.anchor, 'Undo', 'Mod+Shift+Z')
  h.callbacks.at(-1)()
  assert.equal(h.popup.attributes.get('role'), 'tooltip')
  assert.equal(h.popup.style.display, 'flex')
  assert.equal(h.popup.style.left, '344px')
  assert.equal(h.popup.style.top, '235px')
  assert.deepEqual(h.popup.children.map(child => child.textContent), ['Undo', '⌘⇧Z'])
  assert.equal(h.anchor.getAttribute('aria-describedby'), 'description hint ' + h.popup.id)
  // Another feature can acquire an accessible description while the tooltip is visible.
  h.anchor.setAttribute('aria-describedby', h.anchor.getAttribute('aria-describedby') + ' validation')
  tooltip.hide()
  assert.equal(h.anchor.getAttribute('aria-describedby'), 'description hint validation')
  h.anchor.getBoundingClientRect = () => ({ left: 0, width: 10, top: 20, bottom: 40, height: 20 })
  tooltip.show(h.anchor, 'Plain label')
  h.callbacks.at(-1)()
  assert.equal(h.popup.style.left, '56px')
  assert.equal(h.popup.style.top, '46px')
  assert.deepEqual(h.popup.children.map(child => child.textContent), ['Plain label'])
  tooltip.destroy()
  assert.equal(h.anchor.getAttribute('aria-describedby'), 'description hint validation')
})

for (const [label, invalidate] of [
  ['disconnected editor', h => { h.root.isConnected = false }],
  ['detached anchor', h => { h.root.contains = () => false }],
  ['zero width', h => { h.anchor.getBoundingClientRect = () => ({ width: 0, height: 20 }) }],
  ['zero height', h => { h.anchor.getBoundingClientRect = () => ({ width: 20, height: 0 }) }],
]) {
  test(`queued tooltip does not present a ${label}`, t => {
    const h = tooltipHarness(), tooltip = new Tooltip(h.root)
    t.after(() => tooltip.destroy())
    tooltip.show(h.anchor, 'Pending')
    invalidate(h)
    h.callbacks[0]()
    assert.equal(h.popup.style.display, 'none')
    assert.equal(h.anchor.getAttribute('aria-describedby'), null)
    assert.deepEqual(h.popup.children, [])
  })
}

test('shortcut presentation uses the navigator of its owning realm', () => {
  assert.equal(formatShortcut('Mod+Alt+K', { userAgent: 'Macintosh' }), '⌘⌥K')
  assert.equal(formatShortcut('Mod+Shift+Z', { userAgent: 'Windows NT', platform: 'Win32' }), 'Ctrl+Shift+Z')
  assert.equal(formatShortcut('Mod+Enter', { userAgent: '', platform: 'MacIntel' }), '⌘Enter')
  assert.equal(formatShortcut('', {}), '')
})

test('a label failure after reentrant presentation cannot retire the newer tooltip', t => {
  const h = tooltipHarness(), successor = boundAnchor()
  h.root.contains = node => node === h.anchor || node === successor
  const tooltip = new Tooltip(h.root)
  t.after(() => tooltip.destroy())
  const failure = new Error('Retired label failed'), warnings = []
  t.mock.method(console, 'warn', (...args) => warnings.push(args))
  tooltip.bind(h.anchor, () => {
    tooltip.show(successor, 'Current')
    throw failure
  })
  h.anchor.dispatchEvent(new Event('mouseenter'))
  assert.equal(h.callbacks.length, 1)
  h.callbacks[0]()
  assert.equal(h.popup.style.display, 'flex')
  assert.equal(h.popup.children[0].textContent, 'Current')
  assert.equal(successor.getAttribute('aria-describedby'), h.popup.id)
  assert.equal(h.anchor.getAttribute('aria-describedby'), null)
  assert.equal(warnings.length, 1)
  assert.equal(warnings[0][1], failure)
})
