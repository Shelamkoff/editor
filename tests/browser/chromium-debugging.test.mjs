import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { setTimeout as delay } from 'node:timers/promises'
import { waitForChromePage } from './chromium-debugging.mjs'

test('discovers the page through the port advertised by the Chrome profile', async t => {
  const profile = await mkdtemp(join(tmpdir(), 'rector-devtools-test-'))
  t.after(() => rm(profile, { recursive: true, force: true }))
  const portFile = join(profile, 'DevToolsActivePort')
  const child = Object.assign(new EventEmitter(), { exitCode: null, signalCode: null })
  const target = { type: 'page', webSocketDebuggerUrl: 'ws://127.0.0.1:48237/devtools/page/fixture' }
  const fetchCalls = []
  t.mock.method(globalThis, 'fetch', async url => {
    fetchCalls.push(String(url))
    return Response.json([{ type: 'background_page' }, target])
  })

  await writeFile(portFile, '48236\r\n')
  const publishPort = delay(20).then(() => writeFile(portFile, '48237\r\n/devtools/browser/fixture'))
  const actual = await waitForChromePage(profile, child, targets => targets.find(item => item.type === 'page'))
  await publishPort

  assert.deepEqual(actual, { origin: 'http://127.0.0.1:48237', target })
  assert.deepEqual(fetchCalls, ['http://127.0.0.1:48237/json/list'])
  assert.equal(child.listenerCount('error'), 0)
})

test('reports an early Chrome exit and its output before looking for a page', async () => {
  const child = Object.assign(new EventEmitter(), { exitCode: null, signalCode: 'SIGTERM' })
  await assert.rejects(
    waitForChromePage('unused', child, () => undefined, () => 'browser diagnostic'),
    /Chrome exited: SIGTERM\nbrowser diagnostic/,
  )
  assert.equal(child.listenerCount('error'), 0)
})

test('a missing debugger port still fails within the configured startup deadline', async t => {
  const profile = await mkdtemp(join(tmpdir(), 'rector-devtools-timeout-'))
  t.after(() => rm(profile, { recursive: true, force: true }))
  const child = Object.assign(new EventEmitter(), { exitCode: null, signalCode: null })
  await assert.rejects(
    waitForChromePage(profile, child, () => undefined, () => 'startup diagnostic', { timeoutMs: 25 }),
    /Timed out waiting for Chrome debugger: DevToolsActivePort has not been written\nstartup diagnostic/,
  )
  assert.equal(child.listenerCount('error'), 0)
})
