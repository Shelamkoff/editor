/** Retire the existing batch before an abort listener can start more work.
 * @param {Set<import('../../plugin-kit/types').DataTask<any>>} tasks
 * @returns {void}
 */
export function cancelMediaTasks(tasks) {
  const pending = [...tasks]
  tasks.clear()
  for (const task of pending) task.cancel()
}
