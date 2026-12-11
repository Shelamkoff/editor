import test from 'node:test'
import assert from 'node:assert/strict'
import { collectObjectUrlReferences, ObjectUrlReferences } from './ObjectUrlReferences.js'
import { HistoryStore } from './HistoryStore.js'

const url = 'blob:https://example.test/temporary'
const other = 'blob:https://example.test/other'
const block = (id, value) => ({ id, type: 'opaque', data: { value } })
const record = (id, before, after) => ({
  id, origin: 'user', name: 'edit',
  changes: [{ kind: 'block.update', id: 'a', before: block('a', before), after: block('a', after) }],
})

test('literal URL references include embedded strings and opaque data keys without retaining unrelated payload', () => {
  const refs = collectObjectUrlReferences({
    text: '<img src="' + url + '">',
    nested: [{ [other]: true }, { src: url }, { src: url }],
    unrelated: 'ordinary text',
  })
  assert.deepEqual(refs, new Set([url + '">', url, other]))
  const index = new ObjectUrlReferences()
  index.add(refs)
  assert.equal(index.has(url), true)
  assert.equal(index.has(other), true)
  index.remove(new Set([url]))
  assert.equal(index.has(url), true, 'embedded reference remains')
  index.remove(collectObjectUrlReferences('<img src="' + url + '">'))
  assert.equal(index.has(url), false)
  assert.equal(index.has(other), true)
})

test('document changes count identical references across multiple blocks and ignore moves', () => {
  const index = new ObjectUrlReferences()
  const a = block('a', url), b = block('b', url)
  index.add(collectObjectUrlReferences(a))
  index.add(collectObjectUrlReferences(b))
  index.applyDocumentChanges([{ kind: 'block.move', id: 'a', from: 0, to: 1 },
    { kind: 'block.remove', block: a }])
  assert.equal(index.has(url), true)
  index.applyDocumentChanges([{ kind: 'document.replace', before: { blocks: [b] }, after: { blocks: [block('c', other)] } }])
  assert.equal(index.has(url), false)
  assert.equal(index.has(other), true)
})

test('history retains resources through replay and releases evicted or discarded branches', () => {
  const history = new HistoryStore({ maxStack: 1 })
  history.push(record(1, 'before', url))
  assert.equal(history.retainsObjectURL(url), true)
  assert.equal(history.commitUndo(), true)
  assert.equal(history.peekRedo()?.id, 1)
  assert.equal(history.retainsObjectURL(url), true)
  assert.equal(history.commitRedo(), true)
  assert.equal(history.peekUndo()?.id, 1)
  assert.equal(history.canRedo, false)
  assert.equal(history.retainsObjectURL(url), true)
  assert.equal(history.commitUndo(), true)
  const plan = history.prepareRecord(record(2, 'before', other))
  assert.equal(history.retainsObjectURL(url), true, 'preparation cannot release accepted redo')
  plan.commit()
  plan.commit()
  assert.equal(history.retainsObjectURL(url), false)
  assert.equal(history.retainsObjectURL(other), true)
  history.push(record(3, 'independent', 'next'))
  assert.equal(history.retainsObjectURL(other), false)
})

test('coalesced history retains only the actual replay endpoints', () => {
  const history = new HistoryStore({ maxBytes: 1 })
  history.push(record(1, 'before', url))
  assert.equal(history.coalesce(record(2, url, other)), true)
  assert.equal(history.retainsObjectURL(url), false)
  assert.equal(history.retainsObjectURL(other), true)
  history.clear()
  assert.equal(history.retainsObjectURL(other), false)
})

test('stale prepared history cannot change the accepted reference counts', () => {
  const history = new HistoryStore({ maxStack: 1 })
  history.push(record(1, 'before', url))
  const stale = history.prepareRecord(record(2, 'old', other))
  history.push(record(3, 'new', 'next'))
  assert.throws(() => stale.commit(), /stale/)
  assert.equal(history.retainsObjectURL(url), false)
  assert.equal(history.retainsObjectURL(other), false)
})


test('equivalent scheme spellings and URL whitespace retain opaque IDs without folding path case', () => {
  const index = new ObjectUrlReferences()
  const mixed = 'B\tLo\nb:' + url.slice(5) + '#preview'
  const refs = collectObjectUrlReferences('prefix ' + mixed + ' suffix')
  index.add(refs)
  assert.equal(index.has(url), true)
  assert.equal(index.has(url.replace('blob:', 'BLOB:')), true)
  assert.equal(index.has(url.replace('temporary', 'Temporary')), false)
  index.remove(refs)
  assert.equal(index.has(url), false)
})

test('prefix lookup includes adjacent embedded references, refreshes after membership changes and bounds large prefixes', () => {
  const index = new ObjectUrlReferences()
  const nested = 'blob:https://blob:8443/path'
  const long = 'blob:' + 'x'.repeat(5000)
  const refs = collectObjectUrlReferences([url + ',' + other, nested, long])
  assert.equal(refs.has(long), false, 'A long reference retains only a prefix')
  index.add(refs)
  assert.equal(index.has(url), true)
  assert.equal(index.has(other), true)
  assert.equal(index.has(nested), true)
  assert.equal(index.has(long), true)
  assert.equal(index.has('blob:absent'), false)
  index.remove(refs)
  for (const value of [url, other, nested, long]) assert.equal(index.has(value), false)
  index.add(collectObjectUrlReferences(other + '#preview'))
  assert.equal(index.has(other), true)
  assert.equal(index.has(url), false)
})

test('HTML character references preserve object URL reachability without changing literal references', () => {
  const aliases = [
    url.replace('blob:', 'blob&#58;'),
    url.replace('blob:', 'b&#108;ob&#x3A;'),
    url.replace('blob:', 'blob&#58'),
    url.replaceAll(':', '&colon;').replaceAll('/', '&sol;').replaceAll('.', '&period;'),
    url.replace('blob:', 'B&Tab;L&NewLine;OB&colon;'),
    [...url].map(char => '&#' + char.charCodeAt(0) + ';').join(''),
  ]
  for (const alias of aliases) {
    const index = new ObjectUrlReferences()
    const refs = collectObjectUrlReferences({ html: '<a href="' + alias + '">Open</a>', [other]: true })
    index.add(refs)
    assert.equal(index.has(url), true, alias)
    assert.equal(index.has(other), true)
    assert.equal(index.has(url.replace('temporary', 'Temporary')), false)
    index.remove(refs)
    assert.equal(index.has(url), false)
    assert.equal(index.has(other), false)
  }
})

test('HTML decoding does not treat non-ASCII numeric references or nested escapes as a blob scheme', () => {
  const index = new ObjectUrlReferences()
  index.add(collectObjectUrlReferences([
    'blob&#x3ab;https://example.test/temporary',
    'blob&amp;#58;https://example.test/temporary',
    'blob&#0;https://example.test/temporary',
  ]))
  assert.equal(index.has(url), false)
})

test('accepted insert and update journals refresh exact and prefix queries without losing shared references', () => {
  const index = new ObjectUrlReferences()
  const first = block('a', url + '#preview'), sibling = block('b', url + '#preview')
  const updated = block('a', other + '#preview')
  assert.equal(index.has(url), false)
  index.applyDocumentChanges([{ kind: 'block.insert', block: first }, { kind: 'block.insert', block: sibling }])
  assert.equal(index.has(url), true)
  assert.equal(index.has(other), false)
  index.applyDocumentChanges([{ kind: 'block.update', before: first, after: updated }])
  assert.equal(index.has(url), true)
  assert.equal(index.has(other), true)
  index.applyDocumentChanges([{ kind: 'block.remove', block: sibling }])
  assert.equal(index.has(url), false)
  assert.equal(index.has(other), true)
  assert.equal(index.has(' \t' + other + '\r\n '), true)
  index.applyDocumentChanges([{ kind: 'block.remove', block: updated }])
  assert.equal(index.has(other), false)
})

for (const [cause, corrupt] of [
  ['missing reference', index => index.remove(new Set([other]))],
  ['unknown journal entry', index => index.applyDocumentChanges([{ kind: 'unknown' }])],
  ['explicit invalidation', index => index.invalidate()],
]) {
  test(`an unreliable derived index retains unknown resources after ${cause} until rebuilt`, () => {
    const index = new ObjectUrlReferences()
    index.add(collectObjectUrlReferences(url + '#preview'))
    assert.equal(index.has(url), true)
    assert.equal(index.has(other), false)
    corrupt(index)
    index.remove(collectObjectUrlReferences(url + '#preview'))
    assert.equal(index.has(url), true)
    assert.equal(index.has(other), true)
    index.clear()
    assert.equal(index.has(url), false)
    assert.equal(index.has(other), false)
    index.add(collectObjectUrlReferences(other + '#preview'))
    assert.equal(index.has(other), true)
    assert.equal(index.has(url), false)
  })
}
