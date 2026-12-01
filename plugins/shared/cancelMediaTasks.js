/** Acquire one task and let the view update its loading state.
 * @template {import('../../plugin-kit/types').DataTask<any>} Task
 * @param {{ isReadOnly: () => boolean, beginTask: () => Task }} context
 * @param {Set<Task>} tasks
 * @param {() => void} [syncLoading]
 * @returns {Task | null}
 */
export function beginMediaTask(context, tasks, syncLoading) {
  if (context.isReadOnly()) return null
  const task = context.beginTask()
  tasks.add(task)
  task.signal.addEventListener('abort', () => {
    tasks.delete(task)
    syncLoading?.()
  }, { once: true })
  syncLoading?.()
  return task
}

/** Release a task even if its successful commit closed it without aborting.
 * @template {import('../../plugin-kit/types').DataTask<any>} Task
 * @param {Set<Task>} tasks
 * @param {Task} task
 * @param {() => void} [syncLoading]
 * @returns {void}
 */
export function finishMediaTask(tasks, task, syncLoading) {
  task.cancel()
  tasks.delete(task)
  syncLoading?.()
}

/** Retire the existing batch before an abort listener can start more work.
 * @param {Set<import('../../plugin-kit/types').DataTask<any>>} tasks
 * @param {() => void} [syncLoading]
 * @returns {void}
 */
export function cancelMediaTasks(tasks, syncLoading) {
  const pending = [...tasks]
  tasks.clear()
  for (const task of pending) task.cancel()
  syncLoading?.()
}
