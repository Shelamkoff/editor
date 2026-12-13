import { createPollPlugin } from '../../../plugins/poll/index.js'
import { assert, equal, make, blockElement, pause, test } from './harness.js'

export const results = (revision, first = 5, second = 5) => ({
  revision, total: first + second,
  options: [{ id: 'first', votes: first }, { id: 'second', votes: second }],
})

export async function pollProviderFixture({ deferLoad = false, observeError = () => {} } = {}) {
  const subscriptions = [], errors = [], transactions = [], contexts = [], loads = [], votes = []
  const definition = createPollPlugin({
    allowVoting: true,
    injectStyles: false,
    compareRevisions: (next, current) => Number(next) - Number(current),
    onError: error => { errors.push(error); return observeError(error) },
    dataSource: {
      load(request) {
        const entry = { ...request }; loads.push(entry)
        return deferLoad ? new Promise(resolve => { entry.resolve = resolve }) : Promise.resolve(results('1'))
      },
      vote(request) { return new Promise((resolve, reject) => { votes.push({ ...request, resolve, reject }) }) },
      subscribe(request) {
        const subscription = { ...request, releases: 0 }
        subscriptions.push(subscription)
        return () => { subscription.releases++ }
      },
    },
  })
  const capture = { ...definition, setup(runtimeContext) {
    const runtime = definition.setup(runtimeContext)
    return { ...runtime, create(data, context) {
      contexts.push(context)
      return runtime.create(data, context)
    } }
  } }
  const editor = make([{ id: 'poll', type: 'poll', dataVersion: 1, data: {
    pollId: 'poll-owner-proof', question: 'Question', type: 'single', resultsMode: 'always',
    options: [{ id: 'first', text: '<b>Alpha</b>' }, { id: 'second', text: '<i>Beta</i>' }],
  } }], { defaultBlock: 'poll', plugins: [capture], inlineTools: [] })
  editor.on('transaction:committed', event => transactions.push(event))
  await pause(30)
  const shell = blockElement(editor, 'poll'), wrapper = shell.querySelector('.oe-poll')
  const field = wrapper.querySelector('.oe-poll__option-text[data-option-id="first"]')
  assert(subscriptions.length === 1 && loads.length === 1, 'Real provider did not connect exactly once')
  equal([...wrapper.querySelectorAll('.oe-poll__result-pct')].map(node => node.textContent), deferLoad ? [] : ['50%', '50%'])
  return { editor, shell, wrapper, field, subscriptions, errors, transactions, contexts, loads, votes }
}

test('Poll provider ownership: a current subscription refresh preserves author fields and history', async () => {
  const h = await pollProviderFixture()
  try {
    const before = h.editor.save().blocks, result = h.wrapper.querySelector('.oe-poll__result-label')
    h.subscriptions[0].onUpdate(results('2', 8, 2))
    await pause()
    equal([...h.wrapper.querySelectorAll('.oe-poll__result-pct')].map(node => node.textContent), ['80%', '20%'])
    equal(h.wrapper.querySelector('.oe-poll__result-label').innerHTML, '<b>Alpha</b>')
    assert(h.wrapper.querySelector('.oe-poll__option-text[data-option-id="first"]') === h.field)
    assert(h.wrapper.querySelector('.oe-poll__result-label') !== result && !result.isConnected)
    equal(h.editor.save().blocks, before)
    equal({ events: h.transactions.length, undo: h.editor.canUndo, redo: h.editor.canRedo }, { events: 0, undo: false, redo: false })
    equal(h.errors, [])
  } finally { h.editor.destroy() }
})

test('Poll live results keep a pending choice before submission and after a failed vote', async () => {
  const h = await pollProviderFixture()
  const selectedIds = () => [...h.wrapper.querySelectorAll('.oe-poll__option-marker[aria-pressed="true"]')]
    .map(choice => choice.dataset.optionId)
  try {
    const stored = h.editor.save().blocks
    const subscription = h.subscriptions[0]
    subscription.onUpdate({ ...results('2', 6, 4), currentUserVote: ['first'] })
    equal(selectedIds(), ['first'])

    h.wrapper.querySelector('.oe-poll__option-marker[data-option-id="second"]').click()
    equal(selectedIds(), ['second'])
    subscription.onUpdate({ ...results('3', 8, 2), currentUserVote: ['first'] })
    equal(selectedIds(), ['second'], 'The subscription replaced a pending choice')
    equal([...h.wrapper.querySelectorAll('.oe-poll__result-pct')].map(node => node.textContent), ['80%', '20%'])

    h.wrapper.querySelector('.oe-poll__submit').click()
    equal(h.votes.map(vote => vote.optionIds), [['second']])
    const failure = new Error('Try again')
    h.votes[0].reject(failure)
    await pause()
    subscription.onUpdate({ ...results('4', 8, 2), currentUserVote: ['first'] })
    equal(selectedIds(), ['second'], 'The failed vote lost the choice before a retry')

    h.wrapper.querySelector('.oe-poll__submit').click()
    equal(h.votes.map(vote => vote.optionIds), [['second'], ['second']])
    h.votes[1].resolve({ ...results('5', 7, 3), currentUserVote: ['second'] })
    await pause()
    subscription.onUpdate({ ...results('6', 8, 2), currentUserVote: ['first'] })
    equal(selectedIds(), ['first'], 'Acknowledged votes must still follow the provider')
    h.wrapper.querySelector('.oe-poll__option-marker[data-option-id="second"]').click()
    h.wrapper.querySelector('.oe-poll__option-marker[data-option-id="first"]').click()
    subscription.onUpdate({ ...results('7', 7, 3), currentUserVote: ['second'] })
    equal(selectedIds(), ['second'], 'Returning to an acknowledged choice cancels the draft')
    equal(h.editor.save().blocks, stored)
    equal(h.transactions.length, 0)
    equal(h.errors, [failure])
  } finally { h.editor.destroy() }
})

test('Poll completed labels: provider refresh ignores uncommitted author DOM drift', async () => {
  const h = await pollProviderFixture()
  try {
    const before = h.editor.save().blocks
    equal(h.wrapper.querySelector('.oe-poll__result-label').innerHTML, '<b>Alpha</b>')
    h.field.querySelector('b').textContent = 'Unaccepted author drift'
    h.subscriptions[0].onUpdate(results('2', 8, 2))
    await pause()
    equal([...h.wrapper.querySelectorAll('.oe-poll__result-pct')].map(node => node.textContent), ['80%', '20%'])
    assert(h.wrapper.querySelector('.oe-poll__option-text[data-option-id="first"]') === h.field)
    equal(h.field.innerHTML, '<b>Unaccepted author drift</b>', 'A provider refresh rewrote the author field')
    equal(h.editor.save().blocks, before)
    equal({ events: h.transactions.length, undo: h.editor.canUndo, redo: h.editor.canRedo }, { events: 0, undo: false, redo: false })
    equal(h.errors, [])
    equal(h.wrapper.querySelector('.oe-poll__result-label').innerHTML, '<b>Alpha</b>', 'Unaccepted DOM drift leaked into a completed result label')
  } finally { h.editor.destroy() }
})

for (const adopted of ['wrapper', 'shell']) {
  test(`Poll provider ownership: a subscription cannot repaint an adopted whole ${adopted}`, async () => {
    const h = await pollProviderFixture(), foreign = document.createElement('aside')
    document.body.append(foreign)
    try {
      const before = h.editor.save().blocks, target = adopted === 'wrapper' ? h.wrapper : h.shell
      foreign.append(target)
      const label = h.wrapper.querySelector('.oe-poll__result-label')
      label.textContent = 'foreign result sentinel'
      const beforeHtml = h.wrapper.innerHTML, children = [...h.wrapper.childNodes]
      h.subscriptions[0].onUpdate(results('2', 8, 2))
      await pause()
      equal(h.wrapper.innerHTML, beforeHtml, 'Provider callback changed a foreign owner\'s DOM')
      equal([...h.wrapper.childNodes], children, 'Provider callback replaced foreign child identities')
      assert(target.parentNode === foreign && label.closest('.oe-poll') === h.wrapper)
      equal(h.editor.save().blocks, before)
      equal({ events: h.transactions.length, undo: h.editor.canUndo, redo: h.editor.canRedo }, { events: 0, undo: false, redo: false })
      equal(h.errors.length, 1, 'Owner loss should be reported once without another repaint')
    } finally { h.editor.destroy(); foreign.remove() }
  })
}

test('Poll provider ownership: a deferred load cannot repaint an adopted wrapper or report twice', async () => {
  const h = await pollProviderFixture({ deferLoad: true }), foreign = document.createElement('aside')
  document.body.append(foreign)
  try {
    const before = h.editor.save().blocks
    foreign.append(h.wrapper)
    const html = h.wrapper.innerHTML, children = [...h.wrapper.childNodes]
    h.loads[0].resolve(results('2', 8, 2))
    await pause(30)
    equal(h.wrapper.innerHTML, html); equal([...h.wrapper.childNodes], children)
    assert(h.wrapper.parentNode === foreign)
    equal(h.errors.length, 1, 'Load settlement retried the rejected presentation')
    equal(h.editor.save().blocks, before); equal(h.transactions.length, 0)
    assert(!h.editor.canUndo && !h.editor.canRedo)
  } finally { h.editor.destroy(); foreign.remove() }
})

test('Poll provider ownership: a live provider error keeps its identity and a later update recovers', async () => {
  const h = await pollProviderFixture(), fault = new Error('Controlled provider error')
  try {
    const before = h.editor.save().blocks
    h.subscriptions[0].onError(fault)
    equal(h.errors, [fault]); assert(h.wrapper.querySelector('[role="alert"]'))
    h.subscriptions[0].onUpdate(results('2', 8, 2))
    equal([...h.wrapper.querySelectorAll('.oe-poll__result-pct')].map(node => node.textContent), ['80%', '20%'])
    assert(!h.wrapper.querySelector('[role="alert"]'))
    equal(h.editor.save().blocks, before); equal(h.transactions.length, 0)
  } finally { h.editor.destroy() }
})

for (const failure of ['throw', 'reject']) {
  test(`Poll provider ownership: an error observer may ${failure} after adoption without a second callback`, async () => {
    const observerFault = new Error('Controlled error observer failure')
    const h = await pollProviderFixture({ observeError() {
      if (failure === 'throw') throw observerFault
      return Promise.reject(observerFault)
    } }), foreign = document.createElement('aside')
    document.body.append(foreign)
    try {
      foreign.append(h.wrapper)
      const html = h.wrapper.innerHTML
      h.subscriptions[0].onUpdate(results('2', 8, 2))
      await pause(30)
      equal(h.wrapper.innerHTML, html); equal(h.errors.length, 1)
      assert(h.wrapper.parentNode === foreign)
      assert(!h.editor.canUndo && !h.editor.canRedo)
    } finally { h.editor.destroy(); foreign.remove() }
  })
}
