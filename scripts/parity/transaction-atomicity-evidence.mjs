import { isDeepStrictEqual } from 'node:util'

// Independent current-version contract inventory. A filter may narrow the
// requested run, but it may not make an incomplete run look complete.
const kinds = ['null', 'undefined', 'false', 'zero', 'empty', 'nan', 'prepare', 'apply', 'recovery', 'async-result']
const empty = value => Array.isArray(value) && value.length === 0
const record = value => value !== null && typeof value === 'object' && !Array.isArray(value)

function checkCase(value, kind) {
  const required = {
    warm: ['state'],
    reject: ['rejected', 'state', 'published', 'projectionAtRejection'],
    continue: kind === 'recovery' ? ['terminal', 'state'] : ['redoAccepted', 'restored', 'state'],
    replay: kind === 'recovery' ? ['readable', 'caller'] : ['undoAccepted', 'undoState', 'redoAccepted', 'redoState', 'caller'],
  }
  if (!isDeepStrictEqual(value.spec, { id: kind, kind })) throw new Error('Unexpected case identity')
  if (value.error !== null) throw new Error('Case execution error: ' + String(value.error))
  if (!empty(value.unsupported)) throw new Error('Unsupported current transaction contract')
  if (value.inputKind !== 'module-contract' || !empty(value.nativeEvents)) throw new Error('Unexpected input evidence')
  if (!isDeepStrictEqual(value.planned, Object.keys(required))) throw new Error('Incomplete phase plan')
  if (!isDeepStrictEqual(value.completedPhases, Object.keys(required))) throw new Error('Incomplete phase execution')
  if (!Array.isArray(value.observations)) throw new Error('Missing observations')
  const keys = new Set(Object.entries(required).flatMap(([phase, names]) => names.map(name => `${phase}/${name}`)))
  const remaining = new Set(keys)
  for (const observation of value.observations) {
    if (!record(observation)) throw new Error('Invalid observation')
    const key = `${observation.phase}/${observation.property}`
    if (!keys.has(key)) throw new Error(`Unexpected observation: ${key}`)
    if (!remaining.delete(key)) throw new Error(`Duplicate observation: ${key}`)
    if (!Object.hasOwn(observation, 'actual') || !Object.hasOwn(observation, 'expected')) throw new Error(`Missing observation operands: ${key}`)
    if (observation.status !== 'PASS') throw new Error(`Failed observation: ${key}`)
    if (!isDeepStrictEqual(observation.actual, observation.expected)) throw new Error(`Unequal observation: ${key}`)
  }
  if (remaining.size) throw new Error(`Missing observation: ${[...remaining].join(', ')}`)
}

export function inspectTransactionAtomicityCandidate(results, { serverErrors = [], filter = '' } = {}) {
  const errors = []
  if (!empty(serverErrors)) errors.push('Server errors in transaction comparison')
  const expected = kinds.filter(kind => kind.includes(filter))
  if (!expected.length) errors.push('No matching transaction cases')
  const candidate = Array.isArray(results) ? results.filter(row => row?.source === 'candidate') : []
  if (candidate.length !== 2 || !candidate.some(row => row.trustedPolicy === false) || !candidate.some(row => row.trustedPolicy === true)) {
    errors.push('Expected exactly one candidate row for each policy mode')
  }
  for (const row of candidate) {
    const label = `candidate (trustedPolicy=${row.trustedPolicy})`
    if (row.policyEnforced !== row.trustedPolicy) errors.push(`${label}: Policy enforcement mismatch`)
    if (!empty(row.pageErrors) || !empty(row.inputErrors)) errors.push(`${label}: Browser or input errors`)
    if (!empty(row.externalRequests)) errors.push(`${label}: Unexpected external requests`)
    const ids = Array.isArray(row.cases) ? row.cases.map(value => value?.id) : []
    if (!isDeepStrictEqual([...ids].sort(), [...expected].sort())) errors.push(`${label}: Incorrect case inventory`)
    for (const value of Array.isArray(row.cases) ? row.cases : []) {
      if (!record(value) || !expected.includes(value.id)) continue
      try { checkCase(value, value.id) }
      catch (error) { errors.push(`${label}/${value.id}: ${error.message}`) }
    }
  }
  return { passed: errors.length === 0, errors }
}
