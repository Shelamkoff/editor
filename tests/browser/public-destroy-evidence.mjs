import { deepEqual, describe } from './regressions/deepEqual.js'

// Independently declare the current public terminal-capability coverage.
// A phase label or a PASS flag cannot substitute for its observations.
const required = {
  load: ['canonical', 'ready', 'readOnly', 'iteratorFirst', 'ownerCount', 'initialTaskAbort'],
  destroy: ['ready', 'rootRemoved', 'destroyEvents', 'ownersDisposed', 'tasksAborted',
    'holderReacquired', 'successorCanonical'],
  retained: [
    'handle.blocks', 'handle.canUndo', 'handle.canRedo', 'handle.readOnly', 'handle.save',
    'handle.render', 'handle.clear', 'handle.undo', 'handle.redo', 'handle.focus',
    'handle.setReadOnly', 'handle.insertInlinePlugin', 'events.subscribe',
    'blocks.count', 'blocks.currentId', 'blocks.get', 'blocks.at', 'blocks.list', 'blocks.indexOf',
    'blocks.selectedIds', 'blocks.setCurrent', 'blocks.select', 'blocks.clearSelection',
    'blocks.insert', 'blocks.update', 'blocks.remove', 'blocks.move', 'blocks.convert', 'blocks.focus',
    'iterator.start', 'iterator.resume', 'tasksDenied', 'contextReadsDenied', 'ownersStillDisposed',
    'destroyEvents', 'oldDocumentEvents', 'unsubscribeSafe', 'oldMarkupUnchanged',
    'successorCanonical', 'successorHistory', 'otherCanonical', 'otherHistory', 'foreignFocusAndRange',
  ],
  live: ['freshTask', 'canonical', 'history', 'undoAvailable', 'undoCanonical', 'redoAvailable',
    'redoCanonical', 'oldDocumentEvents', 'destroyEvents', 'otherUnchanged'],
  dispose: ['rootsRemoved'],
}
const phases = Object.keys(required)
const keys = Object.entries(required).flatMap(([phase, properties]) => properties.map(property => `${phase}/${property}`))

function equal(actual, expected, message) {
  if (!deepEqual(actual, expected)) throw new Error(`${message}\nexpected ${describe(expected)}, got ${describe(actual)}`)
}

export function assertPublicDestroyEvidence(result, caseId) {
  if (result.error) throw new Error(result.error)
  equal(result.id, caseId, 'Unexpected destroy case')
  equal(result.planned, phases, 'Destroy phase plan is incomplete')
  equal(result.completedPhases, phases, 'Destroy phases did not complete')
  equal(result.diagnostics, [], 'Unexpected terminal diagnostic')
  equal(result.unsupported, [], 'Current terminal API must be observed')
  if (!Array.isArray(result.observations)) throw new Error('Missing destroy observations')
  const remaining = new Set(keys)
  for (const o of result.observations) {
    const key = `${o.phase}/${o.property}`
    if (!keys.includes(key)) throw new Error(`Unexpected destroy observation: ${key}`)
    if (!remaining.delete(key)) throw new Error(`Duplicate destroy observation: ${key}`)
    if (!Object.hasOwn(o, 'actual') || !Object.hasOwn(o, 'expected')) throw new Error(`Missing destroy observation operands: ${key}`)
    equal(o.status, 'PASS', `Terminal public capability contract failed: ${key}`)
    equal(o.actual, o.expected, key)
  }
  if (remaining.size) throw new Error(`Missing destroy observation: ${[...remaining].join(', ')}`)
}
