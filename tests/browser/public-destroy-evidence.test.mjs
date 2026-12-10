import test from 'node:test'
import assert from 'node:assert/strict'
import { assertPublicDestroyEvidence } from './public-destroy-evidence.mjs'

const caseId = 'known/editable/immediate'
// This is an evidence-validator fixture, not a mock editor or a claim that
// the browser exercised these methods. Keep the independent inventory literal.
const observations = {
  load: 'canonical ready readOnly iteratorFirst ownerCount initialTaskAbort',
  destroy: 'ready rootRemoved destroyEvents ownersDisposed tasksAborted holderReacquired successorCanonical',
  retained: 'handle.blocks handle.canUndo handle.canRedo handle.readOnly handle.save handle.render handle.clear handle.undo handle.redo handle.focus handle.setReadOnly handle.insertInlinePlugin events.subscribe blocks.count blocks.currentId blocks.get blocks.at blocks.list blocks.indexOf blocks.selectedIds blocks.setCurrent blocks.select blocks.clearSelection blocks.insert blocks.update blocks.remove blocks.move blocks.convert blocks.focus iterator.start iterator.resume tasksDenied contextReadsDenied ownersStillDisposed destroyEvents oldDocumentEvents unsubscribeSafe oldMarkupUnchanged successorCanonical successorHistory otherCanonical otherHistory foreignFocusAndRange',
  live: 'freshTask canonical history undoAvailable undoCanonical redoAvailable redoCanonical oldDocumentEvents destroyEvents otherUnchanged',
  dispose: 'rootsRemoved',
}
function report() {
  return { id: caseId, error: null, diagnostics: [], unsupported: [],
    planned: ['load', 'destroy', 'retained', 'live', 'dispose'],
    completedPhases: ['load', 'destroy', 'retained', 'live', 'dispose'],
    observations: Object.entries(observations).flatMap(([phase, properties]) => properties.split(' ').map(property => ({
      phase, property, actual: true, expected: true, status: 'PASS',
    }))),
  }
}
const validate = result => assertPublicDestroyEvidence(result, caseId)

test('terminal editor evidence accepts a complete report and still rejects mismatched outcomes', () => {
  assert.doesNotThrow(() => validate(report()))
  const failed = report()
  failed.observations.find(o => o.property === 'blocks.update').actual = false
  assert.throws(() => validate(failed), /retained\/blocks.update/)
  const diagnosed = report(); diagnosed.diagnostics.push('unexpected diagnostic')
  assert.throws(() => validate(diagnosed), /Unexpected terminal diagnostic/)
  const unsupported = report(); unsupported.unsupported.push('blocks.update')
  assert.throws(() => validate(unsupported), /Current terminal API/)
})

test('terminal editor evidence cannot omit any required capability or substitute a duplicate', () => {
  const empty = report(); empty.observations = []
  assert.throws(() => validate(empty), /Missing destroy observation/)
  for (const omitted of report().observations) {
    const incomplete = report()
    incomplete.observations = incomplete.observations.filter(o => o.phase !== omitted.phase || o.property !== omitted.property)
    assert.throws(() => validate(incomplete), /Missing destroy observation/, `${omitted.phase}/${omitted.property}`)
  }
  const duplicate = report(); duplicate.observations.push({ ...duplicate.observations[0] })
  assert.throws(() => validate(duplicate), /Duplicate destroy observation/)
  const wrongPhase = report(); wrongPhase.observations[0].phase = 'live'
  assert.throws(() => validate(wrongPhase), /Unexpected destroy observation|Duplicate destroy observation/)
})

test('terminal editor evidence rejects a mutually truncated phase plan, stale case and absent operands', () => {
  const truncated = report(); truncated.planned.pop(); truncated.completedPhases.pop()
  assert.throws(() => validate(truncated), /Destroy phase plan/)
  const stale = report(); stale.id = 'opaque/read-only/microtask'
  assert.throws(() => validate(stale), /Unexpected destroy case/)
  const missing = report(); delete missing.observations[0].actual; delete missing.observations[0].expected
  assert.throws(() => validate(missing), /Missing destroy observation operands/)
})
