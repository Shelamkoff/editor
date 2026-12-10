import test from 'node:test'
import assert from 'node:assert/strict'
import { beginMediaTask, cancelMediaTasks, finishMediaTask } from './cancelMediaTasks.js'

// Model the DataTask port: cancellation aborts pending work, whereas a
// successful one-shot commit closes its authority without emitting abort.
// Real AbortSignals deliver synchronous cancellation to the media helper.
function fixture(t) {
  const tasks = new Set(), issued = [], loading = []
  let readOnly = false, data = { value: 'initial' }
  const context = {
    isReadOnly: () => readOnly,
    beginTask() {
      const controller = new AbortController()
      let closed = false
      const task = {
        signal: controller.signal,
        commit(producer) {
          if (closed) return false
          data = producer(data)
          closed = true
          return true
        },
        cancel() {
          if (closed) return
          closed = true
          controller.abort()
        },
      }
      issued.push(task)
      return task
    },
  }
  const syncLoading = () => loading.push([...tasks])
  t.after(() => cancelMediaTasks(tasks))
  return { tasks, issued, loading, context, syncLoading,
    begin: () => beginMediaTask(context, tasks, syncLoading),
    finish: task => finishMediaTask(tasks, task, syncLoading),
    cancel: () => cancelMediaTasks(tasks, syncLoading),
    setReadOnly: value => { readOnly = value },
    data: () => data,
  }
}

test('read-only media work is not acquired and a later editable request is admitted', t => {
  const h = fixture(t)
  h.setReadOnly(true)
  assert.equal(h.begin(), null)
  assert.deepEqual(h.issued, [])
  assert.deepEqual([...h.tasks], [])
  assert.deepEqual(h.loading, [])
  h.setReadOnly(false)
  const task = h.begin()
  assert.equal(task, h.issued[0])
  assert.deepEqual([...h.tasks], [task])
  assert.deepEqual(h.loading, [[task]])
  assert.equal(task.signal.aborted, false)
})

test('external cancellation removes only its task and publishes the remaining loading state', t => {
  const h = fixture(t)
  const first = h.begin(), second = h.begin()
  assert.deepEqual(h.loading, [[first], [first, second]])
  first.cancel()
  assert.equal(first.signal.aborted, true)
  assert.equal(second.signal.aborted, false)
  assert.deepEqual([...h.tasks], [second])
  assert.deepEqual(h.loading.at(-1), [second])
  second.cancel()
  assert.deepEqual([...h.tasks], [])
  assert.deepEqual(h.loading.at(-1), [])
})

test('finishing a committed media task clears loading without aborting it or its peers', t => {
  const h = fixture(t)
  const committed = h.begin(), pending = h.begin()
  assert.equal(committed.commit(() => ({ value: 'accepted' })), true)
  assert.deepEqual([...h.tasks], [committed, pending])
  h.finish(committed)
  assert.deepEqual(h.data(), { value: 'accepted' })
  assert.equal(committed.signal.aborted, false)
  assert.equal(pending.signal.aborted, false)
  assert.deepEqual([...h.tasks], [pending])
  assert.deepEqual(h.loading.at(-1), [pending])
  h.finish(pending)
  assert.equal(pending.signal.aborted, true)
  assert.deepEqual([...h.tasks], [])
  assert.deepEqual(h.loading.at(-1), [])
  assert.deepEqual(h.data(), { value: 'accepted' })
})

test('canceling an existing media batch retires it before listeners run and preserves new work', t => {
  const h = fixture(t)
  const first = h.begin(), second = h.begin()
  const seen = [], notifications = []
  let successor
  for (const [label, task] of [['first', first], ['second', second]]) {
    task.signal.addEventListener('abort', () => {
      notifications.push(label)
      seen.push([...h.tasks])
      if (!successor) successor = h.begin()
    })
  }
  h.cancel()
  assert.deepEqual([...notifications].sort(), ['first', 'second'])
  assert.ok(successor)
  assert.deepEqual(seen, [[], [successor]], 'retired tasks must not remain in the active batch during cancellation')
  assert.equal(first.signal.aborted, true)
  assert.equal(second.signal.aborted, true)
  assert.equal(successor.signal.aborted, false)
  assert.deepEqual([...h.tasks], [successor])
  assert.deepEqual(h.loading.at(-1), [successor])
  // Repeated cleanup of an old task must not remove the successor.
  h.finish(first)
  assert.deepEqual([...h.tasks], [successor])
  assert.equal(successor.commit(() => ({ value: 'successor' })), true)
  h.finish(successor)
  assert.deepEqual(h.data(), { value: 'successor' })
  assert.deepEqual([...h.tasks], [])
  assert.deepEqual(h.loading.at(-1), [])
  assert.deepEqual([...notifications].sort(), ['first', 'second'])
})

test('the optional loading observer is not required for media task ownership', t => {
  const h = fixture(t)
  const first = beginMediaTask(h.context, h.tasks)
  const second = beginMediaTask(h.context, h.tasks)
  assert.deepEqual([...h.tasks], [first, second])
  finishMediaTask(h.tasks, first)
  assert.equal(first.signal.aborted, true)
  assert.deepEqual([...h.tasks], [second])
  cancelMediaTasks(h.tasks)
  assert.equal(second.signal.aborted, true)
  assert.deepEqual([...h.tasks], [])
  cancelMediaTasks(h.tasks)
  assert.deepEqual([...h.tasks], [])
})
