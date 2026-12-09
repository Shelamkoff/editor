// A terminal marker alone does not establish that the fixture ran successfully.
// Modern fixtures report named cases. Legacy pages have explicit summary
// contracts; no arbitrary string or object is accepted as evidence of a pass.
const record = value => value !== null && typeof value === 'object' && !Array.isArray(value)
const positive = value => Number.isSafeInteger(value) && value > 0
const named = value => typeof value === 'string' && value.trim().length > 0
const list = value => Array.isArray(value) && value.length > 0 && value.every(named)
const is = expected => value => value === expected
const fields = schema => value => record(value) && Object.keys(value).length === Object.keys(schema).length
  && Object.entries(schema).every(([key, check]) => Object.hasOwn(value, key) && check(value[key]))
const empty = value => Array.isArray(value) && value.length === 0
const legacyReports = new Map([
  ['roundtrip.html', fields({ plugins: list, defaultRenders: positive, editableRoundTrips: positive, rendererBlocks: positive, lifecycleCycles: positive })],
  ['history.html', fields({ historyCases: list, publicEvents: list })],
  ['selection.html', fields({ crossBlockOperations: list, structuralKeys: list, focusKeys: list, multiField: list })],
  ['lifecycle.html', fields({ editorCycles: positive, factoryCount: positive, races: list, asyncAbort: list, integrations: list, mediaSettingsLifecycle: list, tracked: list })],
  ['security.html', fields({ sanitizers: list, editor: list, currentBoundary: list, validation: list, lifecycle: list })],
  ['action-label-security.html', fields({ plugins: list, labelMode: is('text'), iconMode: is('trusted markup'), filledState: is(true), settingsActions: fields({ passed: positive, contract: named }) })],
  ['attaches-abort-urls.html', value => fields({ created: positive, revoked: positive })(value) && value.created === value.revoked],
  ['embed-service-registry.html', fields({ prototypeServices: positive, currentOnly: is(true) })],
  ['person-social-registry.html', fields({ prototypeTypes: positive })],
  ['mention.html', fields({ flows: list, queries: value => Array.isArray(value) && value.length > 0 && value.every(item => typeof item === 'string') })],
  ['poll.html', fields({ modes: list, history: list, guards: list })],
  ['carousel.html', fields({ operations: list, mutations: positive, browserErrors: empty })],
  ['plugin-surfaces.html', fields({ sourceEditors: list, attachmentFilenameSources: positive, attachmentGroupSize: is(true), settingsPanels: value => Array.isArray(value) && value.every(named), inlineSettings: list, actionSettings: list, history: is(true), dualSettingsApi: is(false) })],
  ['imports.html', fields({ runtimeImportPaths: positive, stylesheetPaths: positive, blockFactoryEntries: positive, removedClassApisChecked: positive, dualApi: is(false), gettingStartedGuides: list })],
  ['slash.html', fields({ flows: list, atomicUndo: is(true), dualRegistry: is(false) })],
  ['selection-convert.html', fields({ conversions: list, controls: list, history: is('atomic undo/redo'), staleCallbacks: is('inert') })],
  ['audit-regressions.html', list],
])
legacyReports.set('roundtrip-trusted-types.html', legacyReports.get('roundtrip.html'))

function validCases(cases, passed) {
  return Array.isArray(cases) && cases.length > 0 && cases.every(item => record(item) && named(item.name) && passed(item))
    && new Set(cases.map(item => item.name)).size === cases.length
}

function completeCase(item, allowTelemetry = false) {
  return item.status === 'PASS' && !Object.hasOwn(item, 'error')
    && (!Object.hasOwn(item, 'errors') || empty(item.errors))
    && (!Object.hasOwn(item, 'complete') || item.complete === true)
    && (!Object.hasOwn(item, 'failureCount') || item.failureCount === 0)
    && !Object.hasOwn(item, 'firstErrorMessage')
    && (!Object.hasOwn(item, 'observations') || Array.isArray(item.observations)
      && item.observations.every(observation => record(observation) && (observation.status === 'PASS'
        || (allowTelemetry && !Object.hasOwn(observation, 'status') && item.failureCount === 0))))
}

// Keep independent witnesses for the diagnostic, including the deliberate
// failures. A fixture cannot certify itself merely by publishing true flags.
const harnessCases = [
  ['unexpected DOM handler exception', 'FAIL', ['unexpected event']],
  ['unexpected rejected promise', 'FAIL', ['unexpected rejection']],
  ['synchronous assertion failure', 'FAIL', ['assertion witness']],
  ['expected event is observed', 'PASS'],
  ['missing expected event is a failure', 'FAIL', ['Expected browser error was not raised: /never raised/']],
  ['wrong event cannot satisfy an expectation', 'FAIL', ['wrong message', 'Expected browser error was not raised: /expected message/']],
  ['one expectation does not swallow two events', 'FAIL', ['same message']],
  ['later clean case is independent', 'PASS'],
  ['synthetic clipboard transport retains text, HTML, private formats and files through dispatch', 'PASS'],
]
const harnessOutcomes = harnessCases.map(([, status]) => status)
const probeFlags = ['sameTransfer', 'text', 'html', 'privateFormat', 'file', 'writable']
function validProbe(value, type) {
  return record(value) && value.type === type
    && probeFlags.every(key => typeof value[key] === 'boolean')
    && (value.error === null || named(value.error))
    && value.usable === (value.error === null && probeFlags.every(key => value[key]))
}
function harnessContract(value) {
  return record(value) && value.correct === true && value.messagesRetained === true
    && Array.isArray(value.want) && value.want.length === harnessOutcomes.length
    && value.want.every((status, index) => status === harnessOutcomes[index])
    && validCases(value.outcomes, item => item.status === 'PASS' ? completeCase(item) : item.status === 'FAIL' && named(item.error))
    && value.outcomes.length === harnessCases.length
    && harnessCases.every(([name, status, witnesses = []], index) => {
      const item = value.outcomes[index]
      return item.name === name && item.status === status && witnesses.every(message => item.error?.includes(message))
    })
    && Array.isArray(value.clipboardProbes) && value.clipboardProbes.length === 3
    && ['paste', 'copy', 'cut'].every((type, index) => validProbe(value.clipboardProbes[index], type))
}

export function validatePortableResult(status, summary, { page, progress = null, pageErrors = [] } = {}) {
  if (status !== 'pass') throw new Error('Fixture did not report pass')
  if (!Array.isArray(pageErrors) || pageErrors.length) throw new Error('Uncaught browser errors: ' + JSON.stringify(pageErrors))
  if (typeof summary !== 'string' || !summary.trim() || summary.trim() === 'running') throw new Error('Fixture returned no completed result')
  let value
  if (page === 'mention-session-race.html') {
    if (summary !== 'mention pagination and realm ownership remain isolated') throw new Error('Invalid Mention race report')
    value = null
  } else {
    try { value = JSON.parse(summary) } catch { throw new Error('Fixture returned a non-JSON result') }
    let valid
    if (page === 'harness-contract.html') valid = harnessContract(value)
    else if (page === 'poll-state-contracts.html') {
      valid = record(value) && positive(value.total) && value.passed === value.total && empty(value.errors)
        && validCases(value.results, item => item.pass === true && !Object.hasOwn(item, 'error')) && value.results.length === value.total
    } else if (legacyReports.has(page)) valid = legacyReports.get(page)(value)
    else valid = validCases(value, item => completeCase(item, page === 'public-extension-contracts.html'))
    if (!valid) throw new Error('Incomplete or invalid fixture result: ' + (page ?? 'named cases'))
  }
  if (progress !== null) {
    const count = page === 'harness-contract.html' ? value?.outcomes?.length : Array.isArray(value) ? value.length : undefined
    if (!record(progress) || !positive(progress.total) || progress.completed !== progress.total || progress.active !== null || count !== progress.total) {
      throw new Error('Fixture did not finish every scheduled case')
    }
  }
}

/** Never accept a terminal marker from the preceding document during navigation. */
export function readTerminalBrowserResult(expectedUrl, result) {
  if (result?.url !== expectedUrl || !['pass', 'fail'].includes(result.status)) return null
  const page = new URL(expectedUrl).pathname.split('/').at(-1)
  validatePortableResult(result.status, result.summary, { page, progress: result.progress, pageErrors: result.pageErrors })
  return result.summary
}
