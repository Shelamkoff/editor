// @ts-check
import { cloneEditorData } from '../shared/cloneEditorData.js'
import { equalJsonValue, MAX_BLOCK_JSON_DEPTH } from '../shared/jsonData.js'
import { PersistentBlockMap } from './PersistentBlockMap.js'

function freezeJson(value) {
  if (!value || typeof value !== 'object') return value
  if (Object.isFrozen(value)) return value
  for (const item of Array.isArray(value) ? value : Object.values(value)) freezeJson(item)
  return Object.freeze(value)
}

function validateOwnedBlock(block) {
  if (!block || typeof block !== 'object' || Array.isArray(block)) {
    throw new TypeError('Block record must be a JSON object')
  }
  if (typeof block.id !== 'string' || block.id.length === 0) {
    throw new TypeError('Block id must be a non-empty string')
  }
  if (typeof block.type !== 'string' || block.type.length === 0) {
    throw new TypeError('Block type must be a non-empty string')
  }
  if (!Object.hasOwn(block, 'data')) {
    throw new TypeError(`Block "${block.id}" must contain data`)
  }
  return freezeJson(block)
}

function ownBlock(input) {
  return validateOwnedBlock(cloneEditorData(input, MAX_BLOCK_JSON_DEPTH))
}

function ownDocument(input) {
  // The document object and blocks array consume two additional levels.
  const document = cloneEditorData(input, MAX_BLOCK_JSON_DEPTH + 2)
  if (!document || typeof document !== 'object' || Array.isArray(document)) {
    throw new TypeError('Document must be a JSON object')
  }
  if (typeof document.version !== 'string' || document.version.length === 0) {
    throw new TypeError('Document version must be a non-empty string')
  }
  if (!Array.isArray(document.blocks)) {
    throw new TypeError('Document blocks must be an array')
  }

  const ids = new Set()
  const blocks = []
  for (let index = 0; index < document.blocks.length; index++) {
    if (!Object.hasOwn(document.blocks, index)) {
      throw new TypeError('Document blocks must be a dense array')
    }
    const block = validateOwnedBlock(document.blocks[index])
    if (ids.has(block.id)) throw new Error(`Duplicate block id: ${block.id}`)
    ids.add(block.id)
    blocks.push(block)
  }
  return { version: document.version, blocks }
}

function stateFromDocument(document) {
  const owned = ownDocument(document)
  return {
    version: owned.version,
    order: owned.blocks.map(block => block.id),
    blocks: PersistentBlockMap.fromEntries(owned.blocks.map(block => [block.id, block])),
  }
}

function cloneState(state, { ownRecords = false } = {}) {
  const order = [...state.order]
  const blocks = state.blocks
  return {
    version: state.version,
    order,
    blocks: new Map(order.map(id => [id, ownRecords ? ownBlock(blocks.get(id)) : blocks.get(id)])),
  }
}

const privateCommitToken = Symbol('document-store-prepared-state')

function exportState(state) {
  return {
    version: state.version,
    blocks: state.order.map(id => cloneEditorData(state.blocks.get(id))),
  }
}

function assertIndex(index, min, max, label) {
  if (!Number.isInteger(index) || index < min || index > max) {
    throw new RangeError(label)
  }
}

export class DocumentDraft {
  #owner
  /** @type {number} */
  #baseRevision
  #version
  #order
  #blocks
  #baseState
  #changes = []
  #orderShared = false
  #producerRecords = null
  #convertedAt = null

  #ensureOwnOrder() {
    if (!this.#orderShared) return
    this.#order = [...this.#order]
    this.#orderShared = false
  }

  constructor(owner, source, { state = false, borrow = null } = {}) {
    this.#owner = owner
    // Capture the store revision before evaluating any caller-owned document
    // input. A draft cannot be applied after another commit supersedes its base.
    this.#baseRevision = owner.revision
    const borrowing = state && borrow === privateCommitToken
    // Only the private store transfer can borrow canonical records. The
    // state-shaped construction path must own even shallow-frozen inputs.
    const next = state ? (borrowing ? source : cloneState(source, { ownRecords: true })) : stateFromDocument(source)
    this.#version = next.version
    this.#order = next.order
    this.#baseState = next
    this.#orderShared = true
    this.#blocks = next.blocks instanceof PersistentBlockMap
      ? next.blocks : PersistentBlockMap.fromEntries(next.blocks)
  }

  isOwnedBy(owner) {
    return this.#owner === owner
  }

  /** @param {number} revision */
  isBasedOn(revision) {
    return this.#baseRevision === revision
  }

  get version() {
    return this.#version
  }

  /** Whether the final draft changes the document or replaces its lifetime. */
  get hasEffect() {
    const count = this.#changes.length
    if (count < 2) return count === 1
    // Explicit render/clear retires the old lifetime even for equal data.
    if (this.#changes.some(change => change.kind === 'document.replace')) return true

    const { order, blocks } = this.#baseState
    if (this.#order !== order && (this.#order.length !== order.length
      || this.#order.some((id, index) => id !== order[index]))) return true

    // Compare each touched ID once. Unchanged siblings share the base records.
    const touched = new Set()
    for (const change of this.#changes) {
      if (change.kind === 'block.update') touched.add(change.id)
      else if (change.kind === 'block.insert' || change.kind === 'block.remove') touched.add(change.block.id)
    }
    for (const id of touched) {
      let before = blocks.get(id)
      const after = this.#blocks.get(id)
      // Authored records drop the producer token when their content changes.
      // If the whole action restores that content, keep the accepted token.
      if (before && after && Object.hasOwn(before, 'revision') && !Object.hasOwn(after, 'revision')) {
        const { revision: _producerRevision, ...content } = before
        before = content
      }
      if (!equalJsonValue(before, after)) return true
    }
    return false
  }

  get changes() {
    return this.#changes.map(change => cloneEditorData(change))
  }

  /** Nested edits may change the same block, but cannot replace its owner. */
  captureTargetCheck(id) {
    const start = this.#changes.length
    return () => {
      // Selecting a different toolbox variant may keep the same block type.
      if ((this.#convertedAt?.get(id) ?? 0) > start) return false
      for (let index = start; index < this.#changes.length; index++) {
        const change = this.#changes[index]
        if (change.kind === 'document.replace'
          || (change.kind === 'block.remove' && change.block.id === id)
          || (change.kind === 'block.update' && change.id === id && change.before.type !== change.after.type)) return false
      }
      return true
    }
  }

  /** Private publication snapshot, separate from mutable journal reads. */
  captureJournal(owner, token) {
    if (owner !== this.#owner || token !== privateCommitToken) throw new TypeError('Draft owner mismatch')
    // Clone each change independently. Adjacent journal entries can share a
    // frozen canonical endpoint; that internal sharing must not be mistaken
    // for amplification in an external JSON graph.
    return Object.freeze(this.#changes.map(change => freezeJson(cloneEditorData(change))))
  }

  get(id) {
    const block = this.#blocks.get(id)
    return block ? cloneEditorData(block) : undefined
  }

  /** Internal read-only canonical record for projector/reconciler code. */
  peek(id) {
    return this.#blocks.get(id)
  }

  /** Internal final order snapshot. Structural consumers only. */
  ids() {
    return [...this.#order]
  }

  list() {
    return this.#order.map(id => cloneEditorData(this.#blocks.get(id)))
  }

  export() {
    return exportState({
      version: this.#version,
      order: this.#order,
      blocks: this.#blocks,
    })
  }

  snapshotState(owner) {
    if (owner !== this.#owner) throw new TypeError('Draft owner mismatch')
    return cloneState({
      version: this.#version,
      order: this.#order,
      blocks: this.#blocks,
    })
  }

  /** Immutable internal state transfer for DocumentStore.prepareCommit only. */
  preparedState(owner, token) {
    if (owner !== this.#owner || token !== privateCommitToken) throw new TypeError('Draft owner mismatch')
    // A later draft operation must copy the order before mutating this snapshot.
    this.#orderShared = true
    return { version: this.#version, order: this.#order, blocks: this.#blocks }
  }

  insert(index, input) {
    assertIndex(index, 0, this.#order.length, 'Insert index is out of range')
    const block = ownBlock(input)
    if (this.#blocks.has(block.id)) throw new Error(`Duplicate block id: ${block.id}`)
    this.#ensureOwnOrder()
    this.#order.splice(index, 0, block.id)
    this.#blocks = this.#blocks.withSet(block.id, block)
    // The private journal can share this store-owned, deeply frozen record.
    // Only changes/get/list/export cross the detached snapshot boundary.
    this.#changes.push({ kind: 'block.insert', index, block })
    return block.id
  }

  update(id, input, { authored = false, converted = false } = {}) {
    const current = this.#blocks.get(id)
    if (!current) throw new Error(`Unknown block id: ${id}`)
    let next = ownBlock(input)
    if (next.id !== id) throw new Error('Block update cannot change block id')
    if (authored && !Object.hasOwn(next, 'revision')) {
      // Only the final content of an authored action is accepted. Keep the
      // frozen producer record available if a nested edit restores it.
      const producerRecord = this.#producerRecords?.get(id) ?? current
      if (Object.hasOwn(producerRecord, 'revision')) {
        const { revision: _producerRevision, ...content } = producerRecord
        if (equalJsonValue(content, next)) next = producerRecord
        else (this.#producerRecords ??= new Map()).set(id, producerRecord)
      }
    }
    if (!authored || Object.hasOwn(next, 'revision')) this.#producerRecords?.delete(id)
    // ownBlock() produces a detached clone, so reference equality here can
    // never detect a genuine no-op. Canonical JSON equality disregards object
    // property insertion order without hiding structural or data changes.
    if (equalJsonValue(next, current)) return
    this.#blocks = this.#blocks.withSet(id, next)
    this.#changes.push({
      kind: 'block.update',
      id,
      before: current,
      after: next,
    })
    if (converted) (this.#convertedAt ??= new Map()).set(id, this.#changes.length)
  }

  remove(id) {
    const block = this.#blocks.get(id)
    if (!block) throw new Error(`Unknown block id: ${id}`)
    const index = this.#order.indexOf(id)
    this.#ensureOwnOrder()
    this.#order.splice(index, 1)
    this.#blocks = this.#blocks.withDelete(id)
    this.#producerRecords?.delete(id)
    this.#changes.push({
      kind: 'block.remove',
      index,
      block,
    })
  }

  move(id, to) {
    const from = this.#order.indexOf(id)
    if (from < 0) throw new Error(`Unknown block id: ${id}`)
    assertIndex(to, 0, this.#order.length - 1, 'Final block index is out of range')
    if (from === to) return
    this.#ensureOwnOrder()
    this.#order.splice(from, 1)
    this.#order.splice(to, 0, id)
    this.#changes.push({ kind: 'block.move', id, from, to })
  }

  replace(document) {
    const before = this.export()
    const next = stateFromDocument(document)
    this.#version = next.version
    this.#order = next.order
    this.#orderShared = false
    this.#blocks = next.blocks
    this.#producerRecords = null
    this.#changes.push({
      kind: 'document.replace',
      before,
      after: this.export(),
    })
  }

  applyChanges(changes, direction) {
    if (direction !== 'forward' && direction !== 'backward') {
      throw new TypeError('Change direction must be forward or backward')
    }
    const sequence = direction === 'forward' ? changes : [...changes].reverse()
    for (const change of sequence) this.#applyChange(change, direction)
  }

  #applyChange(change, direction) {
    switch (change.kind) {
      case 'block.insert':
        if (direction === 'forward') this.#insertReplay(change.index, change.block)
        else this.#removeReplay(change.block.id, change.index)
        return
      case 'block.remove':
        if (direction === 'forward') this.#removeReplay(change.block.id, change.index)
        else this.#insertReplay(change.index, change.block)
        return
      case 'block.update':
        this.#updateReplay(change.id, direction === 'forward' ? change.after : change.before)
        return
      case 'block.move':
        this.#moveReplay(change.id, direction === 'forward' ? change.to : change.from)
        return
      case 'document.replace': {
        const next = stateFromDocument(direction === 'forward' ? change.after : change.before)
        this.#version = next.version
        this.#order = next.order
        this.#orderShared = false
        this.#blocks = next.blocks
        return
      }
      default:
        throw new TypeError(`Unknown document change: ${change?.kind}`)
    }
  }

  #insertReplay(index, input) {
    const block = ownBlock(input)
    if (this.#blocks.has(block.id)) throw new Error(`Duplicate block id: ${block.id}`)
    assertIndex(index, 0, this.#order.length, 'Replay insert index is out of range')
    this.#ensureOwnOrder()
    this.#order.splice(index, 0, block.id)
    this.#blocks = this.#blocks.withSet(block.id, block)
  }

  #removeReplay(id, expectedIndex) {
    const index = this.#order.indexOf(id)
    if (index < 0) throw new Error(`Unknown block id during replay: ${id}`)
    if (index !== expectedIndex) {
      throw new Error(`Replay block index mismatch for ${id}: expected ${expectedIndex}, got ${index}`)
    }
    this.#ensureOwnOrder()
    this.#order.splice(index, 1)
    this.#blocks = this.#blocks.withDelete(id)
  }

  #updateReplay(id, input) {
    if (!this.#blocks.has(id)) throw new Error(`Unknown block id during replay: ${id}`)
    const block = ownBlock(input)
    if (block.id !== id) throw new Error('Replay update cannot change block id')
    this.#blocks = this.#blocks.withSet(id, block)
  }

  #moveReplay(id, to) {
    const from = this.#order.indexOf(id)
    if (from < 0) throw new Error(`Unknown block id during replay: ${id}`)
    assertIndex(to, 0, this.#order.length - 1, 'Replay move index is out of range')
    this.#ensureOwnOrder()
    this.#order.splice(from, 1)
    this.#order.splice(to, 0, id)
  }
}

export class DocumentStore {
  #version
  #order
  #blocks
  #generation = 1
  #revision = 0
  #destroyed = false

  constructor(document) {
    const state = stateFromDocument(document)
    this.#version = state.version
    this.#order = state.order
    this.#blocks = state.blocks
  }

  get version() {
    return this.#version
  }

  get generation() {
    return this.#generation
  }

  get revision() {
    return this.#revision
  }

  get size() {
    return this.#order.length
  }

  has(id) {
    return typeof id === 'string' && this.#blocks.has(id)
  }

  idAt(index) {
    return Number.isInteger(index) && index >= 0 && index < this.#order.length
      ? this.#order[index]
      : undefined
  }

  indexOf(id) {
    return typeof id === 'string' ? this.#order.indexOf(id) : -1
  }

  get(id) {
    const block = this.#blocks.get(id)
    return block ? cloneEditorData(block) : undefined
  }

  /** Internal immutable canonical record for reconciler/runtime code. */
  peek(id) {
    return this.#blocks.get(id)
  }

  ids() {
    return [...this.#order]
  }

  list() {
    return this.#order.map(id => cloneEditorData(this.#blocks.get(id)))
  }

  export() {
    return exportState({
      version: this.#version,
      order: this.#order,
      blocks: this.#blocks,
    })
  }

  #assertLive() {
    if (this.#destroyed) throw new Error('DocumentStore is destroyed')
  }

  /** Release canonical records without publishing a document edit. */
  destroy() {
    if (this.#destroyed) return
    this.#destroyed = true
    this.#order = []
    this.#blocks = new PersistentBlockMap()
  }

  createDraft() {
    this.#assertLive()
    return new DocumentDraft(this, {
      version: this.#version,
      order: this.#order,
      blocks: this.#blocks,
    }, { state: true, borrow: privateCommitToken })
  }

  createDraftFrom(document) {
    this.#assertLive()
    return new DocumentDraft(this, document)
  }

  /** Capture the store-owned journal exactly once for transaction publication. */
  captureJournal(draft) {
    this.#assertLive()
    if (!(draft instanceof DocumentDraft) || !draft.isOwnedBy(this) || !draft.isBasedOn(this.#revision)) {
      throw new Error('Document draft is stale or belongs to another store')
    }
    return draft.captureJournal(this, privateCommitToken)
  }

  prepareCommit(draft, { newGeneration = false } = {}) {
    this.#assertLive()
    if (!(draft instanceof DocumentDraft) || !draft.isOwnedBy(this)) {
      throw new TypeError('Cannot commit a draft owned by another DocumentStore')
    }
    const expectedRevision = this.#revision
    if (!draft.isBasedOn(expectedRevision)) {
      throw new Error('Document draft is stale')
    }
    const state = draft.preparedState(this, privateCommitToken)
    this.#assertLive()
    // A monkey-patched draft method must not be able to change the store
    // while a prepared snapshot is being captured.
    if (this.#revision !== expectedRevision) {
      throw new Error('Document draft is stale')
    }
    const generation = this.#generation + (newGeneration ? 1 : 0)
    const revision = expectedRevision + 1
    let committed = false

    return Object.freeze({
      generation,
      revision,
      commit: () => {
        if (committed) return
        this.#assertLive()
        if (this.#revision !== expectedRevision) {
          throw new Error('Prepared document commit is stale')
        }
        this.#version = state.version
        this.#order = state.order
        this.#blocks = state.blocks
        this.#generation = generation
        this.#revision = revision
        committed = true
      },
    })
  }

  commit(draft, options) {
    const prepared = this.prepareCommit(draft, options)
    prepared.commit()
    return prepared
  }
}
