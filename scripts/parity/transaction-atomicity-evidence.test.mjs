import test from 'node:test'
import assert from 'node:assert/strict'
import { inspectTransactionAtomicityCandidate } from './transaction-atomicity-evidence.mjs'

// Synthetic admission reports only: the real browser fixture exercises the engine.
const kinds = ['null', 'undefined', 'false', 'zero', 'empty', 'nan', 'prepare', 'apply', 'recovery', 'async-result']
function evidence(kind) {
  const phases = {
    warm: 'state',
    reject: 'rejected state published projectionAtRejection',
    continue: kind === 'recovery' ? 'terminal state' : 'redoAccepted restored state',
    replay: kind === 'recovery' ? 'readable caller' : 'undoAccepted undoState redoAccepted redoState caller',
  }
  return { id: kind, spec: { id: kind, kind }, error: null, unsupported: [], inputKind: 'module-contract', nativeEvents: [],
    planned: Object.keys(phases), completedPhases: Object.keys(phases),
    observations: Object.entries(phases).flatMap(([phase, names]) => names.split(' ').map(property => ({ phase, property, status: 'PASS', actual: true, expected: true }))),
  }
}
function report(filter = '') {
  return [false, true].map(trustedPolicy => ({ source: 'candidate', trustedPolicy, policyEnforced: trustedPolicy,
    externalRequests: [], pageErrors: [], inputErrors: [], cases: kinds.filter(kind => kind.includes(filter)).map(evidence) }))
}
const inspect = (rows, options) => inspectTransactionAtomicityCandidate(rows, options)
function reject(rows, options, pattern) {
  const result = inspect(rows, options)
  assert.equal(result.passed, false, 'Incomplete or contradictory evidence was accepted')
  assert.match(result.errors.join('\n'), pattern)
}

test('transaction candidate admission requires exactly both policy modes and all selected cases', () => {
  assert.deepEqual(inspect(report()), { passed: true, errors: [] })
  assert.deepEqual(inspect(report('recovery'), { filter: 'recovery' }), { passed: true, errors: [] })
  assert.deepEqual(inspect(report('apply'), { filter: 'apply' }), { passed: true, errors: [] })
  const truncated = report(); truncated[0].cases.pop()
  reject(truncated, {}, /case inventory/)
  const duplicate = report(); duplicate[0].cases[0] = duplicate[0].cases[1]
  reject(duplicate, {}, /case inventory/)
  const modes = report(); modes[1].trustedPolicy = false; modes[1].policyEnforced = false
  reject(modes, {}, /policy mode/)
  reject(report('missing'), { filter: 'missing' }, /No matching/)
  reject(report('recovery'), {}, /case inventory/)
  reject(report(), { serverErrors: ['server failure'] }, /Server errors/)
})

test('every atomicity scenario requires complete phases and its exact observation inventory', () => {
  for (const kind of kinds) {
    for (const omitted of evidence(kind).observations) {
      const rows = report(); const current = rows[0].cases.find(item => item.id === kind)
      current.observations = current.observations.filter(o => o.phase !== omitted.phase || o.property !== omitted.property)
      reject(rows, {}, /Missing observation/)
    }
    const rows = report(); const current = rows[0].cases.find(item => item.id === kind)
    current.planned.pop(); current.completedPhases.pop()
    reject(rows, {}, /phase plan/)
    const duplicate = report(); const repeated = duplicate[0].cases.find(item => item.id === kind)
    repeated.observations.push({ ...repeated.observations[0] })
    reject(duplicate, {}, /Duplicate observation/)
  }
})

test('PASS flags do not replace operands, exact case identity or verified environment', () => {
  const mismatch = report(); mismatch[0].cases[0].observations[0].actual = false
  reject(mismatch, {}, /Unequal observation/)
  const missing = report(); delete missing[0].cases[0].observations[0].actual; delete missing[0].cases[0].observations[0].expected
  reject(missing, {}, /Missing observation operands/)
  const wrongSpec = report(); wrongSpec[0].cases[0].spec = { id: 'null', kind: 'nan' }
  reject(wrongSpec, {}, /case identity/)
  const status = report(); status[0].cases[0].observations[0].status = 'FAIL'
  reject(status, {}, /Failed observation/)
  const unsupported = report(); unsupported[0].cases[0].unsupported.push('unavailable')
  reject(unsupported, {}, /Unsupported/)
  const badPolicy = report(); badPolicy[1].policyEnforced = false
  reject(badPolicy, {}, /Policy enforcement/)
  const errors = report(); errors[0].pageErrors.push('browser failure')
  reject(errors, {}, /Browser or input errors/)
})
