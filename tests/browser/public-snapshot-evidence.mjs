import { deepEqual, describe } from './regressions/deepEqual.js'

// Independently specify the current public snapshot and iterator observations.
// A fixture's self-reported phase plan or PASS flags cannot establish coverage.
const observations = {
  read: ['snapshots', 'secondSnapshots', 'frozenEnvelopes', 'listFrozen', 'mutableNestedPayload',
    'noLiveDom', 'immutableId', 'otherReadUnchanged', 'freshReadUnchanged', 'canonicalUnchanged', 'history'],
  update: ['producerInput', 'retainedSnapshot', 'freshSnapshot', 'canonical', 'history',
    'retainedInputDetached', 'undo', 'undoCanonical', 'redo', 'redoCanonical', 'retainedProducerOriginal'],
  catalog: ['catalog', 'newCurrent', 'missingReads', 'canonicalUnchanged', 'history'],
  'retired-iterator': ['iteratorDenied', 'oldApiDenied', 'successorCanonical', 'successorHistory'],
  'iterator-status': ['retainedSnapshot', 'frozenEnvelope', 'exhausted', 'canonicalUnchanged',
    'historyUnchanged', 'oneExplicitAction'],
}
function equal(actual, expected, message) {
  if (!deepEqual(actual, expected)) throw new Error(`${message}\nexpected ${describe(expected)}, got ${describe(actual)}`)
}

export function assertPublicSnapshotEvidence(result, spec) {
  if (result.error) throw new Error(result.error)
  equal(result.id, spec.id, 'Unexpected snapshot case')
  if (!Object.hasOwn(observations, spec.kind)) throw new Error('Unknown snapshot case kind: ' + spec.kind)
  const required = spec.kind === 'iterator-status'
    ? { load: ['firstSnapshot', 'initialHistory'], change: ['canonical', 'history'],
      iterate: observations[spec.kind], dispose: ['rootRemoved'] }
    : { load: ['canonical', 'history'], [spec.kind]: spec.kind === 'retired-iterator' && spec.step === 'after-first'
      ? ['first', ...observations[spec.kind]] : observations[spec.kind], dispose: ['rootRemoved'] }
  const phases = Object.keys(required)
  equal(result.planned, phases, 'Snapshot phase plan is incomplete')
  equal(result.completedPhases, phases, 'Snapshot case did not complete')
  equal(result.diagnostics, [], 'Unexpected snapshot diagnostic')
  equal(result.unsupported, [], 'Current public snapshot must be supported')
  if (!Array.isArray(result.observations)) throw new Error('Missing snapshot observations')
  const keys = new Set(Object.entries(required).flatMap(([phase, properties]) => properties.map(property => `${phase}/${property}`)))
  const remaining = new Set(keys)
  for (const o of result.observations) {
    const key = `${o.phase}/${o.property}`
    if (!keys.has(key)) throw new Error(`Unexpected snapshot observation: ${key}`)
    if (!remaining.delete(key)) throw new Error(`Duplicate snapshot observation: ${key}`)
    if (!Object.hasOwn(o, 'actual') || !Object.hasOwn(o, 'expected')) throw new Error(`Missing snapshot observation operands: ${key}`)
    equal(o.status, 'PASS', `Snapshot contract failed: ${key}`)
    equal(o.actual, o.expected, key)
  }
  if (remaining.size) throw new Error(`Missing snapshot observation: ${[...remaining].join(', ')}`)
}
