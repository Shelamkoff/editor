import assert from 'node:assert/strict'
import test from 'node:test'
import { invokeObserver } from './invokeObserver.js'

test('invokeObserver contains synchronous callback failures', () => {
  const errors = []
  assert.doesNotThrow(() => invokeObserver(
    () => { throw new Error('sync failure') },
    [],
    error => errors.push(error.message),
  ))
  assert.deepEqual(errors, ['sync failure'])
})

test('invokeObserver contains rejected callback promises', async () => {
  const errors = []
  invokeObserver(
    async () => { throw new Error('async failure') },
    [],
    error => errors.push(error.message),
  )
  await Promise.resolve()
  await Promise.resolve()
  assert.deepEqual(errors, ['async failure'])
})

test('invokeObserver also contains failures in the error reporter', async () => {
  const reported = []
  const syncFailure = new Error('callback failure')
  const asyncFailure = new Error('async callback failure')
  const report = error => {
    reported.push(error)
    throw new Error('reporter failure')
  }

  assert.doesNotThrow(() => invokeObserver(() => { throw syncFailure }, [], report))
  invokeObserver(async () => { throw asyncFailure }, [], report)

  await new Promise(resolve => setImmediate(resolve))
  assert.deepEqual(reported, [syncFailure, asyncFailure])
})

test('observer delivers the original arguments synchronously once and ignores its return value', () => {
  const payload = { blockId: 'paragraph-1' }
  const changes = ['insert', 'update']
  const calls = [], errors = []
  const returned = invokeObserver((...args) => {
    calls.push(args)
    return 'consumer-owned result'
  }, [payload, changes, undefined], error => errors.push(error))
  assert.equal(returned, undefined)
  assert.equal(calls.length, 1)
  assert.equal(calls[0].length, 3)
  assert.equal(calls[0][0], payload)
  assert.equal(calls[0][1], changes)
  assert.equal(calls[0][2], undefined)
  assert.deepEqual(errors, [])
})

test('observer contains a deferred rejection from a callable thenable without adopting its value', async () => {
  const errors = []
  const failure = new Error('Deferred observer rejection')
  let rejectResult
  const result = () => { assert.fail('the returned function is not a second observer') }
  result.then = function (_resolve, reject) { rejectResult = reject }
  const returned = invokeObserver(() => result, [], error => errors.push(error))
  assert.equal(returned, undefined)
  await new Promise(resolve => setImmediate(resolve))
  assert.deepEqual(errors, [])
  assert.equal(typeof rejectResult, 'function')
  rejectResult(failure)
  await new Promise(resolve => setImmediate(resolve))
  assert.deepEqual(errors, [failure])
})
