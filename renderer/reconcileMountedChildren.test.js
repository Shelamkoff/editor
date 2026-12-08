import test from 'node:test'
import assert from 'node:assert/strict'
import { reconcileMountedChildren } from './reconcileMountedChildren.js'

function permutations(items) {
  if (items.length <= 1) return [items]
  return items.flatMap((item, index) => permutations(items.filter((_, position) => position !== index)).map(rest => [item, ...rest]))
}
function fixture(ids, focus, useNative = false) {
  const active = { name: 'nested input' }
  const doc = { activeElement: active }
  const nodes = new Map(ids.map(id => [id, {
    id, isConnected: true, parentNode: null,
    contains(value) { return this.id === focus && value === active },
    get nextSibling() { const children = this.parentNode?.children ?? []; return children[children.indexOf(this) + 1] ?? null },
  }]))
  const moves = []
  const parent = {
    ownerDocument: doc, isConnected: true, children: [...nodes.values()],
    get firstChild() { return this.children[0] ?? null },
    getRootNode() { return doc },
    contains(value) { return this.children.some(child => child.contains(value)) },
    insertBefore(child, before) {
      if (child === before) return
      moves.push(child.id)
      if (child.contains(doc.activeElement)) doc.activeElement = null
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
  if (useNative) parent.moveBefore = (child, before) => { moves.push(child.id); parent.reorder(child, before) }
  return { parent, nodes, moves, active, doc }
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
