import { sanitizeUrl } from './sanitize/sanitizeUrl.js'
import { synchronousResult } from './synchronousResult.js'

/**
 * @typedef {import('./blockDataTypes.js').PollOption} PollOption
 * @typedef {import('./blockDataTypes.js').PollOptionResult} PollOptionResult
 * @typedef {import('./blockDataTypes.js').PollVoter} PollVoter
 * @typedef {import('./blockDataTypes.js').PollResults} PollResults
 * @typedef {import('./blockDataTypes.js').PollData} PollData
 */

export const POLL_RESULTS_MODES = Object.freeze(['always', 'afterVote', 'hidden'])

/** @param {unknown} value @returns {value is Record<string, unknown>} */
function isRecord(value) {
  return !!value && typeof value === 'object' && !Array.isArray(value)
}

/** Convert primitive runtime counts without invoking caller-owned coercion hooks.
 * Preserve Number() semantics for primitive count values, while treating
 * objects, symbols and functions as invalid untrusted result data.
 * @param {unknown} value
 * @returns {number}
 */
function pollResultNumber(value) {
  if (value !== null && (typeof value === 'object'
    || typeof value === 'function' || typeof value === 'symbol')) return Number.NaN
  return Number(value)
}

/**
 * Preserve the voter details already present in a persisted/runtime snapshot.
 * The configured runtime cap is applied by the plugin/renderer after document
 * normalization; normalization itself must not silently lower that cap to 50.
 * @param {unknown} input
 * @returns {number}
 */
function retainedVoterLimit(input) {
  return isRecord(input) && Array.isArray(input.voters) ? input.voters.length : 50
}

/**
 * Normalize an untrusted runtime result without retaining arbitrary fields.
 * Unknown option ids and active avatar URLs are discarded.
 * @param {unknown} input
 * @param {string[]} optionIds
 * @param {number} [maxVoters]
 * @param {'single' | 'multiple'} [selectionType]
 * @returns {PollResults}
 */
export function normalizePollResults(input, optionIds, maxVoters = 50, selectionType = 'multiple') {
  const source = isRecord(input) ? /** @type {Record<string, unknown>} */ (input) : {}
  const allowed = new Set(optionIds)
  /** @param {string[]} ids */
  const retainSelection = ids => {
    const selected = [...new Set(ids.filter(id => typeof id === 'string' && allowed.has(id)))]
    return selectionType === 'single' ? selected.slice(0, 1) : selected
  }
  const voterLimit = Number.isFinite(maxVoters)
    ? Math.max(0, Math.floor(maxVoters))
    : 50
  const byId = new Map()
  // Validate and retain the same provider-owned value at each boundary.
  const sourceOptions = source.options
  if (Array.isArray(sourceOptions)) {
    for (const option of sourceOptions) {
      if (!isRecord(option)) continue
      const id = option.id
      if (typeof id !== 'string' || !allowed.has(id)) continue
      const votes = pollResultNumber(option.votes)
      byId.set(id, Number.isFinite(votes) && votes >= 0 ? Math.floor(votes) : 0)
    }
  }
  const options = optionIds.map(id => ({ id, votes: byId.get(id) ?? 0 }))
  const calculatedTotal = options.reduce((sum, option) => sum + option.votes, 0)
  const declaredTotal = pollResultNumber(source.total)
  const total = Number.isFinite(declaredTotal) && declaredTotal >= 0
    ? Math.floor(declaredTotal)
    : calculatedTotal

  /** @type {PollResults} */
  const result = { total, options }
  const revision = source.revision
  if (typeof revision === 'string' && revision) result.revision = revision
  const currentUserVote = source.currentUserVote
  if (Array.isArray(currentUserVote)) {
    result.currentUserVote = retainSelection(currentUserVote)
  }
  const votersTotal = source.votersTotal
  if (typeof votersTotal === 'number'
    && Number.isFinite(votersTotal)
    && votersTotal >= 0) {
    result.votersTotal = Math.floor(votersTotal)
  }
  const voters = source.voters
  if (Array.isArray(voters)) {
    const voterIds = new Set()
    result.voters = []
    for (let index = 0, length = voters.length; index < length && voterIds.size < voterLimit; index++) {
      const voter = voters[index]
      if (!isRecord(voter)) continue
      const id = voter.id
      if (typeof id !== 'string' || !id || voterIds.has(id)) continue
      voterIds.add(id)
      /** @type {PollVoter} */
      const safe = { id }
      const name = voter.name
      if (typeof name === 'string') safe.name = name
      const rawAvatar = voter.avatar
      const avatar = sanitizeUrl(typeof rawAvatar === 'string' ? rawAvatar : '', { policy: 'media', fallback: '' })
      if (avatar) safe.avatar = avatar
      const selection = voter.optionIds
      if (Array.isArray(selection)) {
        safe.optionIds = retainSelection(selection)
      }
      result.voters.push(safe)
    }
  }
  return result
}


/** @param {unknown} data */
export function validatePollData(data) {
  if (!isRecord(data)) return false
  const value = /** @type {Record<string, unknown>} */ (data)
  if (value.pollId !== undefined && (typeof value.pollId !== 'string' || !value.pollId)) return false
  if (typeof value.question !== 'string' || !value.question.trim()) return false
  if (value.type !== 'single' && value.type !== 'multiple') return false
  if (!POLL_RESULTS_MODES.includes(/** @type {any} */ (value.resultsMode))) return false
  if (!Array.isArray(value.options) || value.options.length < 2) return false
  const ids = new Set()
  for (const option of value.options) {
    if (!isRecord(option) || typeof option.id !== 'string' || !option.id || ids.has(option.id)) return false
    if (typeof option.text !== 'string' || !option.text.trim()) return false
    ids.add(option.id)
  }
  if (value.initialResults !== undefined) {
    if (!isRecord(value.initialResults)) return false
    const result = /** @type {Record<string, unknown>} */ (value.initialResults)
    if (typeof result.total !== 'number'
      || !Number.isInteger(result.total)
      || result.total < 0
      || !Array.isArray(result.options)) return false
    if (result.revision !== undefined && (typeof result.revision !== 'string' || !result.revision)) return false
    if (result.votersTotal !== undefined
      && (typeof result.votersTotal !== 'number'
        || !Number.isInteger(result.votersTotal)
        || result.votersTotal < 0)) return false
    const resultIds = new Set()
    for (const option of result.options) {
      if (!isRecord(option) || typeof option.id !== 'string' || !ids.has(option.id) || resultIds.has(option.id)) return false
      if (typeof option.votes !== 'number' || !Number.isInteger(option.votes) || option.votes < 0) return false
      resultIds.add(option.id)
    }
    if (resultIds.size !== ids.size) return false
    if (result.currentUserVote !== undefined) {
      if (!Array.isArray(result.currentUserVote)) return false
      const selected = new Set(result.currentUserVote)
      if (selected.size !== result.currentUserVote.length
        || [...selected].some(id => typeof id !== 'string' || !ids.has(id))
        || (value.type === 'single' && selected.size > 1)) return false
    }
    if (result.voters !== undefined) {
      if (!Array.isArray(result.voters)) return false
      const voterIds = new Set()
      for (const voter of result.voters) {
        if (!isRecord(voter) || typeof voter.id !== 'string' || !voter.id || voterIds.has(voter.id)) return false
        voterIds.add(voter.id)
        if (voter.name !== undefined && typeof voter.name !== 'string') return false
        if (voter.avatar !== undefined
          && (typeof voter.avatar !== 'string'
            || sanitizeUrl(voter.avatar, { policy: 'media', fallback: '' }) !== voter.avatar)) return false
        if (voter.optionIds !== undefined) {
          if (!Array.isArray(voter.optionIds)) return false
          const voterOptions = new Set(voter.optionIds)
          if (voterOptions.size !== voter.optionIds.length
            || [...voterOptions].some(id => typeof id !== 'string' || !ids.has(id))
            || (value.type === 'single' && voterOptions.size > 1)) return false
        }
      }
    }
  }
  return true
}

/**
 * Apply a local vote and return a new immutable runtime snapshot.
 * @param {PollResults | undefined} current
 * @param {string[]} previousIds
 * @param {string[]} nextIds
 * @param {string[]} optionIds
 * @returns {PollResults}
 */
export function applyLocalPollVote(current, previousIds, nextIds, optionIds) {
  const result = normalizePollResults(current, optionIds, retainedVoterLimit(current))
  // A queued local vote may settle after options were edited or removed.
  // It must not create a currentUserVote outside the canonical option set,
  // or manufacture a ballot that belongs to no active option.
  const allowed = new Set(optionIds)
  const previous = new Set(previousIds.filter(id => typeof id === 'string' && allowed.has(id)))
  const next = new Set(nextIds.filter(id => typeof id === 'string' && allowed.has(id)))
  result.options = result.options.map(option => ({
    id: option.id,
    votes: Math.max(0, option.votes - (previous.has(option.id) ? 1 : 0) + (next.has(option.id) ? 1 : 0)),
  }))
  result.total = Math.max(
    0,
    result.total - (previous.size > 0 ? 1 : 0) + (next.size > 0 ? 1 : 0),
  )
  result.currentUserVote = [...next]
  return result
}

/**
 * Decide whether a runtime result may replace the currently displayed revision.
 * Opaque unequal revisions follow arrival order unless the host supplies an
 * ordering function. Equal revisions are idempotent and therefore ignored.
 *
 * @param {string | undefined} next
 * @param {string | undefined} current
 * @param {((next: string, current: string) => number) | undefined} compare
 */
export function shouldAcceptPollRevision(next, current, compare) {
  if (!next || !current) return true
  if (next === current) return false
  if (!compare) return true
  const order = synchronousResult(compare(next, current))
  if (typeof order !== 'number' || !Number.isFinite(order)) {
    throw new TypeError('Poll compareRevisions() must return a finite number')
  }
  return order > 0
}
