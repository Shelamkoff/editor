import test from 'node:test'
import assert from 'node:assert/strict'
import { DocumentStore } from './DocumentStore.js'

const block = (id, text = id) => ({ id, type: 'paragraph', dataVersion: 2, data: { text } })

for (const mode of ['edit', 'replace']) {
  test('prepared ' + mode + ' captures an independent state and cannot overwrite a successor', () => {
    const initial = { version: '2.0.0', blocks: [block('a'), block('b'), block('c')] }
    const firstDocument = {
      version: mode === 'replace' ? '2.1.0' : '2.0.0',
      blocks: [block('c'), block('a', 'Accepted'), block('x'), block('b')],
    }
    const laterDocument = {
      version: firstDocument.version,
      blocks: [block('b'), block('a', 'Accepted'), block('x', 'Later'), block('y')],
    }
    const lastDocument = { version: '2.2.0', blocks: [block('new', 'Successor')] }
    const store = new DocumentStore(initial)
    const draft = store.createDraft()
    if (mode === 'replace') {
      draft.replace({ version: '2.1.0', blocks: [block('c'), block('a', 'Accepted'), block('x'), block('b')] })
    } else {
      draft.move('c', 0)
      draft.update('a', block('a', 'Accepted'))
      draft.insert(2, block('x'))
    }
    const generation = mode === 'replace' ? 2 : 1
    const accepted = store.prepareCommit(draft, { newGeneration: mode === 'replace' })
    assert.deepEqual({ revision: accepted.revision, generation: accepted.generation }, { revision: 1, generation })
    assert.deepEqual(store.export(), initial)
    assert.equal(store.revision, 0)
    assert.equal(store.generation, 1)

    // Mutate both the draft's order and its payload after the snapshot.
    // Two prepared plans now share a base revision but describe different states.
    draft.move('b', 0)
    draft.remove('c')
    draft.update('x', block('x', 'Later'))
    draft.insert(3, block('y'))
    assert.deepEqual(draft.export(), laterDocument)
    const competing = store.prepareCommit(draft)
    assert.deepEqual(store.export(), initial)
    accepted.commit()
    assert.deepEqual(store.export(), firstDocument)
    assert.deepEqual(store.ids(), ['c', 'a', 'x', 'b'])
    assert.equal(store.revision, 1)
    assert.equal(store.generation, generation)

    // A retired draft is still a readable local snapshot, not an authority
    // over the committed document. Further edits may not change either plan.
    draft.move('y', 0)
    draft.update('a', block('a', 'Retired draft'))
    assert.deepEqual(store.export(), firstDocument)
    for (let attempt = 0; attempt < 2; attempt++) {
      assert.throws(() => competing.commit(), /stale/i)
      assert.deepEqual(store.export(), firstDocument)
      assert.equal(store.revision, 1)
      assert.equal(store.generation, generation)
    }

    const successor = store.createDraft()
    successor.replace({ version: '2.2.0', blocks: [block('new', 'Successor')] })
    const last = store.prepareCommit(successor, { newGeneration: true })
    last.commit()
    assert.deepEqual(store.export(), lastDocument)
    assert.equal(store.revision, 2)
    assert.equal(store.generation, generation + 1)

    // Idempotence must hold even when successful plans are now obsolete.
    const expectSuccessor = () => {
      assert.deepEqual(store.export(), lastDocument)
      assert.equal(store.revision, 2)
      assert.equal(store.generation, generation + 1)
    }
    accepted.commit()
    expectSuccessor()
    last.commit()
    expectSuccessor()
    assert.throws(() => competing.commit(), /stale/i)
    expectSuccessor()

    const expectDestroyed = () => {
      assert.deepEqual(store.export(), { version: '2.2.0', blocks: [] })
      assert.equal(store.revision, 2)
      assert.equal(store.generation, generation + 1)
      assert.equal(store.size, 0)
    }
    store.destroy()
    expectDestroyed()
    accepted.commit()
    expectDestroyed()
    last.commit()
    expectDestroyed()
    assert.throws(() => competing.commit(), /destroyed/i)
    expectDestroyed()
  })
}
