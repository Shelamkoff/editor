import test from 'node:test'
import assert from 'node:assert/strict'
import { reconcileMountedChildren } from '../src/renderer/reconcileMountedChildren.js'

function permutations(items) {
  if (items.length <= 1) return [items]
  return items.flatMap((item, index) => permutations(items.filter((_, position) => position !== index)).map(rest => [item, ...rest]))
}
function fixture(ids, focus, useNative = false, inShadow = false) {
  const active = { name: 'nested input' }
  const doc = { activeElement: inShadow ? { name: 'shadow host' } : active }
  const root = inShadow ? { activeElement: active } : doc
  const nodes = new Map(ids.map(id => [id, {
    id, isConnected: true, parentNode: null,
    contains(value) { return this.id === focus && value === active },
    get nextSibling() { const children = this.parentNode?.children ?? []; return children[children.indexOf(this) + 1] ?? null },
  }]))
  const moves = []
  const parent = {
    ownerDocument: doc, isConnected: true, children: [...nodes.values()],
    get firstChild() { return this.children[0] ?? null },
    getRootNode() { return root },
    contains(value) { return this.children.some(child => child.contains(value)) },
    insertBefore(child, before) {
      if (child === before) return
      moves.push(child.id)
      if (child.contains(root.activeElement)) root.activeElement = null
      this.reorder(child, before)
    },
    reorder(child, before) {
      if (child.parentNode === this) this.children.splice(this.children.indexOf(child), 1)
      const index = before === null ? this.children.length : this.children.indexOf(before)
      assert.ok(index >= 0)
      this.children.splice(index, 0, child)
      child.parentNode = this
    },
  }
  for (const child of parent.children) child.parentNode = parent
  if (useNative) parent.moveBefore = (child, before) => {
    // Native state-preserving moves cannot transfer a disconnected node into
    // a connected tree. Ordinary insertBefore can insert it.
    if (child.isConnected !== parent.isConnected) throw new DOMException('Cannot move across connectedness', 'HierarchyRequestError')
    moves.push(child.id); parent.reorder(child, before)
  }
  return { parent, nodes, moves, active, doc, root }
}

test('fallback preserves the focused descendant across every permutation of four retained children', () => {
  const ids = ['a', 'b', 'c', 'd']
  for (const initial of permutations(ids)) for (const expected of permutations(ids)) for (const focus of ids) {
    const { parent, nodes, moves, active, doc } = fixture(initial, focus)
    const visited = []
    reconcileMountedChildren(parent, expected.map(id => nodes.get(id)), child => visited.push(child.id))
    assert.deepEqual(parent.children.map(child => child.id), expected)
    assert.deepEqual(visited, expected, 'ownership validation must retain the intended order')
    assert.equal(doc.activeElement, active)
    assert.ok(!moves.includes(focus), 'fallback detached the focused host')
  }
})

test('fallback handles new detached siblings and retained focus together', () => {
  const { parent, nodes, active, doc } = fixture(['a', 'b', 'c'], 'b')
  const newChild = { id: 'new', isConnected: false, parentNode: null, contains: () => false }
  reconcileMountedChildren(parent, [nodes.get('c'), newChild, nodes.get('b'), nodes.get('a')])
  assert.deepEqual(parent.children.map(child => child.id), ['c', 'new', 'b', 'a'])
  assert.equal(doc.activeElement, active)
})

test('native state-preserving moves remain preferred where available', () => {
  const { parent, nodes, moves, active, doc } = fixture(['a', 'b'], 'b', true)
  reconcileMountedChildren(parent, [nodes.get('b'), nodes.get('a')])
  assert.deepEqual(moves, ['b'])
  assert.deepEqual(parent.children.map(child => child.id), ['b', 'a'])
  assert.equal(doc.activeElement, active)
})


test('native reconciliation admits new disconnected nodes without detaching retained focus', () => {
  const { parent, nodes, active, doc } = fixture(['a', 'b', 'c'], 'b', true)
  const newChild = { id: 'new', get isConnected() { return this.parentNode?.isConnected ?? false }, parentNode: null, contains: () => false }
  const expected = [newChild, nodes.get('c'), nodes.get('b'), nodes.get('a')]
  reconcileMountedChildren(parent, expected)
  assert.deepEqual(parent.children, expected)
  assert.ok(expected.every(child => child.parentNode === parent))
  assert.equal(newChild.isConnected, true)
  assert.equal(doc.activeElement, active)
})

test('fallback preserves the focused descendant inside a shadow root', () => {
  const { parent, nodes, active, doc, root, moves } = fixture(['a', 'b', 'c'], 'c', false, true)
  const shadowHost = doc.activeElement
  const expected = [nodes.get('c'), nodes.get('a'), nodes.get('b')]
  reconcileMountedChildren(parent, expected)
  assert.deepEqual(parent.children, expected)
  assert.equal(root.activeElement, active)
  assert.equal(doc.activeElement, shadowHost)
  assert.ok(!moves.includes('c'), 'fallback must not detach the focused shadow descendant')
})

for (const native of [false, true]) {
  test(`ownership denial prevents moving the rejected child or later siblings (${native ? 'native' : 'fallback'})`, () => {
    const { parent, nodes, moves } = fixture(['a', 'b', 'c', 'd'], 'a', native)
    const failure = new Error('Pending output no longer belongs to the renderer')
    const visited = []
    const expected = ['b', 'd', 'c', 'a'].map(id => nodes.get(id))
    assert.throws(() => reconcileMountedChildren(parent, expected, child => {
      visited.push(child.id)
      if (child === nodes.get('d')) throw failure
    }), error => error === failure)
    assert.deepEqual(visited, ['b', 'd'])
    assert.deepEqual(parent.children.map(child => child.id).sort(), ['a', 'b', 'c', 'd'])
    assert.ok(parent.children.every(child => child.parentNode === parent))
    assert.ok(!moves.includes('d') && !moves.includes('c'), 'denied ownership must not perform subsequent DOM writes')
  })
}

for (const native of [false, true]) {
  const mode = native ? 'native' : 'fallback'
  test(`${mode} reconciliation retains identity and shadow focus when inserting two new siblings at arbitrary positions`, () => {
    const retained = ['a', 'b', 'c']
    const orders = permutations([...retained, 'new-left', 'new-right'])
    for (const initial of permutations(retained)) for (const order of orders) for (const focus of retained) {
      const { parent, nodes, active, doc, root } = fixture(initial, focus, native, true)
      const shadowHost = doc.activeElement
      for (const id of ['new-left', 'new-right']) nodes.set(id, {
        id, parentNode: null, contains: () => false,
        get isConnected() { return this.parentNode?.isConnected ?? false },
        get nextSibling() { const children = this.parentNode?.children ?? []; return children[children.indexOf(this) + 1] ?? null },
      })
      const expected = order.map(id => nodes.get(id))
      const visited = []
      reconcileMountedChildren(parent, expected, child => visited.push(child))
      assert.deepEqual(parent.children, expected)
      assert.deepEqual(visited, expected)
      for (const [index, node] of expected.entries()) {
        assert.equal(parent.children[index], node)
        assert.equal(node.parentNode, parent)
        assert.equal(node.isConnected, true)
      }
      assert.equal(root.activeElement, active)
      assert.equal(doc.activeElement, shadowHost)
    }
  })

  test(`${mode} reconciliation of an unchanged order still checks ownership without moving DOM`, () => {
    const { parent, nodes, active, doc, moves } = fixture(['a', 'b', 'c'], 'b', native)
    const expected = ['a', 'b', 'c'].map(id => nodes.get(id))
    const visited = []
    reconcileMountedChildren(parent, expected, child => visited.push(child))
    assert.deepEqual(visited, expected)
    assert.deepEqual(moves, [])
    assert.equal(doc.activeElement, active)
    const failure = new Error('Already positioned output no longer belongs to the renderer')
    visited.length = 0
    assert.throws(() => reconcileMountedChildren(parent, expected, child => {
      visited.push(child)
      if (child === nodes.get('b')) throw failure
    }), error => error === failure)
    assert.deepEqual(visited, expected.slice(0, 2))
    assert.deepEqual(moves, [])
    assert.deepEqual(parent.children, expected)
    assert.equal(doc.activeElement, active)
  })
}
