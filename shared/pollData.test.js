import test from 'node:test'
import assert from 'node:assert/strict'

import {
  applyLocalPollVote,
  normalizePollResults,
  shouldAcceptPollRevision,
  validatePollData,
} from './pollData.js'


test('completed poll validation rejects duplicate options, incomplete choices and mismatched results', () => {
  const base = {
    question: 'Choose',
    type: 'multiple',
    resultsMode: 'afterVote',
    options: [{ id: 'a', text: 'A' }, { id: 'b', text: 'B' }],
  }
  assert.equal(validatePollData(base), true)
  assert.equal(validatePollData({ ...base, options: [{ id: 'a', text: 'A' }, { id: 'a', text: 'B' }] }), false)
  assert.equal(validatePollData({ ...base, options: [{ id: 'a', text: '' }, { id: 'b', text: 'B' }] }), false)
  assert.equal(validatePollData({
    ...base,
    initialResults: { total: 1, options: [{ id: 'a', votes: 1 }] },
  }), false)
  const complete = {
    total: 1,
    options: [{ id: 'a', votes: 1 }, { id: 'b', votes: 0 }],
    revision: '2',
    currentUserVote: ['a'],
    votersTotal: 1,
    voters: [{ id: 'user', name: 'User', avatar: '/avatar.png', optionIds: ['a'] }],
  }
  assert.equal(validatePollData({ ...base, initialResults: complete }), true)
  assert.equal(validatePollData({ ...base, initialResults: { ...complete, total: 1.5 } }), false)
  assert.equal(validatePollData({ ...base, initialResults: { ...complete, currentUserVote: ['a', 'a'] } }), false)
  assert.equal(validatePollData({ ...base, initialResults: {
    ...complete,
    voters: [{ id: 'user', avatar: 'javascript:alert(1)' }],
  } }), false)
  assert.equal(validatePollData({
    ...base,
    type: 'single',
    initialResults: { ...complete, currentUserVote: ['a', 'b'] },
  }), false)
})

test('runtime results discard unknown options and unsafe voter avatars', () => {
  const result = normalizePollResults({
    revision: '2',
    total: 9,
    options: [{ id: 'a', votes: 2 }, { id: 'unknown', votes: 7 }],
    currentUserVote: ['a', 'unknown'],
    votersTotal: 100,
    voters: [{ id: 'u1', name: '<b>User</b>', avatar: 'javascript:alert(1)', optionIds: ['a', 'unknown'] }],
  }, ['a', 'b'])

  assert.deepEqual(result.options, [{ id: 'a', votes: 2 }, { id: 'b', votes: 0 }])
  assert.deepEqual(result.currentUserVote, ['a'])
  assert.deepEqual(result.voters, [{ id: 'u1', name: '<b>User</b>', optionIds: ['a'] }])
  assert.equal(result.votersTotal, 100)
})

test('single-choice runtime keeps one selection and unique voters', () => {
  const result = normalizePollResults({
    total: 2,
    options: [{ id: 'a', votes: 1 }, { id: 'b', votes: 1 }],
    currentUserVote: ['a', 'b'],
    voters: [
      { id: 'same', optionIds: ['a', 'b'] },
      { id: 'same', optionIds: ['b'] },
      { id: 'other', optionIds: ['b'] },
    ],
  }, ['a', 'b'], 50, 'single')

  assert.deepEqual(result.currentUserVote, ['a'])
  assert.deepEqual(result.voters, [
    { id: 'same', optionIds: ['a'] },
    { id: 'other', optionIds: ['b'] },
  ])
})

test('runtime voter limit is a non-negative integer with a stable fallback', () => {
  const input = {
    options: [],
    voters: Array.from({ length: 51 }, (_, index) => ({ id: String(index + 1) })),
  }
  assert.deepEqual(normalizePollResults(input, [], 1.9).voters, [{ id: '1' }])
  assert.deepEqual(normalizePollResults(input, [], -2).voters, [])

  const expectedVoters = input.voters.slice(0, 50)
  assert.deepEqual(normalizePollResults(input, []).voters, expectedVoters)
  assert.deepEqual(normalizePollResults(input, [], Number.NaN).voters, expectedVoters)
})

test('runtime voter normalization stops once it has retained the configured number of unique voters', () => {
  const voters = [null, { id: 'first' }, { id: 'first' }, { id: 'second', optionIds: ['b', 'a'] }]
  let tailReads = 0
  Object.defineProperty(voters, voters.length, {
    get() { tailReads++; return { id: 'third' } },
  })

  const result = normalizePollResults({ voters, votersTotal: 100 }, ['a', 'b'], 2, 'single')
  assert.deepEqual(result.voters, [{ id: 'first' }, { id: 'second', optionIds: ['b'] }])
  assert.equal(result.votersTotal, 100)
  assert.equal(tailReads, 0)
})

test('local voting replaces the previous user vote without double-counting', () => {
  const first = applyLocalPollVote(undefined, [], ['a'], ['a', 'b'])
  assert.deepEqual(first.options, [{ id: 'a', votes: 1 }, { id: 'b', votes: 0 }])
  assert.equal(first.total, 1)
  const changed = applyLocalPollVote(first, ['a'], ['b'], ['a', 'b'])
  assert.deepEqual(changed.options, [{ id: 'a', votes: 0 }, { id: 'b', votes: 1 }])
  assert.equal(changed.total, 1)
  assert.deepEqual(changed.currentUserVote, ['b'])
})

test('multiple-choice local voting counts ballots rather than selected options', () => {
  const first = applyLocalPollVote(undefined, [], ['a', 'b'], ['a', 'b'])
  assert.deepEqual(first.options, [{ id: 'a', votes: 1 }, { id: 'b', votes: 1 }])
  assert.equal(first.total, 1)

  const changed = applyLocalPollVote(first, ['a', 'b'], ['b'], ['a', 'b'])
  assert.deepEqual(changed.options, [{ id: 'a', votes: 0 }, { id: 'b', votes: 1 }])
  assert.equal(changed.total, 1)
})

test('poll revisions use host ordering only when it is explicitly provided', () => {
  assert.equal(shouldAcceptPollRevision('rev-a', 'rev-z'), true)
  assert.equal(shouldAcceptPollRevision('rev-z', 'rev-a'), true)
  assert.equal(shouldAcceptPollRevision('rev-a', 'rev-a'), false)

  const numeric = (next, current) => Number(next) - Number(current)
  assert.equal(shouldAcceptPollRevision('4', '5', numeric), false)
  assert.equal(shouldAcceptPollRevision('6', '5', numeric), true)
  assert.equal(shouldAcceptPollRevision('rev-a', 'rev-z', () => 0), false)
})

test('Poll revision ordering rejects async and malformed comparator results', async () => {
  assert.throws(
    () => shouldAcceptPollRevision('new', 'old', () => Promise.resolve(1)),
    /must complete synchronously/,
  )
  await Promise.resolve()
  for (const invalid of [Number.NaN, Infinity, -Infinity, '1', null, false]) {
    assert.throws(
      () => shouldAcceptPollRevision('new', 'old', () => invalid),
      /must return a finite number/,
    )
  }
  const ordered = (next, current) => Number(next) - Number(current)
  assert.equal(shouldAcceptPollRevision('2', '1', ordered), true)
  assert.equal(shouldAcceptPollRevision('1', '2', ordered), false)
})

test('Poll comparator then getter is observed exactly once and its failure propagates', () => {
  let reads = 0
  assert.throws(() => shouldAcceptPollRevision('2', '1', () => Object.defineProperty({}, 'then', {
    get() {
      reads++
      throw new Error('comparator then getter failed')
    },
  })), /comparator then getter failed/)
  assert.equal(reads, 1)
})


test('runtime poll count normalization never invokes object coercion hooks', () => {
  const reads = []
  const hostileVotes = { toString() { reads.push('votes'); throw new Error('hostile votes coercion') } }
  const hostileTotal = { valueOf() { reads.push('total'); throw new Error('hostile total coercion') } }
  const result = normalizePollResults({
    options: [{ id: 'first', votes: hostileVotes }, { id: 'second', votes: 3 }],
    total: hostileTotal,
  }, ['first', 'second'])
  assert.deepEqual(result.options, [{ id: 'first', votes: 0 }, { id: 'second', votes: 3 }])
  assert.equal(result.total, 3, 'invalid total should use the accepted option counts')
  assert.deepEqual(reads, [], 'invalid runtime count objects executed extension code')
})

test('runtime poll counts retain supported primitive numeric strings', () => {
  const result = normalizePollResults({
    options: [{ id: 'first', votes: '2.9' }, { id: 'second', votes: 1 }],
    total: '4',
  }, ['first', 'second'])
  assert.deepEqual(result.options, [{ id: 'first', votes: 2 }, { id: 'second', votes: 1 }])
  assert.equal(result.total, 4)
})


test('local poll vote ignores stale option identifiers after options change', () => {
  const result = applyLocalPollVote(undefined, [], ['removed-option'], ['a', 'b'])
  assert.deepEqual(result.options, [{ id: 'a', votes: 0 }, { id: 'b', votes: 0 }])
  assert.equal(result.total, 0, 'an unavailable option must not count as a ballot')
  assert.deepEqual(result.currentUserVote, [])
})

test('replacing a valid poll vote with a removed option clears the ballot', () => {
  const current = { total: 1, options: [{ id: 'a', votes: 1 }], currentUserVote: ['a'] }
  const result = applyLocalPollVote(current, ['a'], ['old-removed-id'], ['a'])
  assert.deepEqual(result.options, [{ id: 'a', votes: 0 }])
  assert.equal(result.total, 0)
  assert.deepEqual(result.currentUserVote, [])
})


// A provider may expose getters rather than a plain JSON response. A
// normalized result must contain the values that were actually validated.
function changingProperty(target, key, first, later) {
  let reads = 0
  Object.defineProperty(target, key, { get() { return ++reads === 1 ? first : later } })
  return () => reads
}

test('runtime poll capture uses the first accepted option collection', () => {
  const response = { total: 3 }
  const reads = changingProperty(response, 'options', [{ id: 'a', votes: 3 }], [])
  assert.deepEqual(normalizePollResults(response, ['a', 'b']), {
    total: 3, options: [{ id: 'a', votes: 3 }, { id: 'b', votes: 0 }],
  })
  assert.equal(reads(), 1)
})

test('runtime poll capture uses the same option identity for admission and its count', () => {
  const option = { votes: 4 }
  const reads = changingProperty(option, 'id', 'a', 'b')
  let ignoredVotes = 0
  const response = { options: [option, {
    id: 'removed', get votes() { ignoredVotes++; return 99 },
  }] }
  assert.deepEqual(normalizePollResults(response, ['a', 'b']), {
    total: 4, options: [{ id: 'a', votes: 4 }, { id: 'b', votes: 0 }],
  })
  assert.equal(reads(), 1)
  assert.equal(ignoredVotes, 0)
})

test('runtime poll capture preserves validated revision, selection and voter total', () => {
  const response = { total: 7, options: [{ id: 'a', votes: 4 }, { id: 'b', votes: 3 }] }
  const reads = [
    changingProperty(response, 'revision', 'accepted-revision', {}),
    changingProperty(response, 'currentUserVote', ['b', 'removed', 'b'], []),
    changingProperty(response, 'votersTotal', 7.9, Number.NaN),
  ]
  assert.deepEqual(normalizePollResults(response, ['a', 'b']), {
    total: 7, options: [{ id: 'a', votes: 4 }, { id: 'b', votes: 3 }],
    revision: 'accepted-revision', currentUserVote: ['b'], votersTotal: 7,
  })
  assert.deepEqual(reads.map(read => read()), [1, 1, 1])
})

test('runtime poll capture preserves validated voter details without rereading duplicates or capped entries', () => {
  const voter = { id: 'first' }
  const reads = [
    changingProperty(voter, 'name', 'First name', 42),
    changingProperty(voter, 'avatar', '/first.png', '/changed.png'),
    changingProperty(voter, 'optionIds', ['b', 'a', 'b', 'removed'], ['a']),
  ]
  let skipped = 0
  const response = { total: 2, options: [{ id: 'a', votes: 1 }, { id: 'b', votes: 1 }],
    voters: [voter, { id: 'first', get name() { skipped++; return 'Duplicate' } },
      { id: 'second', name: 'Second name', optionIds: ['a'] },
      { id: 'third', get name() { skipped++; return 'Beyond cap' } }] }
  assert.deepEqual(normalizePollResults(response, ['a', 'b'], 2, 'single'), {
    total: 2, options: [{ id: 'a', votes: 1 }, { id: 'b', votes: 1 }],
    voters: [{ id: 'first', name: 'First name', avatar: '/first.png', optionIds: ['b'] },
      { id: 'second', name: 'Second name', optionIds: ['a'] }],
  })
  assert.deepEqual(reads.map(read => read()), [1, 1, 1])
  assert.equal(skipped, 0)
})

test('local ballot replacement owns its result without mutating the previous snapshot', () => {
  const prior = Object.freeze({ total: 5, revision: 'rev',
    options: Object.freeze([Object.freeze({ id: 'a', votes: 3 }), Object.freeze({ id: 'b', votes: 2 })]),
    currentUserVote: Object.freeze(['a']),
    voters: Object.freeze([Object.freeze({ id: 'other', name: 'Other', optionIds: Object.freeze(['a']) })]),
    votersTotal: 5 })
  const before = JSON.parse(JSON.stringify(prior))
  const next = applyLocalPollVote(prior, ['a'], ['b'], ['a', 'b'])
  assert.deepEqual(next, { total: 5, revision: 'rev', options: [{ id: 'a', votes: 2 }, { id: 'b', votes: 3 }],
    currentUserVote: ['b'], voters: [{ id: 'other', name: 'Other', optionIds: ['a'] }], votersTotal: 5 })
  next.options[0].votes = 99
  next.currentUserVote.push('a')
  next.voters[0].optionIds.push('b')
  assert.deepEqual(prior, before)
})
