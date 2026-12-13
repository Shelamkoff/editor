import test from 'node:test'
import assert from 'node:assert/strict'

import { ProjectionAnimator } from './ProjectionAnimator.js'

class FakeAnimation {
  constructor() {
    this.cancelled = false
    this.onfinish = null
    this.oncancel = null
  }
  cancel() {
    this.cancelled = true
    this.oncancel?.()
  }
  finish() { this.onfinish?.() }
}

class FakeElement {
  constructor(document, top = 0, height = 20) {
    this.ownerDocument = document
    this.top = top
    this.height = height
    this.offsetHeight = height
    this.parentNode = null
    this.children = []
    this.style = {}
    this.className = ''
    this.attributes = {}
    this.animations = []
    this.inert = false
  }
  getBoundingClientRect() { return { top: this.top, height: this.height } }
  animate(frames, options) {
    const animation = new FakeAnimation()
    animation.frames = frames
    animation.options = options
    this.animations.push(animation)
    return animation
  }
  setAttribute(name, value) { this.attributes[name] = String(value) }
  appendChild(child) {
    child.remove()
    this.children.push(child)
    child.parentNode = this
    return child
  }
  insertBefore(child, anchor) {
    child.remove()
    const index = anchor ? this.children.indexOf(anchor) : this.children.length
    this.children.splice(index < 0 ? this.children.length : index, 0, child)
    child.parentNode = this
    return child
  }
  remove() {
    if (!this.parentNode) return
    const index = this.parentNode.children.indexOf(this)
    if (index >= 0) this.parentNode.children.splice(index, 1)
    this.parentNode = null
  }
}

function realm() {
  const document = {
    defaultView: {
      matchMedia: () => ({ matches: false }),
      getComputedStyle: () => ({ marginBottom: '4px' }),
    },
    createElement() { return new FakeElement(document) },
  }
  return document
}

test('initial projection remains animation-free until enable()', () => {
  const document = realm()
  const element = new FakeElement(document)
  const animator = new ProjectionAnimator({ insertMs: 10, moveMs: 10, removeMs: 10 })

  animator.animateInsert(element)
  assert.equal(element.animations.length, 0)

  animator.enable()
  animator.animateInsert(element)
  assert.equal(element.animations.length, 1)
  assert.equal(element.animations[0].options.duration, 10)
})

test('move animation preserves DOM identity and uses captured geometry', () => {
  const document = realm()
  const element = new FakeElement(document, 100)
  const animator = new ProjectionAnimator({ insertMs: 0, moveMs: 25, removeMs: 0 })
  animator.enable()

  const entries = new Map([['a', { element }]])
  const before = animator.capture(entries)
  element.top = 140
  animator.animateMoves(entries, before)

  assert.equal(element.animations.length, 1)
  assert.equal(element.animations[0].frames[0].transform, 'translateY(-40px)')
  assert.equal(element.animations[0].options.duration, 25)
})

test('removal animation uses an inert spacer instead of retaining plugin DOM', () => {
  const document = realm()
  const container = new FakeElement(document)
  const first = new FakeElement(document, 0, 30)
  const second = new FakeElement(document, 34, 30)
  container.appendChild(first)
  container.appendChild(second)

  const animator = new ProjectionAnimator({ insertMs: 0, moveMs: 0, removeMs: 40 })
  animator.enable()
  const snapshot = animator.captureRemoval(first, 0)
  first.remove()
  assert.equal(first.parentNode, null)

  animator.animateRemovals(container, [snapshot])
  const spacer = container.children[0]
  assert.notEqual(spacer, first)
  assert.equal(spacer.inert, true)
  assert.equal(spacer.attributes['aria-hidden'], 'true')
  assert.equal(spacer.animations[0].options.duration, 40)

  spacer.animations[0].finish()
  assert.equal(container.children.includes(spacer), false)
})

test('reduced motion suppresses projection animations', () => {
  const document = realm()
  document.defaultView.matchMedia = () => ({ matches: true })
  const element = new FakeElement(document)
  const animator = new ProjectionAnimator({ insertMs: 10, moveMs: 10, removeMs: 10 })
  animator.enable()

  animator.animateInsert(element)
  assert.equal(element.animations.length, 0)
})

test('animation durations reject invalid values', () => {
  for (const value of [-1, Number.NaN, Number.POSITIVE_INFINITY, '10']) {
    assert.throws(() => new ProjectionAnimator({ moveMs: value }), /moveMs/)
  }
})

test('failed spacer insertion rolls back a partially mutated container', () => {
  const document = realm()
  const container = new FakeElement(document)
  const first = new FakeElement(document, 0, 30)
  const survivor = new FakeElement(document, 35, 30)
  container.appendChild(first)
  container.appendChild(survivor)
  const animator = new ProjectionAnimator({ insertMs: 0, moveMs: 0, removeMs: 40 })
  animator.enable()
  const snapshot = animator.captureRemoval(first, 0)
  first.remove()
  const originalInsert = container.insertBefore
  container.insertBefore = function(node, anchor) {
    originalInsert.call(this, node, anchor)
    throw new Error('DOM insertion failed after mutation')
  }

  animator.animateRemovals(container, [snapshot])
  assert.deepEqual(container.children, [survivor],
    'partially inserted animation spacer leaked into committed document')
  assert.equal(survivor.parentNode, container)
  animator.destroy()
  assert.deepEqual(container.children, [survivor])
})

test('animation completion does not delete a spacer adopted by another container', () => {
  const document = realm()
  const container = new FakeElement(document)
  const outside = new FakeElement(document)
  const first = new FakeElement(document, 0, 30)
  container.appendChild(first)
  const animator = new ProjectionAnimator({ removeMs: 40 })
  animator.enable()
  const snapshot = animator.captureRemoval(first, 0)
  first.remove()
  animator.animateRemovals(container, [snapshot])
  const spacer = container.children[0]
  const animation = spacer.animations[0]
  outside.appendChild(spacer)
  animation.finish()

  assert.equal(spacer.parentNode, outside,
    'stale animation callback removed a node that another owner adopted')
  assert.deepEqual(outside.children, [spacer])
  animator.destroy()
  assert.deepEqual(outside.children, [spacer])
})

test('animator destruction does not remove a spacer moved to another owner', () => {
  const document = realm()
  const container = new FakeElement(document)
  const outside = new FakeElement(document)
  const first = new FakeElement(document, 0, 30)
  container.appendChild(first)
  const animator = new ProjectionAnimator({ removeMs: 40 })
  animator.enable()
  const snapshot = animator.captureRemoval(first, 0)
  first.remove()
  animator.animateRemovals(container, [snapshot])
  const spacer = container.children[0]
  outside.appendChild(spacer)

  animator.destroy()
  assert.equal(spacer.parentNode, outside,
    'destroy() removed a DOM node now owned by another container')
  assert.deepEqual(outside.children, [spacer])
})
test('a failed removal spacer allocation does not abort later visual-only animations', () => {
  const document = realm()
  const container = new FakeElement(document)
  const first = new FakeElement(document, 0, 30)
  const second = new FakeElement(document, 40, 30)
  container.appendChild(first)
  container.appendChild(second)
  const animator = new ProjectionAnimator({ removeMs: 40 })
  animator.enable()
  const snapshots = [
    animator.captureRemoval(first, 0),
    animator.captureRemoval(second, 1),
  ]
  first.remove()
  second.remove()
  const createElement = document.createElement
  let allocations = 0
  document.createElement = function (...args) {
    if (++allocations === 1) throw new Error('optional animation DOM unavailable')
    return createElement.apply(this, args)
  }

  assert.doesNotThrow(() => animator.animateRemovals(container, snapshots),
    'optional animation allocation failure escaped after document commit')
  assert.equal(allocations, 2,
    'failed animation staging prevented an independent later animation')
  assert.equal(container.children.length, 1)
  const survivor = container.children[0]
  assert.equal(survivor.className, 'oe-block-removal-spacer')
  animator.destroy()
  assert.deepEqual(container.children, [], 'visual-only spacer was not released')
})

test('a failing spacer removal does not strand independent animator resources', () => {
  const document = realm()
  const container = new FakeElement(document)
  const first = new FakeElement(document, 0, 30)
  const second = new FakeElement(document, 40, 30)
  container.appendChild(first)
  container.appendChild(second)
  const animator = new ProjectionAnimator({ removeMs: 40 })
  animator.enable()
  const snapshots = [
    animator.captureRemoval(first, 0),
    animator.captureRemoval(second, 1),
  ]
  first.remove()
  second.remove()
  animator.animateRemovals(container, snapshots)
  const [failing, independent] = container.children
  failing.remove = () => { throw new Error('broken DOM removal adapter') }

  assert.doesNotThrow(() => animator.destroy(),
    'one failing visual-only spacer interrupted editor teardown')
  assert.equal(independent.parentNode, null,
    'unrelated removal spacer remained mounted after a sibling cleanup failure')
  assert.deepEqual(container.children, [failing])
})


// A projection may be replaced or reordered between the geometry snapshot
// and the committed animation. Only a retained element owns that snapshot.
test('move animation uses retained identity and ignores replaced, absent and stationary nodes', t => {
  const document = realm()
  const animator = new ProjectionAnimator({ moveMs: 25 })
  t.after(() => animator.destroy())
  animator.enable()
  const moved = new FakeElement(document, 60), stationary = new FakeElement(document, 80)
  const replaced = new FakeElement(document, 100), absent = new FakeElement(document, 120)
  const before = animator.capture(new Map([
    ['moved', { element: moved }], ['stationary', { element: stationary }],
    ['replaced', { element: replaced }], ['absent', { element: absent }],
  ]))
  const replacement = new FakeElement(document, 160), inserted = new FakeElement(document, 10)
  moved.top = 20
  stationary.top = 80
  absent.top = 300
  animator.animateMoves(new Map([
    ['moved', { element: moved }], ['stationary', { element: stationary }],
    ['replaced', { element: replacement }], ['inserted', { element: inserted }],
  ]), before)
  assert.equal(moved.animations.length, 1)
  assert.deepEqual(moved.animations[0].frames, [{ transform: 'translateY(40px)' }, { transform: 'translateY(0)' }])
  for (const element of [stationary, replaced, replacement, absent, inserted]) assert.deepEqual(element.animations, [])
})

test('reduced motion applies to both captured movement and pending removal even if the preference changes', t => {
  const document = realm()
  let reduced = false
  document.defaultView.matchMedia = query => {
    assert.equal(query, '(prefers-reduced-motion: reduce)')
    return { matches: reduced }
  }
  const container = new FakeElement(document), removed = new FakeElement(document, 0, 30)
  const survivor = new FakeElement(document, 34, 30)
  container.appendChild(removed); container.appendChild(survivor)
  const animator = new ProjectionAnimator({ moveMs: 25, removeMs: 40 })
  t.after(() => animator.destroy())
  animator.enable()
  const entries = new Map([['a', { element: survivor }]])
  const before = animator.capture(entries), removal = animator.captureRemoval(removed, 0)
  removed.remove()
  survivor.top = 0
  reduced = true
  assert.equal(animator.capture(entries).size, 0)
  assert.equal(animator.captureRemoval(survivor, 0), null)
  animator.animateMoves(entries, before)
  animator.animateRemovals(container, [removal])
  assert.deepEqual(survivor.animations, [])
  assert.deepEqual(container.children, [survivor])
  assert.equal(removed.parentNode, null)
  reduced = false
  animator.animateMoves(entries, before)
  assert.equal(survivor.animations.length, 1)
})

test('zero-duration projection skips all animation geometry and presentation writes', t => {
  const document = realm(), container = new FakeElement(document), element = new FakeElement(document)
  container.appendChild(element)
  const animator = new ProjectionAnimator({ insertMs: 0, moveMs: 0, removeMs: 0 })
  t.after(() => animator.destroy())
  animator.enable()
  let measurements = 0, allocations = 0
  element.getBoundingClientRect = () => { measurements++; return { top: 10, height: 20 } }
  const create = document.createElement
  document.createElement = (...args) => { allocations++; return create(...args) }
  const entries = new Map([['a', { element }]])
  assert.equal(animator.capture(entries).size, 0)
  assert.equal(animator.captureRemoval(element, 0), null)
  animator.animateInsert(element)
  animator.animateMoves(entries, new Map([['a', { element, top: 100 }]]))
  animator.animateRemovals(container, [{ index: 0, height: 20, marginBottom: 4, ownerDocument: document }])
  assert.equal(measurements, 0)
  assert.equal(allocations, 0)
  assert.deepEqual(element.animations, [])
  assert.deepEqual(container.children, [element])
})

for (const retire of ['cancel', 'next projection']) {
  test(`removal spacer preserves its footprint and releases its owned node on ${retire}`, t => {
    const document = realm(), container = new FakeElement(document)
    document.defaultView.getComputedStyle = () => ({ marginBottom: '6.5px' })
    const first = new FakeElement(document), removed = new FakeElement(document, 20, 42), last = new FakeElement(document)
    for (const node of [first, removed, last]) container.appendChild(node)
    const animator = new ProjectionAnimator({ removeMs: 40 })
    t.after(() => animator.destroy())
    animator.enable()
    const snapshot = animator.captureRemoval(removed, 1)
    removed.remove()
    animator.animateRemovals(container, [snapshot])
    const spacer = container.children[1], animation = spacer.animations[0]
    assert.notEqual(spacer, removed)
    assert.deepEqual(container.children, [first, spacer, last])
    assert.equal(spacer.style.height, '42px')
    assert.equal(spacer.style.maxHeight, '42px')
    assert.equal(spacer.style.marginBottom, '6.5px')
    assert.equal(spacer.style.pointerEvents, 'none')
    assert.deepEqual(animation.frames, [
      { opacity: 1, height: '42px', maxHeight: '42px', marginBottom: '6.5px' },
      { opacity: 0, height: '0px', maxHeight: '0px', marginBottom: '0px' },
    ])
    if (retire === 'cancel') animation.cancel()
    else animator.capture(new Map([['first', { element: first }], ['last', { element: last }]]))
    assert.deepEqual(container.children, [first, last])
    assert.equal(spacer.parentNode, null)
    // Even a late completion must not affect a subsequent owner of this node.
    const foreign = new FakeElement(document)
    foreign.appendChild(spacer)
    animation.finish()
    animator.destroy()
    assert.deepEqual(foreign.children, [spacer])
    assert.deepEqual(container.children, [first, last])
  })
}

test('removing non-adjacent blocks in reverse order collapses their original slots', () => {
  const document = realm()
  const container = new FakeElement(document)
  const [a, b, c, d, e] = [20, 30, 40, 50, 60].map(height =>
    container.appendChild(new FakeElement(document, 0, height)))
  const animator = new ProjectionAnimator({ removeMs: 40 })
  animator.enable()
  const snapshots = [animator.captureRemoval(d, 3), animator.captureRemoval(b, 1)]
  d.remove()
  b.remove()
  animator.animateRemovals(container, snapshots)
  assert.deepEqual(container.children.map(element => element.inert ? element.style.height : element.height),
    [20, '30px', 40, '50px', 60])
  animator.destroy()
  assert.deepEqual(container.children, [a, c, e])
})
