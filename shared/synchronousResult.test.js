import test from 'node:test'
import assert from 'node:assert/strict'
import { synchronousResult } from './synchronousResult.js'

const settle = () => new Promise(resolve => setImmediate(resolve))

test('synchronous results retain their exact identity, including noncallable then properties', async () => {
  const values = [undefined, null, false, 0, -0, NaN, '', 1n, Symbol('value'),
    { data: 'owned' }, [], () => 'not a thenable', { then: 42 }, { then: null }]
  const errors = []
  for (const value of values) {
    assert.equal(synchronousResult(value, error => errors.push(error)), value)
  }
  let reads = 0
  const value = { get then() { reads++; return 'not a method' } }
  assert.equal(synchronousResult(value, error => errors.push(error)), value)
  assert.equal(reads, 1)
  await settle()
  assert.deepEqual(errors, [])
})

for (const kind of ['object', 'function']) {
  test('synchronous boundary observes the original ' + kind + ' thenable once and contains its deferred rejection', async () => {
    const failure = new Error('original asynchronous rejection')
    const errors = [], receivers = []
    let reads = 0, calls = 0, rejectTask
    const result = kind === 'object' ? {} : () => { throw new Error('returned function must not be executed') }
    Object.defineProperty(result, 'then', {
      get() {
        reads++
        if (reads > 1) return resolve => resolve('unexpected second method')
        return function (_resolve, reject) {
          calls++
          receivers.push(this)
          rejectTask = reject
        }
      },
    })
    assert.throws(() => synchronousResult(result, error => errors.push(error)),
      { name: 'TypeError', message: 'Extension operation must complete synchronously' })
    assert.equal(reads, 1)
    assert.equal(calls, 0, 'extension then method must not run inside the rejected synchronous operation')
    assert.deepEqual(errors, [])
    await settle()
    assert.equal(reads, 1, 'caller-owned then accessor was observed again')
    assert.equal(calls, 1)
    assert.equal(receivers[0], result)
    assert.equal(typeof rejectTask, 'function')
    assert.deepEqual(errors, [])
    rejectTask(failure)
    rejectTask(new Error('later rejection'))
    await settle()
    assert.equal(errors.length, 1, 'report the rejection exactly once')
    assert.equal(errors[0], failure, 'report the exact original rejection object')
  })
}

test('a throwing then accessor preserves the original synchronous failure without a second read or async report', async () => {
  const failure = new Error('then getter failed')
  let reads = 0
  const errors = []
  const result = { get then() { reads++; throw failure } }
  assert.throws(() => synchronousResult(result, error => errors.push(error)), error => error === failure)
  assert.equal(reads, 1)
  await settle()
  assert.deepEqual(errors, [])
})

test('thenable settlement observes a thrown first error, but ignores errors after successful completion', async () => {
  const first = new Error('first thenable failure')
  const later = new Error('after successful completion')
  const errors = []
  assert.throws(() => synchronousResult({ then() { throw first } }, error => errors.push(error)), /must complete synchronously/)
  assert.throws(() => synchronousResult({ then(resolve, reject) {
    resolve('complete')
    reject(later)
    throw later
  } }, error => errors.push(error)), /must complete synchronously/)
  await settle()
  assert.equal(errors.length, 1)
  assert.equal(errors[0], first)
})
