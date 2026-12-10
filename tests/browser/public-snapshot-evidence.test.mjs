import test from 'node:test'
import assert from 'node:assert/strict'
import { assertPublicSnapshotEvidence } from './public-snapshot-evidence.mjs'

// Independent, literal coverage witnesses for the current browser scenarios.
// This tests report admission, not editor behavior; real browser cases supply it.
const kinds = [
  { spec: { id: 'read/editable/get/known', kind: 'read' }, observations: 'snapshots secondSnapshots frozenEnvelopes listFrozen mutableNestedPayload noLiveDom immutableId otherReadUnchanged freshReadUnchanged canonicalUnchanged history' },
  { spec: { id: 'update/list', kind: 'update' }, observations: 'producerInput retainedSnapshot freshSnapshot canonical history retainedInputDetached undo undoCanonical redo redoCanonical retainedProducerOriginal' },
  { spec: { id: 'catalog/read-only', kind: 'catalog' }, observations: 'catalog newCurrent missingReads canonicalUnchanged history' },
  { spec: { id: 'retired-iterator/before-first', kind: 'retired-iterator', step: 'before-first' }, observations: 'iteratorDenied oldApiDenied successorCanonical successorHistory' },
  { spec: { id: 'retired-iterator/after-first', kind: 'retired-iterator', step: 'after-first' }, observations: 'first iteratorDenied oldApiDenied successorCanonical successorHistory' },
  { spec: { id: 'iterator/render-status', kind: 'iterator-status', mutation: 'render' }, observations: 'retainedSnapshot frozenEnvelope exhausted canonicalUnchanged historyUnchanged oneExplicitAction' },
  { spec: { id: 'iterator/remove-status', kind: 'iterator-status', mutation: 'remove' }, observations: 'retainedSnapshot frozenEnvelope exhausted canonicalUnchanged historyUnchanged oneExplicitAction' },
]
function report({ spec, observations }) {
  const inventory = spec.kind === 'iterator-status'
    ? { load: 'firstSnapshot initialHistory', change: 'canonical history', iterate: observations, dispose: 'rootRemoved' }
    : { load: 'canonical history', [spec.kind]: observations, dispose: 'rootRemoved' }
  const planned = Object.keys(inventory)
  return { id: spec.id, error: null, diagnostics: [], unsupported: [], planned, completedPhases: [...planned],
    observations: Object.entries(inventory).flatMap(([phase, properties]) => properties.split(' ').map(property => ({
      phase, property, actual: true, expected: true, status: 'PASS',
    }))),
  }
}

test('all snapshot report families accept complete evidence and reject mismatched values', () => {
  for (const entry of kinds) {
    assert.doesNotThrow(() => assertPublicSnapshotEvidence(report(entry), entry.spec))
    const failed = report(entry); failed.observations[0].actual = false
    assert.throws(() => assertPublicSnapshotEvidence(failed, entry.spec), /load\//)
    const unsupported = report(entry); unsupported.unsupported.push('missing method')
    assert.throws(() => assertPublicSnapshotEvidence(unsupported, entry.spec), /Current public snapshot/)
  }
})

test('every snapshot report family rejects each missing observation and duplicate evidence', () => {
  for (const entry of kinds) {
    const check = value => assertPublicSnapshotEvidence(value, entry.spec)
    const empty = report(entry); empty.observations = []
    assert.throws(() => check(empty), /Missing snapshot observation/, entry.spec.id)
    for (const omitted of report(entry).observations) {
      const incomplete = report(entry)
      incomplete.observations = incomplete.observations.filter(o => o.phase !== omitted.phase || o.property !== omitted.property)
      assert.throws(() => check(incomplete), /Missing snapshot observation/, `${entry.spec.id}: ${omitted.phase}/${omitted.property}`)
    }
    const duplicate = report(entry); duplicate.observations.push({ ...duplicate.observations[0] })
    assert.throws(() => check(duplicate), /Duplicate snapshot observation/)
    const wrong = report(entry); wrong.observations[0].property = 'unrelated'
    assert.throws(() => check(wrong), /Unexpected snapshot observation/)
  }
})

test('snapshot reports reject incomplete plans, wrong case identity and absent operands', () => {
  for (const entry of kinds) {
    const check = value => assertPublicSnapshotEvidence(value, entry.spec)
    const partial = report(entry); partial.planned.pop(); partial.completedPhases.pop()
    assert.throws(() => check(partial), /Snapshot phase plan/)
    const stale = report(entry); stale.id = 'different/case'
    assert.throws(() => check(stale), /Unexpected snapshot case/)
    const absent = report(entry); delete absent.observations[0].actual; delete absent.observations[0].expected
    assert.throws(() => check(absent), /Missing snapshot observation operands/)
  }
})
