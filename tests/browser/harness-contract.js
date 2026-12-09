// Deliberately failing child cases must be reported as failures by the real
// harness. This page succeeds only when their independently listed outcomes match.
import * as h from './regressions/harness.js'
import { createSyntheticClipboardEvent, probeSyntheticClipboardEvent } from './clipboard-event-fixture.mjs'
function eventError(message) {
  const button = document.createElement('button')
  button.addEventListener('click', () => { throw new Error(message) })
  button.click()
}
h.test('unexpected DOM handler exception', () => eventError('unexpected event'))
h.test('unexpected rejected promise', async () => {
  void Promise.reject(new Error('unexpected rejection'))
  await h.pause(20)
})
h.test('synchronous assertion failure', () => { throw new Error('assertion witness') })
h.test('expected event is observed', () => {
  h.expectError(/deliberate event/)
  eventError('deliberate event')
})
h.test('missing expected event is a failure', () => { h.expectError(/never raised/) })
h.test('wrong event cannot satisfy an expectation', () => {
  h.expectError(/expected message/)
  eventError('wrong message')
})
h.test('one expectation does not swallow two events', () => {
  h.expectError(/same message/)
  eventError('same message'); eventError('same message')
})
h.test('later clean case is independent', () => {})
const clipboardProbes = ['paste', 'copy', 'cut'].map(probeSyntheticClipboardEvent)
h.test('synthetic clipboard transport retains text, HTML, private formats and files through dispatch', async () => {
  for (const type of ['paste', 'copy', 'cut']) {
    const transfer = new DataTransfer()
    transfer.setData('text/plain', 'Fixture text')
    transfer.setData('text/html', '<b>Fixture HTML</b>')
    transfer.setData('application/x-rector-fixture', 'private data')
    transfer.items.add(new File(['file content'], 'fixture.txt', { type: 'text/plain' }))
    const target = document.createElement('div')
    const event = createSyntheticClipboardEvent(type, { clipboardData: transfer, bubbles: true, cancelable: true })
    let received
    target.addEventListener(type, value => {
      received = value
      if (type !== 'paste') value.clipboardData.setData('application/x-rector-fixture', 'copy result')
      value.preventDefault()
    }, { once: true })
    h.equal(target.dispatchEvent(event), false)
    h.assert(received instanceof ClipboardEvent && !received.isTrusted && received.defaultPrevented)
    h.assert(received.clipboardData === transfer, 'Fixture lost its transfer identity')
    h.equal(received.clipboardData.getData('text/plain'), 'Fixture text')
    h.equal(received.clipboardData.getData('text/html'), '<b>Fixture HTML</b>')
    h.equal(received.clipboardData.getData('application/x-rector-fixture'), type === 'paste' ? 'private data' : 'copy result')
    h.equal(received.clipboardData.files.length, 1)
    h.equal(await received.clipboardData.files[0].text(), 'file content')
  }
})
await h.run()
const outcomes = window.__auditResults
const want = ['FAIL', 'FAIL', 'FAIL', 'PASS', 'FAIL', 'FAIL', 'FAIL', 'PASS', 'PASS']
const diagnosticWitnesses = [[0, 'unexpected event'], [1, 'unexpected rejection'], [2, 'assertion witness'],
  [4, 'Expected browser error was not raised: /never raised/'], [5, 'wrong message'],
  [5, 'Expected browser error was not raised: /expected message/'], [6, 'same message']]
const messagesRetained = diagnosticWitnesses.every(([index, message]) => outcomes[index]?.error?.includes(message))
const correct = outcomes.length === want.length && outcomes.every((item, index) => item.status === want[index]) && messagesRetained
document.body.dataset.status = correct ? 'pass' : 'fail'
document.querySelector('#result').textContent = JSON.stringify({ correct, messagesRetained, clipboardProbes, want, outcomes }, null, 2)
// The diagnostic runner must report the page result, not the expected child failures.
delete window.__auditResults
