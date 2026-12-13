import assert from 'node:assert/strict'
import { test } from 'node:test'
import { EventBus } from '@shelamkoff/event-bus'

test('the installed event bus delivers a once listener only once across nested emits', () => {
  const events = new EventBus()
  const records = []
  events.on('change', depth => {
    if (depth === 0) events.emit('change', 1)
  })
  events.once('change', depth => records.push(depth))
  events.emit('change', 0)
  assert.deepEqual(records, [1])
})

test('an old disposer cannot cancel a later subscription to the same event', () => {
  const events = new EventBus()
  const records = []
  const listener = value => records.push(value)
  const dispose = events.on('change', listener)
  dispose()
  events.on('change', listener)
  dispose()
  events.emit('change', 'saved')
  assert.deepEqual(records, ['saved'])
})

test('off cancels a pending once subscription by its original listener', () => {
  const events = new EventBus()
  const records = []
  const listener = value => records.push(value)
  events.once('change', listener)
  events.off('change', listener)
  events.emit('change', 'saved')
  assert.deepEqual(records, [])
})
