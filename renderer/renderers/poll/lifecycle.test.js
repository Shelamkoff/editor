import test from 'node:test'
import assert from 'node:assert/strict'
import { getEventListeners } from 'node:events'
import { setImmediate as settle } from 'node:timers/promises'
import { createPollRenderer } from './index.js'
import { createRendererAsync, createDefaultRenderersAsync } from '../async.js'
import { createPollPlugin } from '../../../plugins/poll/index.js'
import { plainTextTemplate } from '../../../tests/helpers/plainTextTemplate.js'

// Only the synchronous DOM operations needed by Poll's view builder. Network
// and disposal assertions below use the real renderer factory, not a mock.
function ownerDocument() {
  const doc = { defaultView: { AbortController } }
  function remove() {
    const parent = this.parentNode
    if (parent) { parent.childNodes.splice(parent.childNodes.indexOf(this), 1); this.parentNode = null }
  }
  doc.createTextNode = text => ({ nodeType: 3, ownerDocument: doc, parentNode: null, textContent: String(text), remove })
  doc.createElement = tag => tag === 'template' ? plainTextTemplate(doc) : ({
    tagName: tag, ownerDocument: doc, childNodes: [], style: {}, attributes: {}, dataset: {}, remove,
    get children() { return this.childNodes.filter(node => node.nodeType !== 3) },
    get innerHTML() { return this.html },
    set innerHTML(value) {
      this.html = String(value)
      this.replaceChildren()
      if (this.html.startsWith('<svg ')) this.appendChild(doc.createElement('svg'))
    },
    classList: { add() {}, remove() {}, toggle() {} }, listeners: new Map(),
    setAttribute(name, value) { this.attributes[name] = value },
    removeAttribute(name) { delete this.attributes[name] },
    getAttribute(name) {
      if (name.startsWith('data-')) return this.dataset[name.slice(5).replace(/-([a-z])/g, (_match, letter) => letter.toUpperCase())] ?? null
      return this.attributes[name] ?? null
    },
    replaceChildren(...children) {
      for (const child of this.childNodes) child.parentNode = null
      this.childNodes = []; this.append(...children)
    },
    append(...children) {
      for (const child of children) this.appendChild(typeof child === 'string' ? doc.createTextNode(child) : child)
    },
    appendChild(child) {
      if (child.nodeType === 11) {
        for (const node of [...child.childNodes]) this.appendChild(node)
      } else {
        child.remove?.(); this.childNodes.push(child); child.parentNode = this
      }
      return child
    },
    querySelectorAll(selector) {
      const result = []
      const visit = node => {
        if (selector.startsWith('.') ? node.className?.split(' ').includes(selector.slice(1)) : node.tagName === selector) result.push(node)
        node.children?.forEach(visit)
      }
      this.children.forEach(visit)
      return result
    },
    querySelector(selector) { return this.querySelectorAll(selector)[0] || null },
    replaceWith(next) {
      const parent = this.parentNode
      if (parent) { parent.childNodes[parent.childNodes.indexOf(this)] = next; next.parentNode = parent }
    },
    addEventListener(name, callback) { this.listeners.set(name, callback) },
    removeEventListener(name, callback) { if (this.listeners.get(name) === callback) this.listeners.delete(name) },
  })
  return doc
}

const block = {
  id: 'a', type: 'poll', data: {
    pollId: 'p', question: '', type: 'single', resultsMode: 'always',
    options: [{ id: 'yes', text: 'Yes' }, { id: 'no', text: 'No' }],
    initialResults: { total: 0, options: [{ id: 'yes', votes: 0 }, { id: 'no', votes: 0 }], currentUserVote: ['yes'] },
  },
}
const emptyResults = () => ({ total: 0, options: [{ id: 'yes', votes: 0 }, { id: 'no', votes: 0 }] })
function mounted(config, data = block.data) {
  const doc = ownerDocument()
  const renderer = createPollRenderer('test', {}, config)
  const element = renderer.render({ ...block, data }, value => ({ textContent: value }), { ownerDocument: doc })
  const find = cls => element.querySelector('.' + cls)
  return { renderer, element, find }
}

test('Poll does not start deferred load after its result has been destroyed', async () => {
  let loads = 0
  const f = mounted({ dataSource: { async load() { loads++; return emptyResults() }, async vote() { return emptyResults() } } })
  f.renderer.destroy(f.element)
  await settle()
  assert.equal(loads, 0)
})

test('retained Poll option and submit controls stay inert after destruction', () => {
  const f = mounted({})
  const marker = f.element.children[0].children[0].children[0]
  const submit = f.find('test-poll__submit')
  const oldMarkerClick = marker.listeners.get('click'), oldSubmitClick = submit.listeners.get('click')
  assert.equal(typeof oldMarkerClick, 'function'); assert.equal(typeof oldSubmitClick, 'function')
  f.renderer.destroy(f.element)
  f.element.replaceChildren()
  assert.equal(marker.listeners.has('click'), false); assert.equal(submit.listeners.has('click'), false)
  // Even a callback retained outside the DOM must have lost its authority.
  oldMarkerClick()
  oldSubmitClick()
  assert.deepEqual(f.element.children, [])
})

test('retained remote Poll submit does not report errors after destruction', () => {
  let errors = 0
  const f = mounted({
    dataSource: { async load() { return emptyResults() }, async vote() { return emptyResults() } },
    onError() { errors++ },
  })
  const submit = f.find('test-poll__submit'), oldClick = submit.listeners.get('click')
  assert.equal(typeof oldClick, 'function')
  f.renderer.destroy(f.element)
  f.element.replaceChildren()
  assert.equal(submit.listeners.has('click'), false)
  oldClick()
  assert.equal(errors, 0)
  assert.deepEqual(f.element.children, [])
})

test('Poll releases ownership before unsubscribe calls destroy again', () => {
  let unsubscribes = 0
  let f
  f = mounted({ dataSource: {
    async load() { return emptyResults() }, async vote() { return emptyResults() },
    subscribe() { return () => { unsubscribes++; if (unsubscribes === 1) f.renderer.destroy(f.element) } },
  } })
  f.renderer.destroy(f.element)
  assert.equal(unsubscribes, 1)
})

test('a live Poll still loads once and disposes its subscription exactly once', async () => {
  let loads = 0, unsubscribes = 0
  const f = mounted({ dataSource: {
    async load() { loads++; return emptyResults() }, async vote() { return emptyResults() },
    subscribe() { return () => { unsubscribes++ } },
  } })
  await settle()
  assert.equal(loads, 1)
  f.renderer.destroy(f.element); f.renderer.destroy(f.element)
  assert.equal(unsubscribes, 1)
})


function editorPoll(config, data = { ...block.data, resultsMode: 'hidden', options: [{ id: 'yes', text: '' }, { id: 'no', text: '' }] }, options = {}) {
  const doc = ownerDocument()
  const definition = createPollPlugin(config)
  const runtimeController = new AbortController()
  const runtime = definition.setup({
    ownerDocument: doc,
    signal: runtimeController.signal,
    isDefaultBlock: false,
    t: (_key, fallback = '') => fallback,
  })
  const instanceController = new AbortController()
  const instance = runtime.create(data, {
    ownerDocument: doc,
    signal: instanceController.signal,
    createId: prefix => prefix + '-1',
    getData: () => { options.beforeRead?.(); return data },
    updateData() { options.onWrite?.() },
    commitDomMutation(operation) { operation() },
    requestSplit() {},
    requestExit() {},
    isReadOnly: () => options.readOnly !== false,
  })
  return {
    runtime,
    instance,
    element: instance.element,
    update(next) {
      data = next
      instance.update(next)
    },
  }
}

const revisionResult = (revision, yes, no) => ({
  revision, total: yes + no, options: [{ id: 'yes', votes: yes }, { id: 'no', votes: no }],
})

for (const [surface, open, prefix] of [['renderer', mounted, 'test'], ['editor', editorPoll, 'oe']]) {
  const percentages = poll => poll.element.querySelectorAll(`.${prefix}-poll__pct`).map(node => node.textContent)
  const destroy = poll => {
    if (poll.renderer) poll.renderer.destroy(poll.element)
    else { poll.instance.destroy(); poll.runtime.destroy() }
  }

  test(`${surface} Poll finishes loading after stale and duplicate subscription snapshots`, async t => {
    const poll = open({
      compareRevisions: (next, current) => Number(next) - Number(current),
      dataSource: {
        async load() { return revisionResult('3', 1, 3) },
        async vote() { return emptyResults() },
        subscribe({ onUpdate }) {
          onUpdate(revisionResult('1', 4, 0))
          onUpdate(revisionResult('2', 4, 0))
        },
      },
    }, { ...block.data, initialResults: revisionResult('2', 2, 2) })
    t.after(() => destroy(poll))
    await settle()
    assert.deepEqual(percentages(poll), ['25%', '75%'])
    assert.equal(poll.element.querySelector(`.${prefix}-poll__status`), null)
  })

  test(`${surface} Poll keeps a newer subscription snapshot when the initial load returns late`, async t => {
    let finishLoad, publish
    const poll = open({
      compareRevisions: (next, current) => Number(next) - Number(current),
      dataSource: {
        load() { return new Promise(resolve => { finishLoad = resolve }) },
        async vote() { return emptyResults() },
        subscribe({ onUpdate }) { publish = onUpdate },
      },
    }, { ...block.data, initialResults: revisionResult('2', 2, 2) })
    t.after(() => destroy(poll))
    await settle()
    publish(revisionResult('3', 1, 3))
    assert.deepEqual(percentages(poll), ['25%', '75%'])
    finishLoad(revisionResult(undefined, 4, 0))
    await settle()
    assert.deepEqual(percentages(poll), ['25%', '75%'])
  })

  test(`${surface} Poll keeps a newer snapshot published during revision comparison`, async t => {
    let publish
    const seed = revisionResult('1', 2, 2)
    const poll = open({
      compareRevisions(next, current) {
        if (next === '2') publish(revisionResult('3', 1, 3))
        return Number(next) - Number(current)
      },
      dataSource: {
        async load() { return seed },
        async vote() { return emptyResults() },
        subscribe({ onUpdate }) { publish = onUpdate },
      },
    }, { ...block.data, initialResults: seed })
    t.after(() => destroy(poll))
    await settle()

    publish(revisionResult('2', 4, 0))
    assert.deepEqual(percentages(poll), ['25%', '75%'])
  })
}

test('a replaced renderer Poll ballot cannot change selection or vote', async t => {
  let publish
  const votes = []
  const poll = mounted({ dataSource: {
    async load() { return { ...revisionResult('1', 2, 2), currentUserVote: ['yes'] } },
    async vote({ optionIds }) {
      votes.push(optionIds)
      return { ...revisionResult('3', 2, 2), currentUserVote: optionIds }
    },
    subscribe({ onUpdate }) { publish = onUpdate },
  } })
  t.after(() => poll.renderer.destroy(poll.element))
  await settle()
  const oldMarker = poll.element.querySelectorAll('.test-poll__marker')[1]
  const oldSubmit = poll.find('test-poll__submit')
  const oldMarkerClick = oldMarker.listeners.get('click'), oldSubmitClick = oldSubmit.listeners.get('click')

  publish({ ...revisionResult('2', 1, 3), currentUserVote: ['yes'] })
  assert.equal(oldMarker.listeners.has('click'), false); assert.equal(oldSubmit.listeners.has('click'), false)
  oldMarkerClick()
  oldSubmitClick()
  assert.deepEqual(votes, [])
  assert.deepEqual(poll.element.querySelectorAll('.test-poll__marker').map(option => option.getAttribute('aria-pressed')), ['true', 'false'])

  poll.element.querySelectorAll('.test-poll__marker')[1].listeners.get('click')()
  poll.find('test-poll__submit').listeners.get('click')()
  await settle()
  assert.deepEqual(votes, [['no']])
})

test('renderer Poll keeps a chosen option before submission and after a failed vote', async t => {
  let publish, finishVote, rejectVote
  const votes = [], voteSignals = [], errors = []
  const failure = new Error('Vote temporarily unavailable')
  const poll = mounted({
    onError(error) { errors.push(error) },
    compareRevisions: (next, current) => Number(next) - Number(current),
    dataSource: {
      async load() { return { ...revisionResult('1', 3, 1), currentUserVote: ['yes'] } },
      vote({ pollId, optionIds, revision, signal }) {
        votes.push({ pollId, optionIds, revision })
        voteSignals.push(signal)
        return new Promise((resolve, reject) => {
          finishVote = resolve
          rejectVote = reject
        })
      },
      subscribe({ onUpdate }) { publish = onUpdate },
    },
  })
  t.after(() => poll.renderer.destroy(poll.element))
  const markers = () => poll.element.querySelectorAll('.test-poll__marker')
  const selection = () => markers().map(option => option.getAttribute('aria-pressed'))
  const percentages = () => poll.element.querySelectorAll('.test-poll__pct').map(node => node.textContent)
  await settle()

  publish({ ...revisionResult('2', 2, 2), currentUserVote: ['no'] })
  assert.deepEqual(selection(), ['false', 'true'])
  markers()[0].listeners.get('click')()
  publish({ ...revisionResult('3', 1, 3), currentUserVote: ['no'] })
  assert.deepEqual(percentages(), ['25%', '75%'])
  assert.deepEqual(selection(), ['true', 'false'])

  poll.find('test-poll__submit').listeners.get('click')()
  assert.deepEqual(votes, [{ pollId: 'p', optionIds: ['yes'], revision: '3' }])
  assert.ok(voteSignals[0] instanceof AbortSignal && !voteSignals[0].aborted)
  const pendingSubmit = poll.find('test-poll__submit')
  assert.ok(pendingSubmit.disabled || pendingSubmit.getAttribute('aria-disabled') === 'true')
  pendingSubmit.listeners.get('click')()
  assert.equal(votes.length, 1, 'a pending vote must not submit another ballot')
  publish(revisionResult('4', 2, 6))
  assert.deepEqual(selection(), ['true', 'false'])
  rejectVote(failure)
  await settle()
  assert.deepEqual(errors, [failure], 'the actual vote failure must reach the error observer')
  assert.equal(poll.find('test-poll__status')?.getAttribute('role'), 'alert')
  assert.equal(poll.find('test-poll__submit').getAttribute('aria-disabled'), null)
  publish({ ...revisionResult('5', 3, 6), currentUserVote: ['no'] })
  assert.deepEqual(selection(), ['true', 'false'])

  poll.find('test-poll__submit').listeners.get('click')()
  assert.deepEqual(votes, [
    { pollId: 'p', optionIds: ['yes'], revision: '3' },
    { pollId: 'p', optionIds: ['yes'], revision: '5' },
  ])
  finishVote({ ...revisionResult('6', 5, 5), currentUserVote: ['no'] })
  await settle()
  assert.deepEqual(percentages(), ['50%', '50%'])
  assert.deepEqual(selection(), ['false', 'true'])
  assert.equal(poll.find('test-poll__status'), null)
  assert.deepEqual(errors, [failure])

  publish({ ...revisionResult('7', 7, 3), currentUserVote: ['yes'] })
  assert.deepEqual(selection(), ['true', 'false'])
  markers()[1].listeners.get('click')()
  markers()[0].listeners.get('click')()
  publish({ ...revisionResult('8', 6, 4), currentUserVote: ['no'] })
  assert.deepEqual(selection(), ['false', 'true'])
})

test('editor Poll does not start deferred load after destruction', async () => {
  let loads = 0
  const f = editorPoll({ dataSource: {
    async load() { loads++; return emptyResults() }, async vote() { return emptyResults() },
  } })
  f.instance.destroy()
  await settle()
  assert.equal(loads, 0)
  f.runtime.destroy()
})

test('editor Poll releases ownership before reentrant subscription disposal', () => {
  let unsubscribes = 0
  let f
  f = editorPoll({ dataSource: {
    async load() { return emptyResults() }, async vote() { return emptyResults() },
    subscribe() { return () => { unsubscribes++; if (unsubscribes === 1) f.instance.destroy() } },
  } })
  f.instance.destroy()
  assert.equal(unsubscribes, 1)
  f.runtime.destroy()
})

test('editor Poll retires the subscription before its cleanup can publish to a different poll', async t => {
  const seed = revisionResult('2', 2, 2)
  const { pollId, ...withoutIdentity } = block.data
  let connectionSignal, disposals = 0
  const poll = editorPoll({
    compareRevisions: (next, current) => Number(next) - Number(current),
    dataSource: {
      async load() { return seed },
      async vote() { return emptyResults() },
      subscribe({ signal, onUpdate }) {
        connectionSignal = signal
        return () => {
          disposals++
          onUpdate(revisionResult('3', 4, 0))
        }
      },
    },
  }, { ...block.data, initialResults: seed })
  t.after(() => { poll.instance.destroy(); poll.runtime.destroy() })
  await settle()
  poll.update({ ...withoutIdentity, initialResults: seed })

  assert.deepEqual(poll.element.querySelectorAll('.oe-poll__pct').map(node => node.textContent), ['50%', '50%'])
  assert.equal(connectionSignal.aborted, true)
  assert.equal(disposals, 1)
})

test('renderer Poll rejects asynchronous subscription acquisition and reports it', async () => {
  const errors = []
  const f = mounted({
    dataSource: {
      async load() { return emptyResults() },
      async vote() { return emptyResults() },
      subscribe() { return Promise.resolve(() => {}) },
    },
    onError(error) { errors.push(error) },
  })
  assert.equal(errors.length, 1, 'subscription must settle before the renderer proceeds')
  assert.match(String(errors[0]), /must complete synchronously/)
  f.renderer.destroy(f.element)
  await settle()
})

test('renderer Poll contains an asynchronous unsubscribe result', async () => {
  const errors = []
  const f = mounted({
    dataSource: {
      async load() { return emptyResults() },
      async vote() { return emptyResults() },
      subscribe() { return () => Promise.resolve() },
    },
    onError(error) { errors.push(error) },
  })
  f.renderer.destroy(f.element)
  assert.equal(errors.length, 1)
  assert.match(String(errors[0]), /must complete synchronously/)
  await settle()
})

test('editor Poll rejects an asynchronous subscription acquisition', async () => {
  const errors = []
  const f = editorPoll({
    dataSource: {
      async load() { return emptyResults() },
      async vote() { return emptyResults() },
      subscribe() { return Promise.resolve(() => {}) },
    },
    onError(error) { errors.push(error) },
  })
  assert.equal(errors.length, 1)
  assert.match(String(errors[0]), /must complete synchronously/)
  f.instance.destroy()
  f.runtime.destroy()
  await settle()
})

test('editor Poll observes invalid asynchronous unsubscribe completion', async () => {
  const errors = []
  const f = editorPoll({
    dataSource: {
      async load() { return emptyResults() },
      async vote() { return emptyResults() },
      subscribe() { return () => Promise.resolve() },
    },
    onError(error) { errors.push(error) },
  })
  f.instance.destroy()
  assert.equal(errors.length, 1)
  assert.match(String(errors[0]), /must complete synchronously/)
  f.runtime.destroy()
  await settle()
})

test('renderer Poll releases unsubscribe returned after reentrant destruction', () => {
  const doc = ownerDocument()
  const create = doc.createElement
  let wrapper = null
  doc.createElement = tag => {
    const element = create(tag)
    if (!wrapper) wrapper = element
    return element
  }
  let unsubscribes = 0
  let renderer
  renderer = createPollRenderer('test', {}, {
    dataSource: {
      async load() { return emptyResults() },
      async vote() { return emptyResults() },
      subscribe({ onError }) {
        onError(new Error('reentrant notification'))
        return () => { unsubscribes++ }
      },
    },
    onError() { renderer.destroy(wrapper) },
  })
  const element = renderer.render(block, text => ({ textContent: text }), { ownerDocument: doc })
  assert.equal(wrapper, element)
  renderer.destroy(element)
  assert.equal(unsubscribes, 1, 'late disposer must be released exactly once')
})

test('editor Poll disposes subscription returned after connection abort in subscribe', () => {
  const doc = ownerDocument()
  const instanceController = new AbortController()
  let unsubscribes = 0
  const definition = createPollPlugin({
    dataSource: {
      async load() { return emptyResults() },
      async vote() { return emptyResults() },
      subscribe() {
        instanceController.abort()
        return () => { unsubscribes++ }
      },
    },
  })
  const runtimeController = new AbortController()
  const runtime = definition.setup({
    ownerDocument: doc,
    signal: runtimeController.signal,
    isDefaultBlock: false,
    t: (_key, fallback = '') => fallback,
  })
  const data = {
    ...block.data,
    resultsMode: 'hidden',
    options: [{ id: 'yes', text: '' }, { id: 'no', text: '' }],
  }
  const instance = runtime.create(data, {
    ownerDocument: doc,
    signal: instanceController.signal,
    createId: prefix => prefix + '-new',
    getData: () => data,
    updateData() {},
    commitDomMutation(operation) { operation() },
    requestSplit() {},
    requestExit() {},
    isReadOnly: () => true,
  })
  assert.equal(unsubscribes, 1, 'returned disposer belongs to an already aborted session')
  instance.destroy()
  runtime.destroy()
  assert.equal(unsubscribes, 1, 'destroy cannot repeat the retired cleanup')
})

test('renderer Poll rejects async revision comparators instead of silently dropping results', async () => {
  let publish
  const errors = []
  const f = mounted({
    dataSource: {
      async load() { return { ...emptyResults(), revision: '1' } },
      async vote() { return emptyResults() },
      subscribe({ onUpdate }) { publish = onUpdate },
    },
    compareRevisions: () => Promise.resolve(1),
    onError(error) { errors.push(error) },
  })
  await settle()
  assert.doesNotThrow(() => publish({ ...emptyResults(), revision: '2' }))
  assert.equal(errors.length, 1)
  assert.match(String(errors[0]), /must complete synchronously/)
  f.renderer.destroy(f.element)
})

test('editor Poll contains later subscription callback failures from revision comparators', async () => {
  let publish
  const errors = []
  const f = editorPoll({
    dataSource: {
      async load() { return { ...emptyResults(), revision: '1' } },
      async vote() { return emptyResults() },
      subscribe({ onUpdate }) { publish = onUpdate },
    },
    compareRevisions: () => Promise.resolve(1),
    onError(error) { errors.push(error) },
  })
  await settle()
  assert.equal(typeof publish, 'function')
  assert.doesNotThrow(() => publish({ ...emptyResults(), revision: '2' }),
    'a failed comparator must not throw into an unrelated data source')
  assert.equal(errors.length, 1)
  assert.match(String(errors[0]), /must complete synchronously/)
  f.instance.destroy()
  f.runtime.destroy()
})

test('renderer Poll does not subscribe after inline rendering retires its initial output', async () => {
  const doc = ownerDocument()
  const create = doc.createElement
  let element
  doc.createElement = tag => {
    const node = create(tag)
    element ??= node
    return node
  }
  let subscriptions = 0
  let loads = 0
  const renderer = createPollRenderer('test', {}, {
    dataSource: {
      async load() { loads++; return emptyResults() },
      async vote() { return emptyResults() },
      subscribe() { subscriptions++ },
    },
  })
  renderer.render(block, value => {
    renderer.destroy(element)
    return { textContent: value }
  }, { ownerDocument: doc })
  await settle()
  assert.equal(subscriptions, 0, 'an output destroyed during initial labels cannot acquire a provider connection')
  assert.equal(loads, 0)
})

for (const retiredField of ['question', 'option']) {
  test(`renderer Poll stops a provider projection retired by its ${retiredField} renderer`, () => {
    const doc = ownerDocument()
    let publish
    let retire = false
    let element
    const successor = { textContent: 'Replacement output' }
    const renderer = createPollRenderer('test', {}, {
      dataSource: {
        load: () => new Promise(() => {}),
        async vote() { return emptyResults() },
        subscribe({ onUpdate }) { publish = onUpdate },
      },
    })
    element = renderer.render({ ...block, data: { ...block.data, question: 'Choose an answer' } }, value => {
      if (retire && value === (retiredField === 'question' ? 'Choose an answer' : 'Yes')) {
        retire = false
        renderer.destroy(element)
        element.replaceChildren(successor)
      }
      return { textContent: value }
    }, { ownerDocument: doc })

    retire = true
    assert.doesNotThrow(() => publish(emptyResults()))
    assert.equal(element.children.length, 1,
      'an inline renderer retired the output; the old result must not append question, options or controls')
    assert.equal(element.children[0], successor)
    renderer.destroy(element)
  })
}

test('renderer Poll keeps the newer provider projection when inline rendering publishes again', () => {
  const doc = ownerDocument()
  let publish
  let publishNewer = false
  const newer = { total: 4, options: [{ id: 'yes', votes: 1 }, { id: 'no', votes: 3 }] }
  const renderer = createPollRenderer('test', {}, {
    dataSource: {
      load: () => new Promise(() => {}),
      async vote() { return emptyResults() },
      subscribe({ onUpdate }) { publish = onUpdate },
    },
  })
  const element = renderer.render(block, value => {
    if (publishNewer && value === 'Yes') {
      publishNewer = false
      publish(newer)
    }
    return { textContent: value }
  }, { ownerDocument: doc })

  publishNewer = true
  publish({ total: 1, options: [{ id: 'yes', votes: 1 }, { id: 'no', votes: 0 }] })
  assert.equal(element.querySelectorAll('.test-poll__options').length, 1,
    'the superseded build must not append another list after the newer result')
  assert.deepEqual(element.querySelectorAll('.test-poll__pct').map(label => label.textContent), ['25%', '75%'])
  renderer.destroy(element)
})

for (const key of ['selectOption', 'emptyResults', 'voters', 'anonymousVoter', 'vote']) {
  for (const continuation of ['destroy', 'newer results']) {
    test(`renderer Poll stops ${key} locale projection after ${continuation}`, () => {
      const doc = ownerDocument()
      let publish
      let element
      let remainingReads = 0
      let callbacks = 0
      const successor = { textContent: 'Replacement output' }
      const newer = { total: 4, options: [{ id: 'yes', votes: 1 }, { id: 'no', votes: 3 }] }
      const locale = Object.defineProperty({}, `renderer.poll.${key}`, {
        get() {
          if (remainingReads > 0 && --remainingReads === 0) {
            callbacks++
            if (continuation === 'destroy') {
              renderer.destroy(element)
              element.replaceChildren(successor)
            } else publish(newer)
          }
          return key
        },
      })
      const renderer = createPollRenderer('test', locale, {
        dataSource: {
          load: () => new Promise(() => {}),
          async vote() { return emptyResults() },
          subscribe({ onUpdate }) { publish = onUpdate },
        },
      })
      element = renderer.render(block, value => ({ textContent: value }), { ownerDocument: doc })

      // Retire at the final option, so no later inline-parser guard can hide
      // an unguarded locale callback before the options are published.
      remainingReads = key === 'selectOption' ? block.data.options.length : 1
      const results = { ...emptyResults(), voters: [{ id: 'anonymous' }] }
      assert.doesNotThrow(() => publish(results))
      assert.equal(callbacks, 1, 'the locale callback was not exercised')
      if (continuation === 'destroy') {
        assert.equal(element.children.length, 1, 'retired locale projection changed the replacement DOM')
        assert.equal(element.children[0], successor)
      } else {
        assert.equal(element.querySelectorAll('.test-poll__options').length, 1)
        assert.deepEqual(element.querySelectorAll('.test-poll__pct').map(label => label.textContent), ['25%', '75%'])
        assert.equal(element.querySelectorAll('.test-poll__status').length, 0)
        assert.equal(element.querySelectorAll('.test-poll__voters').length, 0)
        assert.equal(element.querySelectorAll('.test-poll__submit').length, 1)
      }
      renderer.destroy(element)
    })
  }
}

for (const [surface, open, prefix] of [['renderer', mounted, 'test'], ['editor', editorPoll, 'oe']]) {
  for (const outcome of ['fulfilled', 'rejected']) {
    test(`${surface} Poll cancels a real pending load and subscription without publishing a late ${outcome} result`, async t => {
      let resolve, reject, subscription
      const loads = [], disposals = [], errors = []
      const loading = new Promise((yes, no) => { resolve = yes; reject = no })
      const poll = open({
        dataSource: {
          load(request) { loads.push(request); return loading },
          async vote() { return emptyResults() },
          subscribe(request) {
            subscription = request
            return () => disposals.push(request.pollId)
          },
        },
        onError(error) { errors.push(error) },
      }, { ...block.data, pollId: 'authored-survey', initialResults: revisionResult('1', 2, 2) })
      const destroy = () => {
        if (poll.renderer) poll.renderer.destroy(poll.element)
        else { poll.instance.destroy(); poll.runtime.destroy() }
      }
      t.after(destroy)
      await settle()
      assert.equal(loads.length, 1)
      assert.equal(loads[0].pollId, 'authored-survey')
      assert.equal(subscription.pollId, 'authored-survey')
      assert.ok(loads[0].signal instanceof AbortSignal)
      assert.equal(loads[0].signal, subscription.signal, 'both operations belong to the same poll connection')
      assert.equal(subscription.signal.aborted, false)
      const status = poll.element.querySelector(`.${prefix}-poll__status`)
      assert.equal(status?.getAttribute('role'), 'status', 'the pending load must have a visible loading state')
      assert.match(status.textContent, /^Loading/)
      destroy()
      const retiredChildren = [...poll.element.children]
      assert.equal(loads[0].signal.aborted, true, 'the provider was not notified of destruction')
      assert.deepEqual(disposals, ['authored-survey'])
      subscription.onUpdate(revisionResult('3', 4, 0))
      subscription.onError(new Error('Retired subscription error'))
      if (outcome === 'fulfilled') resolve(revisionResult('4', 0, 4))
      else reject(new Error('Retired load error'))
      await settle()
      assert.deepEqual(poll.element.children, retiredChildren, 'a retired request changed the output')
      assert.ok(poll.element.children.every((node, index) => node === retiredChildren[index]))
      assert.deepEqual(errors, [], 'a retired provider notified the live application')
      destroy()
      assert.deepEqual(disposals, ['authored-survey'])
    })
  }
}

for (const outcome of ['fulfilled', 'rejected']) {
  test(`renderer Poll cancels an actual in-flight vote and ignores its late ${outcome} result`, async t => {
    let resolve, reject
    const pending = new Promise((yes, no) => { resolve = yes; reject = no })
    const votes = [], errors = []
    const poll = mounted({ dataSource: {
      async load() { return { ...revisionResult('current', 3, 1), currentUserVote: ['yes'] } },
      vote(request) { votes.push(request); return pending },
    }, onError(error) { errors.push(error) } })
    t.after(() => poll.renderer.destroy(poll.element))
    await settle()
    poll.element.querySelectorAll('.test-poll__marker')[1].listeners.get('click')()
    poll.find('test-poll__submit').listeners.get('click')()
    assert.equal(votes.length, 1)
    const { signal, ...request } = votes[0]
    assert.deepEqual(request, { pollId: 'p', optionIds: ['no'], revision: 'current' })
    assert.ok(signal instanceof AbortSignal && !signal.aborted)
    poll.renderer.destroy(poll.element)
    assert.equal(signal.aborted, true)
    const children = [...poll.element.children]
    if (outcome === 'fulfilled') resolve({ ...revisionResult('newer', 0, 4), currentUserVote: ['no'] })
    else reject(new Error('Retired vote failed'))
    await settle()
    assert.ok(poll.element.children.length === children.length && poll.element.children.every((node, index) => node === children[index]))
    assert.deepEqual(errors, [])
  })
}

// Exercise the real async factory and the mounted renderer together. Counting
// reads of config getters alone cannot prove that the captured values are used.
for (const [label, create] of [
  ['single renderer', (locale, config) => createRendererAsync('poll', 'async-poll', locale, config)],
  ['renderer map', async (locale, config) => (await createDefaultRenderersAsync('async-poll', locale, ['poll'], { poll: config })).get('poll')],
]) {
  test(`${label} applies the captured locale and original Poll provider to live results`, async t => {
    const calls = [], errors = [], retiredCalls = []
    let publish, unsubscribes = 0
    const adapter = {
      session: 'before',
      async load(request) {
        calls.push({ operation: 'load', receiver: this, session: this.session, request })
        return { ...revisionResult('10', 3, 1), currentUserVote: ['yes'] }
      },
      async vote(request) {
        calls.push({ operation: 'vote', receiver: this, session: this.session, request })
        return { ...revisionResult('11', 3, 3), currentUserVote: ['no'] }
      },
      subscribe(request) {
        calls.push({ operation: 'subscribe', receiver: this, session: this.session, request })
        publish = request.onUpdate
        return () => { unsubscribes++ }
      },
    }
    const locale = { 'renderer.poll.vote': 'Cast captured ballot', 'renderer.poll.loading': 'Captured loading label' }
    const config = { dataSource: adapter, onError: error => errors.push(error) }
    const pending = create(locale, config)
    // The adapter's own state remains live, but replacing the source or its
    // methods and locale entries must not replace the admitted configuration.
    adapter.session = 'after'
    const retired = () => { retiredCalls.push('unexpected provider'); throw new Error('Replaced provider invoked') }
    adapter.load = adapter.vote = adapter.subscribe = retired
    config.dataSource = { load: retired, vote: retired, subscribe: retired }
    locale['renderer.poll.vote'] = 'Replacement vote label'
    locale['renderer.poll.loading'] = 'Replacement loading label'

    const renderer = await pending
    const doc = ownerDocument()
    const element = renderer.render({ ...block, dataVersion: 1, data: { ...block.data, question: 'Choose an option' } },
      value => ({ textContent: value }), { ownerDocument: doc })
    t.after(() => renderer.destroy(element))
    const find = name => element.querySelector('.async-poll-poll__' + name)
    const markers = () => element.querySelectorAll('.async-poll-poll__marker')
    const percentages = () => element.querySelectorAll('.async-poll-poll__pct').map(node => node.textContent)
    assert.equal(find('status')?.textContent, 'Captured loading label')
    await settle()
    assert.equal(find('submit')?.textContent, 'Cast captured ballot')
    assert.deepEqual(percentages(), ['75%', '25%'])
    assert.equal(find('status'), null)
    assert.equal(calls.filter(call => call.operation === 'load').length, 1)
    assert.equal(calls.filter(call => call.operation === 'subscribe').length, 1)
    const signal = calls.find(call => call.operation === 'load').request.signal
    assert.ok(signal instanceof AbortSignal && !signal.aborted)

    markers()[1].listeners.get('click')()
    find('submit').listeners.get('click')()
    await settle()
    assert.deepEqual(percentages(), ['50%', '50%'])
    assert.deepEqual(markers().map(marker => marker.getAttribute('aria-pressed')), ['false', 'true'])
    const votes = calls.filter(call => call.operation === 'vote')
    assert.equal(votes.length, 1)
    assert.deepEqual(votes[0].request, { pollId: 'p', optionIds: ['no'], revision: '10', signal })
    assert.equal(calls.length, 3)
    for (const call of calls) {
      assert.equal(call.receiver, adapter)
      assert.equal(call.session, 'after')
      assert.equal(call.request.pollId, 'p')
      assert.equal(call.request.signal, signal)
    }
    assert.equal(typeof publish, 'function')
    publish(revisionResult('12', 1, 3))
    assert.deepEqual(percentages(), ['25%', '75%'])
    assert.deepEqual(retiredCalls, [])
    assert.deepEqual(errors, [])
    renderer.destroy(element)
    renderer.destroy(element)
    assert.equal(signal.aborted, true)
    assert.equal(unsubscribes, 1)
  })
}


// Exercise the shared provider contract on both mounted surfaces. Newer
// snapshots can arrive synchronously from a provider getter or comparator.
for (const [surface, open, prefix] of [['renderer', mounted, 'test'], ['editor', editorPoll, 'oe']]) {
  const close = poll => {
    if (poll.renderer) poll.renderer.destroy(poll.element)
    else { poll.instance.destroy(); poll.runtime.destroy() }
  }
  const percentages = poll => poll.element.querySelectorAll('.' + prefix + '-poll__pct').map(node => node.textContent)
  const status = poll => poll.element.querySelector('.' + prefix + '-poll__status')
  const baseline = () => ({ ...block.data, initialResults: revisionResult('1', 2, 2) })

  test(surface + ' Poll does not compare a snapshot superseded during provider capture', async t => {
    let publish
    const comparisons = [], errors = []
    const poll = open({
      dataSource: {
        async load() { return revisionResult('1', 2, 2) },
        async vote() { return emptyResults() },
        subscribe({ onUpdate }) { publish = onUpdate },
      },
      compareRevisions(next, current) {
        comparisons.push([next, current])
        return Number(next) - Number(current)
      },
      onError: error => errors.push(error),
    }, baseline())
    t.after(() => close(poll))
    await settle()
    assert.deepEqual(percentages(poll), ['50%', '50%'])
    assert.deepEqual(comparisons, [])
    let reads = 0
    publish({ ...revisionResult('2', 4, 0), get total() {
      reads++
      publish(revisionResult('3', 1, 3))
      return 4
    } })
    assert.equal(reads, 1)
    assert.deepEqual(percentages(poll), ['25%', '75%'])
    assert.deepEqual(comparisons, [['3', '1']], 'a superseded result must not invoke the revision comparator')
    assert.deepEqual(errors, [])
    publish(revisionResult('4', 3, 1))
    assert.deepEqual(percentages(poll), ['75%', '25%'])
    assert.deepEqual(comparisons, [['3', '1'], ['4', '3']])
  })

  for (const boundary of ['normalization', 'comparison']) {
    test(surface + ' Poll ignores a superseded ' + boundary + ' failure and keeps the accepted result', async t => {
      let publish
      const errors = []
      const failure = new Error('Retired provider result')
      const poll = open({
        dataSource: {
          async load() { return revisionResult('1', 2, 2) },
          async vote() { return emptyResults() },
          subscribe({ onUpdate }) { publish = onUpdate },
        },
        compareRevisions(next, current) {
          if (boundary === 'comparison' && next === '2') {
            publish(revisionResult('3', 1, 3))
            throw failure
          }
          return Number(next) - Number(current)
        },
        onError: error => errors.push(error),
      }, baseline())
      t.after(() => close(poll))
      await settle()
      const old = revisionResult('2', 4, 0)
      if (boundary === 'normalization') Object.defineProperty(old, 'total', {
        get() { publish(revisionResult('3', 1, 3)); throw failure },
      })
      assert.doesNotThrow(() => publish(old))
      assert.deepEqual(percentages(poll), ['25%', '75%'])
      assert.deepEqual(errors, [], 'an obsolete failure must not mark the newer result failed')
      assert.equal(status(poll), null)
      publish(revisionResult('4', 3, 1))
      assert.deepEqual(percentages(poll), ['75%', '25%'])
      assert.deepEqual(errors, [])
    })
  }

  test(surface + ' Poll reports a current provider capture failure once and recovers', async t => {
    let publish
    const errors = [], failure = new Error('Current response could not be captured')
    const poll = open({
      dataSource: {
        async load() { return revisionResult('1', 2, 2) },
        async vote() { return emptyResults() },
        subscribe({ onUpdate }) { publish = onUpdate },
      },
      compareRevisions: (next, current) => Number(next) - Number(current),
      onError: error => errors.push(error),
    }, baseline())
    t.after(() => close(poll))
    await settle()
    assert.doesNotThrow(() => publish({ get total() { throw failure } }))
    assert.deepEqual(errors, [failure], 'preserve the actual failure rather than throwing into the provider')
    assert.deepEqual(percentages(poll), ['50%', '50%'])
    assert.equal(status(poll)?.getAttribute('role'), 'alert')
    publish(revisionResult('2', 1, 3))
    assert.deepEqual(percentages(poll), ['25%', '75%'])
    assert.equal(status(poll), null)
    assert.deepEqual(errors, [failure])
  })

  test(surface + ' Poll does not compare a result retired during capture', async t => {
    let subscription
    const comparisons = [], errors = []
    let releases = 0
    const poll = open({
      dataSource: {
        async load() { return revisionResult('1', 2, 2) },
        async vote() { return emptyResults() },
        subscribe(request) { subscription = request; return () => { releases++ } },
      },
      compareRevisions(next, current) {
        comparisons.push([next, current])
        return Number(next) - Number(current)
      },
      onError: error => errors.push(error),
    }, baseline())
    t.after(() => close(poll))
    await settle()
    const before = [...poll.element.children]
    let reads = 0
    subscription.onUpdate({ ...revisionResult('2', 4, 0), get total() {
      reads++
      close(poll)
      return 4
    } })
    assert.equal(reads, 1)
    assert.equal(subscription.signal.aborted, true)
    assert.equal(releases, 1)
    assert.deepEqual(comparisons, [])
    assert.deepEqual(errors, [])
    assert.equal(poll.element.children.length, before.length)
    assert.ok(before.every((node, index) => poll.element.children[index] === node))
    close(poll)
    assert.equal(releases, 1)
  })

  test(surface + ' Poll preserves a subscription accepted during the initial load capture', async t => {
    let finishLoad, publish
    const comparisons = [], errors = []
    const poll = open({
      dataSource: {
        load() { return new Promise(resolve => { finishLoad = resolve }) },
        async vote() { return emptyResults() },
        subscribe({ onUpdate }) { publish = onUpdate },
      },
      compareRevisions(next, current) {
        comparisons.push([next, current])
        return Number(next) - Number(current)
      },
      onError: error => errors.push(error),
    }, baseline())
    t.after(() => close(poll))
    await settle()
    assert.equal(typeof finishLoad, 'function')
    finishLoad({ ...revisionResult('2', 4, 0), get total() {
      publish(revisionResult('3', 1, 3))
      return 4
    } })
    await settle()
    assert.deepEqual(percentages(poll), ['25%', '75%'])
    assert.deepEqual(comparisons, [['3', '1']])
    assert.equal(status(poll), null)
    assert.deepEqual(errors, [])
  })
}


// Remote ballots are provider-owned runtime state, not document edits.
const voteSeed = () => ({ ...revisionResult('1', 3, 1), currentUserVote: ['yes'] })
const replacementResults = (revision, left, right, currentUserVote) => ({
  revision, total: left + right, options: [{ id: 'left', votes: left }, { id: 'right', votes: right }], currentUserVote,
})
const replacementPoll = () => ({
  ...block.data, pollId: 'replacement', options: [{ id: 'left', text: 'Left' }, { id: 'right', text: 'Right' }],
  initialResults: replacementResults('10', 2, 2, ['left']),
})

test('editor Poll never dispatches a ballot retired during its pre-submit canonical read', async t => {
  let beforeRead, poll
  const loads = [], subscriptions = [], votes = [], errors = [], writes = []
  poll = editorPoll({
    allowVoting: true,
    dataSource: {
      async load(request) {
        loads.push(request)
        return request.pollId === 'replacement' ? replacementPoll().initialResults : voteSeed()
      },
      vote(request) { return new Promise(resolve => votes.push({ ...request, resolve })) },
      subscribe(request) {
        const entry = { ...request, releases: 0 }; subscriptions.push(entry)
        return () => { entry.releases++ }
      },
    },
    compareRevisions: (next, current) => Number(next) - Number(current),
    onError: error => errors.push(error),
  }, { ...block.data, initialResults: voteSeed() }, {
    readOnly: false, onWrite: () => writes.push('unexpected document write'),
    beforeRead() { const callback = beforeRead; beforeRead = undefined; callback?.() },
  })
  t.after(() => { poll.instance.destroy(); poll.runtime.destroy() })
  const markers = () => poll.element.querySelectorAll('.oe-poll__option-marker')
  const submit = () => poll.element.querySelector('.oe-poll__submit')
  const selection = () => markers().filter(node => node.getAttribute('aria-pressed') === 'true').map(node => node.dataset.optionId)
  const percentages = () => poll.element.querySelectorAll('.oe-poll__pct').map(node => node.textContent)
  await settle()
  assert.equal(loads.length, 1)
  assert.deepEqual(percentages(), ['75%', '25%'])
  markers()[1].listeners.get('click')()
  assert.deepEqual(selection(), ['no'])
  beforeRead = () => poll.update(replacementPoll())
  submit().listeners.get('click')()
  await settle()
  assert.equal(loads[0].signal.aborted, true)
  assert.equal(subscriptions[0].releases, 1)
  assert.deepEqual(loads.map(request => request.pollId), ['p', 'replacement'])
  assert.deepEqual(votes, [], 'an obsolete ballot reached the replacement poll provider')
  assert.deepEqual(selection(), ['left'])
  assert.deepEqual(percentages(), ['50%', '50%'])
  markers()[1].listeners.get('click')()
  submit().listeners.get('click')()
  assert.equal(votes.length, 1)
  assert.deepEqual({ pollId: votes[0].pollId, optionIds: votes[0].optionIds, revision: votes[0].revision },
    { pollId: 'replacement', optionIds: ['right'], revision: '10' })
  assert.equal(votes[0].signal.aborted, false)
  votes[0].resolve(replacementResults('11', 1, 3, ['right']))
  await settle()
  assert.deepEqual(percentages(), ['25%', '75%'])
  assert.deepEqual(selection(), ['right'])
  assert.deepEqual(errors, [])
  assert.deepEqual(writes, [])
})

for (const outcome of ['fulfilled', 'rejected']) {
  test('editor Poll keeps its successor ballot when a replaced poll vote is ' + outcome, async t => {
    const loads = [], subscriptions = [], votes = [], errors = [], writes = []
    const poll = editorPoll({
      allowVoting: true,
      dataSource: {
        async load(request) {
          loads.push(request)
          return request.pollId === 'replacement' ? replacementPoll().initialResults : voteSeed()
        },
        vote(request) { return new Promise((resolve, reject) => votes.push({ ...request, resolve, reject })) },
        subscribe(request) {
          const entry = { ...request, releases: 0 }; subscriptions.push(entry)
          return () => { entry.releases++ }
        },
      },
      compareRevisions: (next, current) => Number(next) - Number(current),
      onError: error => errors.push(error),
    }, { ...block.data, initialResults: voteSeed() }, {
      readOnly: false, onWrite: () => writes.push('unexpected document write'),
    })
    t.after(() => { poll.instance.destroy(); poll.runtime.destroy() })
    const markers = () => poll.element.querySelectorAll('.oe-poll__option-marker')
    const submit = () => poll.element.querySelector('.oe-poll__submit')
    const selection = () => markers().filter(node => node.getAttribute('aria-pressed') === 'true').map(node => node.dataset.optionId)
    const percentages = () => poll.element.querySelectorAll('.oe-poll__pct').map(node => node.textContent)
    await settle()
    markers()[1].listeners.get('click')()
    submit().listeners.get('click')()
    assert.equal(votes.length, 1)
    assert.deepEqual(votes[0].optionIds, ['no'])
    assert.equal(votes[0].signal.aborted, false)
    poll.update(replacementPoll())
    await settle()
    assert.equal(votes[0].signal.aborted, true)
    assert.equal(loads[0].signal.aborted, true)
    assert.equal(subscriptions[0].releases, 1)
    markers()[1].listeners.get('click')()
    submit().listeners.get('click')()
    assert.equal(votes.length, 2)
    assert.deepEqual(votes[1].optionIds, ['right'])
    assert.equal(votes[1].pollId, 'replacement')
    assert.equal(votes[1].signal.aborted, false)
    let reads = 0
    if (outcome === 'fulfilled') votes[0].resolve({ get revision() { reads++; return '100' } })
    else votes[0].reject(new Error('Retired vote failure'))
    await settle()
    assert.equal(reads, 0)
    assert.equal(votes[1].signal.aborted, false)
    assert.equal(submit().disabled, true, 'retired vote released the successor submission')
    assert.deepEqual(selection(), ['right'])
    assert.deepEqual(percentages(), ['50%', '50%'])
    assert.deepEqual(errors, [])
    votes[1].resolve(replacementResults('11', 3, 1, ['right']))
    await settle()
    assert.equal(submit().disabled, false)
    assert.deepEqual(percentages(), ['75%', '25%'])
    assert.deepEqual(selection(), ['right'])
    assert.deepEqual(errors, [])
    assert.deepEqual(writes, [])
  })
}

for (const surface of ['editor', 'renderer']) {
  const prefix = surface === 'editor' ? 'oe' : 'test'
  const open = (config, data, writes) => surface === 'editor'
    ? editorPoll({ ...config, allowVoting: true }, data, { readOnly: false, onWrite: () => writes.push('unexpected document write') })
    : mounted(config, data)
  const close = poll => {
    if (poll.renderer) poll.renderer.destroy(poll.element)
    else { poll.instance.destroy(); poll.runtime.destroy() }
  }
  const controls = poll => {
    const find = suffix => poll.element.querySelector('.' + prefix + '-poll__' + suffix)
    const markers = () => poll.element.querySelectorAll('.' + prefix + '-poll__' + (surface === 'editor' ? 'option-marker' : 'marker'))
    return {
      submit: () => find('submit'), status: () => find('status'),
      choose: index => markers()[index].listeners.get('click')(),
      selection: () => markers().map(node => node.getAttribute('aria-pressed')),
      percentages: () => poll.element.querySelectorAll('.' + prefix + '-poll__pct').map(node => node.textContent),
    }
  }

  test(surface + ' Poll keeps afterVote results hidden until a vote response is successfully captured', async t => {
    const votes = [], errors = [], writes = []
    const failure = new Error('Current vote response is unreadable')
    const seed = revisionResult('1', 3, 1)
    const poll = open({
      dataSource: {
        async load() { return seed },
        vote(request) { return new Promise(resolve => votes.push({ ...request, resolve })) },
      },
      compareRevisions: (next, current) => Number(next) - Number(current),
      onError: error => errors.push(error),
    }, { ...block.data, resultsMode: 'afterVote', initialResults: seed }, writes)
    t.after(() => close(poll))
    const view = controls(poll)
    await settle()
    assert.deepEqual(view.percentages(), [])
    view.choose(1)
    assert.deepEqual(view.selection(), ['false', 'true'])
    view.submit().listeners.get('click')()
    assert.equal(votes.length, 1)
    assert.equal(votes[0].signal.aborted, false)
    votes[0].resolve({ get total() { throw failure } })
    await settle()
    assert.deepEqual(errors, [failure])
    assert.equal(view.status()?.getAttribute('role'), 'alert')
    assert.deepEqual(view.percentages(), [], 'failed result capture revealed unconfirmed results')
    assert.deepEqual(view.selection(), ['false', 'true'])
    view.submit().listeners.get('click')()
    assert.equal(votes.length, 2)
    assert.deepEqual(votes.map(vote => ({ pollId: vote.pollId, optionIds: vote.optionIds, revision: vote.revision })), [
      { pollId: 'p', optionIds: ['no'], revision: '1' },
      { pollId: 'p', optionIds: ['no'], revision: '1' },
    ])
    votes[1].resolve({ ...revisionResult('2', 1, 3), currentUserVote: ['no'] })
    await settle()
    assert.deepEqual(view.percentages(), ['25%', '75%'])
    assert.deepEqual(view.selection(), ['false', 'true'])
    assert.equal(view.status(), null)
    assert.deepEqual(errors, [failure])
    assert.deepEqual(writes, [])
  })

  test(surface + ' Poll keeps a newer subscription result when an older ballot response arrives', async t => {
    let publish
    const votes = [], errors = [], writes = []
    const poll = open({
      dataSource: {
        async load() { return voteSeed() },
        vote(request) { return new Promise(resolve => votes.push({ ...request, resolve })) },
        subscribe({ onUpdate }) { publish = onUpdate },
      },
      compareRevisions: (next, current) => Number(next) - Number(current),
      onError: error => errors.push(error),
    }, { ...block.data, initialResults: voteSeed() }, writes)
    t.after(() => close(poll))
    const view = controls(poll)
    await settle()
    view.choose(1)
    view.submit().listeners.get('click')()
    assert.equal(votes.length, 1)
    assert.equal(votes[0].revision, '1')
    assert.deepEqual(votes[0].optionIds, ['no'])
    publish({ ...revisionResult('3', 1, 3), currentUserVote: ['yes'] })
    assert.deepEqual(view.percentages(), ['25%', '75%'])
    assert.deepEqual(view.selection(), ['true', 'false'])
    votes[0].resolve({ ...revisionResult('2', 4, 0), currentUserVote: ['no'] })
    await settle()
    assert.deepEqual(view.percentages(), ['25%', '75%'])
    assert.deepEqual(view.selection(), ['true', 'false'])
    assert.equal(view.status(), null)
    view.choose(1)
    view.submit().listeners.get('click')()
    assert.equal(votes.length, 2)
    assert.equal(votes[1].revision, '3')
    assert.deepEqual(votes[1].optionIds, ['no'])
    votes[1].resolve({ ...revisionResult('4', 2, 2), currentUserVote: ['no'] })
    await settle()
    assert.deepEqual(view.percentages(), ['50%', '50%'])
    assert.deepEqual(view.selection(), ['false', 'true'])
    assert.deepEqual(errors, [])
    assert.deepEqual(writes, [])
  })
}


// Initial loading and a subscription share the same result authority on both
// surfaces. An accepted snapshot retires a load that has not started yet;
// an equal or older revision must leave the legitimate initial load eligible.
for (const [surface, open, prefix] of [['renderer', mounted, 'test'], ['editor', editorPoll, 'oe']]) {
  for (const delivery of ['inside subscribe', 'before load microtask', 'equal revision', 'older revision']) {
    test(surface + ' Poll initial load admission after ' + delivery, async t => {
      const loads = [], subscriptions = [], errors = [], comparisons = []
      const seed = revisionResult('2', 2, 2)
      const poll = open({
        dataSource: {
          async load(request) { loads.push(request); return revisionResult('4', 3, 1) },
          async vote() { return emptyResults() },
          subscribe(request) {
            const subscription = { ...request, releases: 0 }
            subscriptions.push(subscription)
            if (delivery !== 'before load microtask') {
              request.onUpdate(revisionResult(delivery === 'equal revision' ? '2'
                : delivery === 'older revision' ? '1' : '3', 1, 3))
            }
            return () => { subscription.releases++ }
          },
        },
        compareRevisions(next, current) {
          comparisons.push([next, current])
          return Number(next) - Number(current)
        },
        onError: error => errors.push(error),
      }, { ...block.data, initialResults: seed })
      const destroy = () => {
        if (poll.renderer) poll.renderer.destroy(poll.element)
        else { poll.instance.destroy(); poll.runtime.destroy() }
      }
      t.after(destroy)
      assert.equal(subscriptions.length, 1)
      if (delivery === 'before load microtask') subscriptions[0].onUpdate(revisionResult('3', 1, 3))
      await settle()
      const superseded = delivery === 'inside subscribe' || delivery === 'before load microtask'
      assert.equal(loads.length, superseded ? 0 : 1,
        'only an accepted subscription can retire the deferred initial load')
      if (!superseded) {
        assert.equal(loads[0].pollId, 'p')
        assert.equal(loads[0].signal, subscriptions[0].signal)
      }
      const percentages = () => poll.element.querySelectorAll('.' + prefix + '-poll__pct').map(node => node.textContent)
      assert.deepEqual(percentages(), superseded ? ['25%', '75%'] : ['75%', '25%'])
      assert.equal(poll.element.querySelector('.' + prefix + '-poll__status'), null)
      assert.deepEqual(comparisons, superseded ? [['3', '2']]
        : delivery === 'equal revision' ? [['4', '2']] : [['1', '2'], ['4', '2']])
      assert.equal(subscriptions[0].signal.aborted, false)
      subscriptions[0].onUpdate(revisionResult('5', 2, 6))
      assert.deepEqual(percentages(), ['25%', '75%'])
      assert.deepEqual(errors, [])
      destroy()
      destroy()
      assert.equal(subscriptions[0].signal.aborted, true)
      assert.equal(subscriptions[0].releases, 1)
    })
  }
}

test('renderer Poll ignores a subscribe failure after its error observer retires the output', async () => {
  const doc = ownerDocument(), errors = []
  const initialFailure = new Error('Current connection error')
  const retiredFailure = new Error('Retired subscription failed')
  const successor = { textContent: 'Replacement output' }
  const create = doc.createElement
  let wrapper, request, loads = 0
  doc.createElement = tag => {
    const node = create(tag)
    wrapper ??= node
    return node
  }
  const renderer = createPollRenderer('test', {}, {
    dataSource: {
      async load() { loads++; return emptyResults() },
      async vote() { return emptyResults() },
      subscribe(value) {
        request = value
        value.onError(initialFailure)
        throw retiredFailure
      },
    },
    onError(error) {
      errors.push(error)
      if (errors.length === 1) {
        renderer.destroy(wrapper)
        wrapper.replaceChildren(successor)
      }
    },
  })
  const element = renderer.render(block, text => ({ textContent: text }), { ownerDocument: doc })
  try {
    await settle()
    assert.equal(element, wrapper)
    assert.ok(request)
    assert.equal(request.signal.aborted, true)
    assert.deepEqual(errors, [initialFailure], 'a retired subscription cannot report a second failure')
    assert.equal(loads, 0)
    assert.equal(wrapper.children.length, 1)
    assert.equal(wrapper.children[0], successor)
    request.onError(new Error('Late notification'))
    assert.deepEqual(errors, [initialFailure])
    assert.equal(wrapper.children[0], successor)
  } finally { renderer.destroy(element) }
})

test('renderer Poll reports an active synchronous subscription failure and continues loading', async t => {
  const errors = [], loads = []
  const failure = new Error('Current subscription acquisition failed')
  const poll = mounted({
    dataSource: {
      async load(request) { loads.push(request); return revisionResult('3', 1, 3) },
      async vote() { return emptyResults() },
      subscribe() { throw failure },
    },
    onError: error => errors.push(error),
  }, { ...block.data, initialResults: revisionResult('2', 2, 2) })
  t.after(() => poll.renderer.destroy(poll.element))
  assert.deepEqual(errors, [failure])
  await settle()
  assert.equal(loads.length, 1)
  assert.equal(loads[0].signal.aborted, false)
  assert.deepEqual(poll.element.querySelectorAll('.test-poll__pct').map(node => node.textContent), ['25%', '75%'])
  assert.equal(poll.find('test-poll__status'), null)
  assert.deepEqual(errors, [failure])
})

test('failed initial Poll rendering retires provisional controls without affecting another output', () => {
  const doc = ownerDocument(), created = []
  const create = doc.createElement
  doc.createElement = tag => {
    const element = create(tag)
    created.push(element)
    return element
  }
  const renderer = createPollRenderer('test', {})
  const parse = value => ({ textContent: value })
  const live = renderer.render(block, parse, { ownerDocument: doc })
  const start = created.length
  const failure = new Error('option renderer failed')
  let reads = 0, failOnce = true
  const parseFailing = value => {
    reads++
    if (failOnce && value === 'No') { failOnce = false; throw failure }
    return parse(value)
  }
  let recovered
  try {
    assert.throws(() => renderer.render(block, parseFailing, { ownerDocument: doc }), error => error === failure)
    const failed = created.slice(start)
    const provisional = failed[0]
    const buttons = failed.filter(node => node.className?.split(' ').includes('test-poll__marker'))
    assert.equal(buttons.length, 2)
    const before = [...provisional.children], beforeReads = reads
    for (const button of buttons) button.listeners.get('click')?.()
    assert.equal(reads, beforeReads, 'a retired option restarted rendering')
    assert.deepEqual(provisional.children, before)
    live.querySelectorAll('.test-poll__marker')[1].listeners.get('click')()
    assert.deepEqual(live.querySelectorAll('.test-poll__marker').map(node => node.getAttribute('aria-pressed')), ['false', 'true'])
    recovered = renderer.render(block, parse, { ownerDocument: doc })
    assert.deepEqual(recovered.querySelectorAll('.test-poll__marker').map(node => node.getAttribute('aria-pressed')), ['true', 'false'])
  } finally {
    renderer.destroy(live)
    if (recovered) renderer.destroy(recovered)
  }
})

test('failed Poll connection rendering aborts the provisional provider and ignores its callbacks', async () => {
  const doc = ownerDocument(), connections = [], errors = [], loads = []
  const providerFailure = new Error('subscription failed')
  const renderFailure = new Error('error view failed')
  let failParse = false, parseReads = 0
  const renderer = createPollRenderer('test', {}, {
    dataSource: {
      async load(request) { loads.push(request); return revisionResult('1', 1, 1) },
      async vote() { return emptyResults() },
      subscribe(request) {
        const entry = { ...request, releases: 0 }
        connections.push(entry)
        if (connections.length === 2) {
          failParse = true
          throw providerFailure
        }
        return () => { entry.releases++ }
      },
    },
    onError: error => errors.push(error),
  })
  const render = () => renderer.render(block, value => {
    parseReads++
    if (failParse) throw renderFailure
    return { textContent: value }
  }, { ownerDocument: doc })
  const live = render()
  let recovered
  try {
    assert.throws(render, error => error === renderFailure)
    failParse = false
    const [active, retired] = connections
    assert.equal(retired.signal.aborted, true)
    assert.equal(active.signal.aborted, false)
    const beforeReads = parseReads
    retired.onUpdate(revisionResult('8', 4, 0))
    retired.onError(new Error('late provider error'))
    assert.equal(parseReads, beforeReads)
    assert.deepEqual(errors, [providerFailure])
    await settle()
    assert.deepEqual(loads.map(request => request.signal), [active.signal])
    active.onUpdate(revisionResult('2', 1, 3))
    assert.deepEqual(live.querySelectorAll('.test-poll__pct').map(node => node.textContent), ['25%', '75%'])
    recovered = render()
    assert.equal(connections[2].signal.aborted, false)
    await settle()
    assert.equal(loads.length, 2)
  } finally {
    failParse = false
    renderer.destroy(live)
    if (recovered) renderer.destroy(recovered)
  }
  assert.equal(connections[0].releases, 1)
  assert.equal(connections[2].releases, 1)
})

test('renderer Poll can retry after inline rendering fails before a vote reaches its provider', async () => {
  const doc = ownerDocument(), votes = [], errors = []
  const failure = new Error('Temporary inline rendering failure')
  let publish, signal, releases = 0, failOnce = false
  const renderer = createPollRenderer('test', {}, {
    dataSource: {
      async load() { return { ...revisionResult('1', 3, 1), currentUserVote: ['yes'] } },
      async vote(request) {
        votes.push(request)
        return { ...revisionResult('3', 1, 3), currentUserVote: request.optionIds }
      },
      subscribe(request) {
        publish = request.onUpdate
        signal = request.signal
        return () => { releases++ }
      },
    },
    onError: error => errors.push(error),
  })
  const output = renderer.render(block, value => {
    if (failOnce) { failOnce = false; throw failure }
    return { textContent: value }
  }, { ownerDocument: doc })
  const markers = () => output.querySelectorAll('.test-poll__marker')
  const selection = () => markers().map(marker => marker.getAttribute('aria-pressed'))
  const submit = () => output.querySelector('.test-poll__submit')
  try {
    await settle()
    markers()[1].listeners.get('click')()
    assert.deepEqual(selection(), ['false', 'true'])
    failOnce = true
    assert.throws(() => submit().listeners.get('click')(), error => error === failure)
    assert.equal(votes.length, 0)
    assert.equal(signal.aborted, false)

    publish({ ...revisionResult('2', 2, 2), currentUserVote: ['yes'] })
    assert.deepEqual(selection(), ['false', 'true'], 'the unsubmitted selection must survive')
    assert.equal(submit().disabled, false, 'a failed pre-submit projection must not lock voting')
    submit().listeners.get('click')()
    await settle()
    assert.equal(votes.length, 1)
    assert.equal(votes[0].pollId, 'p')
    assert.deepEqual(votes[0].optionIds, ['no'])
    assert.equal(votes[0].revision, '2')
    assert.equal(votes[0].signal, signal)
    assert.deepEqual(output.querySelectorAll('.test-poll__pct').map(node => node.textContent), ['25%', '75%'])
    assert.deepEqual(selection(), ['false', 'true'])
    assert.deepEqual(errors, [], 'an inline renderer exception is not a provider failure')
  } finally { renderer.destroy(output) }
  assert.equal(signal.aborted, true)
  assert.equal(releases, 1)
})

test('renderer Poll does not send a vote if pre-submit inline rendering destroys its output', async () => {
  const doc = ownerDocument(), votes = [], errors = []
  let output, retireOnParse = false, signal, releases = 0
  const replacement = { textContent: 'Replacement' }
  const renderer = createPollRenderer('test', {}, {
    dataSource: {
      async load() { return { ...revisionResult('1', 3, 1), currentUserVote: ['yes'] } },
      async vote(request) { votes.push(request); return emptyResults() },
      subscribe(request) {
        signal = request.signal
        return () => { releases++ }
      },
    },
    onError: error => errors.push(error),
  })
  output = renderer.render(block, value => {
    if (retireOnParse) {
      retireOnParse = false
      renderer.destroy(output)
      output.replaceChildren(replacement)
    }
    return { textContent: value }
  }, { ownerDocument: doc })
  try {
    await settle()
    output.querySelectorAll('.test-poll__marker')[1].listeners.get('click')()
    retireOnParse = true
    output.querySelector('.test-poll__submit').listeners.get('click')()
    await settle()
    assert.deepEqual(votes, [])
    assert.deepEqual(errors, [])
    assert.equal(signal.aborted, true)
    assert.equal(releases, 1)
    assert.deepEqual(output.children, [replacement])
  } finally { renderer.destroy(output) }
  assert.equal(releases, 1)
})

function subscriptionDocument() {
  const document = ownerDocument(), targets = new Map()
  const create = document.createElement
  document.createElement = tag => {
    const node = create(tag)
    if (tag === 'button') {
      const target = new EventTarget()
      targets.set(node, target)
      node.addEventListener = target.addEventListener.bind(target)
      node.removeEventListener = target.removeEventListener.bind(target)
    }
    return node
  }
  return {
    document, targets,
    listeners: node => getEventListeners(targets.get(node), 'click'),
    click: node => targets.get(node).dispatchEvent(new Event('click')),
  }
}

test('rebuilding and destroying Poll releases only its owned click subscriptions', () => {
  const f = subscriptionDocument()
  const renderer = createPollRenderer('test', {})
  const render = () => renderer.render(block, value => ({ textContent: value }), { ownerDocument: f.document })
  const first = render(), sibling = render()
  const buttons = output => [...output.querySelectorAll('.test-poll__marker'), output.querySelector('.test-poll__submit')]
  const selected = output => output.querySelectorAll('.test-poll__marker').map(node => node.getAttribute('aria-pressed'))
  const old = buttons(first), siblingControls = buttons(sibling)
  const outside = () => {}
  for (const control of old) f.targets.get(control).addEventListener('click', outside)
  const siblingSubscriptions = siblingControls.map(f.listeners)
  try {
    assert.ok(old.every(node => f.listeners(node).length > 1))
    f.click(old[1])
    assert.deepEqual(selected(first), ['false', 'true'])
    for (const node of old) assert.deepEqual(f.listeners(node), [outside])
    assert.deepEqual(siblingControls.map(f.listeners), siblingSubscriptions)
    const current = buttons(first)
    assert.ok(current.every(node => f.listeners(node).length > 0))
    assert.ok(current.every(node => !old.includes(node)))
    renderer.destroy(first)
    renderer.destroy(first)
    for (const node of current) assert.deepEqual(f.listeners(node), [])
    for (const node of old) assert.deepEqual(f.listeners(node), [outside])
    f.click(old[0])
    f.click(current[0])
    assert.deepEqual(selected(first), ['false', 'true'])
    f.click(siblingControls[1])
    assert.deepEqual(selected(sibling), ['false', 'true'])
  } finally { renderer.destroy(first); renderer.destroy(sibling) }
})

for (const failureStage of ['inline', 'registration']) {
  test(`failed Poll build (${failureStage}) releases subscriptions on all provisional controls`, () => {
    const f = subscriptionDocument(), failure = new Error('provisional build failed')
    const renderer = createPollRenderer('test', {})
    const parse = value => ({ textContent: value })
    const live = renderer.render(block, parse, { ownerDocument: f.document })
    const liveButtons = [...f.targets.keys()], liveSubscriptions = liveButtons.map(f.listeners)
    const create = f.document.createElement
    let provisionalCount = 0
    f.document.createElement = tag => {
      const node = create(tag)
      if (tag === 'button' && ++provisionalCount === 2 && failureStage === 'registration') {
        const add = node.addEventListener
        node.addEventListener = (...args) => { add(...args); throw failure }
      }
      return node
    }
    try {
      assert.throws(() => renderer.render(block, value => {
        if (failureStage === 'inline' && value === 'No') throw failure
        return parse(value)
      }, { ownerDocument: f.document }), error => error === failure)
      const provisional = [...f.targets.keys()].filter(node => !liveButtons.includes(node))
      assert.equal(provisional.length, 2)
      for (const node of provisional) assert.deepEqual(f.listeners(node), [])
      assert.deepEqual(liveButtons.map(f.listeners), liveSubscriptions)
      f.click(live.querySelectorAll('.test-poll__marker')[1])
      assert.deepEqual(live.querySelectorAll('.test-poll__marker').map(node => node.getAttribute('aria-pressed')), ['false', 'true'])
    } finally { renderer.destroy(live) }
  })
}

for (const reentrant of [false, true]) {
  test(`failed live Poll projection releases only its own controls (reentrant successor: ${reentrant})`, async () => {
    const f = subscriptionDocument(), failure = new Error('live projection failed')
    let publish, failOnce = false
    const renderer = createPollRenderer('test', {}, {
      dataSource: {
        async load() { return revisionResult('1', 2, 2) },
        async vote() { return emptyResults() },
        subscribe(request) { publish = request.onUpdate },
      },
    })
    const output = renderer.render(block, value => {
      if (failOnce && value === 'No') {
        failOnce = false
        if (reentrant) publish(revisionResult('3', 3, 1))
        throw failure
      }
      return { textContent: value }
    }, { ownerDocument: f.document })
    const current = () => [...output.querySelectorAll('.test-poll__marker'), output.querySelector('.test-poll__submit')].filter(Boolean)
    const percentages = () => output.querySelectorAll('.test-poll__pct').map(node => node.textContent)
    try {
      await settle()
      const old = current(), previous = new Set(f.targets.keys())
      failOnce = true
      assert.throws(() => publish(revisionResult('2', 1, 3)), error => error === failure)
      const live = new Set(current())
      const provisional = [...f.targets.keys()].filter(node => !previous.has(node) && !live.has(node))
      assert.equal(provisional.length, 2, 'both failed option controls must be examined')
      for (const node of provisional) assert.deepEqual(f.listeners(node), [])
      if (reentrant) {
        for (const node of old) assert.deepEqual(f.listeners(node), [])
        assert.deepEqual(percentages(), ['75%', '25%'])
        assert.equal(live.size, 3)
        assert.ok([...live].every(node => f.listeners(node).length > 0))
      } else {
        assert.deepEqual(current(), old)
        assert.ok(old.every(node => f.listeners(node).length > 0))
        assert.deepEqual(percentages(), ['50%', '50%'])
        publish(revisionResult('3', 3, 1))
        assert.deepEqual(percentages(), ['75%', '25%'])
        for (const node of old) assert.deepEqual(f.listeners(node), [])
      }
      f.click(current()[1])
      assert.deepEqual(output.querySelectorAll('.test-poll__marker').map(node => node.getAttribute('aria-pressed')), ['false', 'true'])
    } finally { renderer.destroy(output) }
    assert.ok([...f.targets.keys()].every(node => f.listeners(node).length === 0))
  })
}

test('failed subscription projection keeps the last published Poll view and does not submit an unseen revision', async () => {
  const doc = ownerDocument(), votes = []
  let publish, failOnce = false
  const failure = new Error('Failed to parse new view')
  const renderer = createPollRenderer('test', {}, {
    dataSource: {
      async load() { return { ...revisionResult('1', 3, 1), currentUserVote: ['yes'] } },
      async vote(request) {
        votes.push(request)
        return { ...revisionResult('3', 1, 3), currentUserVote: request.optionIds }
      },
      subscribe({ onUpdate }) { publish = onUpdate },
    },
  })
  const output = renderer.render(block, value => {
    if (failOnce && value === 'No') { failOnce = false; throw failure }
    return { textContent: value }
  }, { ownerDocument: doc })
  const submit = () => output.querySelector('.test-poll__submit')
  const percentages = () => output.querySelectorAll('.test-poll__pct').map(node => node.textContent)
  const selection = () => output.querySelectorAll('.test-poll__marker').map(node => node.getAttribute('aria-pressed'))
  try {
    await settle()
    const old = [...output.children], oldSubmit = submit()
    assert.deepEqual(percentages(), ['75%', '25%'])
    assert.deepEqual(selection(), ['true', 'false'])
    failOnce = true
    assert.throws(() => publish({ ...revisionResult('2', 2, 2), currentUserVote: ['no'] }), error => error === failure)
    assert.equal(output.children.length, old.length)
    for (const [index, node] of old.entries()) assert.equal(output.children[index], node)
    assert.deepEqual(percentages(), ['75%', '25%'])
    assert.deepEqual(selection(), ['true', 'false'])
    oldSubmit.listeners.get('click')()
    assert.deepEqual(votes, [])
    assert.deepEqual(percentages(), ['50%', '50%'])
    assert.deepEqual(selection(), ['false', 'true'])
    assert.equal(oldSubmit.listeners.has('click'), false)
    submit().listeners.get('click')()
    await settle()
    assert.equal(votes.length, 1)
    assert.equal(votes[0].revision, '2')
    assert.deepEqual(votes[0].optionIds, ['no'])
    assert.deepEqual(percentages(), ['25%', '75%'])
  } finally { renderer.destroy(output) }
})

test('failed pre-submit projection preserves the published ballot and permits direct retry', async () => {
  const doc = ownerDocument(), votes = []
  let failOnce = false
  const failure = new Error('Failed to prepare submitting view')
  const renderer = createPollRenderer('test', {}, {
    dataSource: {
      async load() { return { ...revisionResult('1', 3, 1), currentUserVote: ['yes'] } },
      async vote(request) {
        votes.push(request)
        return { ...revisionResult('2', 1, 3), currentUserVote: request.optionIds }
      },
    },
  })
  const output = renderer.render(block, value => {
    if (failOnce && value === 'No') { failOnce = false; throw failure }
    return { textContent: value }
  }, { ownerDocument: doc })
  try {
    await settle()
    output.querySelectorAll('.test-poll__marker')[1].listeners.get('click')()
    const old = [...output.children], submit = output.querySelector('.test-poll__submit')
    failOnce = true
    assert.throws(() => submit.listeners.get('click')(), error => error === failure)
    assert.equal(votes.length, 0)
    assert.equal(output.children.length, old.length)
    for (const [index, node] of old.entries()) assert.equal(output.children[index], node)
    assert.equal(submit.disabled, false)
    submit.listeners.get('click')()
    await settle()
    assert.equal(votes.length, 1)
    assert.deepEqual(votes[0].optionIds, ['no'])
    assert.equal(votes[0].revision, '1')
    assert.deepEqual(output.querySelectorAll('.test-poll__pct').map(node => node.textContent), ['25%', '75%'])
  } finally { renderer.destroy(output) }
})

for (const stage of ['before', 'partial', 'after', 'successor', 'recovery failure']) {
  test(`Poll DOM publication failure (${stage}) preserves only the appropriate view ownership`, async () => {
    const f = subscriptionDocument(), votes = []
    let publish
    const failure = new Error('DOM publication failed')
    const recoveryFailure = new Error('DOM recovery failed')
    const renderer = createPollRenderer('test', {}, {
      dataSource: {
        async load() { return { ...revisionResult('1', 3, 1), currentUserVote: ['yes'] } },
        async vote(request) {
          votes.push(request)
          return { ...revisionResult('4', 1, 3), currentUserVote: request.optionIds }
        },
        subscribe({ onUpdate }) { publish = onUpdate },
      },
    })
    const output = renderer.render(block, value => ({ textContent: value }), { ownerDocument: f.document })
    const controls = () => [...output.querySelectorAll('.test-poll__marker'), output.querySelector('.test-poll__submit')].filter(Boolean)
    const percentages = () => output.querySelectorAll('.test-poll__pct').map(node => node.textContent)
    const selection = () => output.querySelectorAll('.test-poll__marker').map(node => node.getAttribute('aria-pressed'))
    const replace = output.replaceChildren.bind(output)
    try {
      await settle()
      const old = [...output.children], oldControls = controls()
      const oldSubscriptions = oldControls.map(f.listeners)
      const created = new Set(f.targets.keys())
      let attempts = 0
      output.replaceChildren = (...nodes) => {
        attempts++
        if (attempts === 1) {
          if (stage === 'partial' || stage === 'recovery failure') replace(nodes[0])
          else if (stage === 'after' || stage === 'successor') replace(...nodes)
          if (stage === 'successor') publish({ ...revisionResult('3', 1, 3), currentUserVote: ['no'] })
          throw failure
        }
        if (stage === 'recovery failure' && attempts === 2) throw recoveryFailure
        replace(...nodes)
      }
      const next = { ...revisionResult('2', 2, 2), currentUserVote: ['no'] }
      assert.throws(() => publish(next), error => stage === 'recovery failure'
        ? error instanceof AggregateError && error.errors[0] === failure && error.errors[1] === recoveryFailure
        : error === failure)
      output.replaceChildren = replace
      const visible = new Set(controls())
      const discarded = [...f.targets.keys()].filter(node => !created.has(node) && !visible.has(node))
      for (const node of discarded) assert.deepEqual(f.listeners(node), [])
      assert.deepEqual(votes, [])

      if (stage === 'successor') {
        assert.deepEqual(percentages(), ['25%', '75%'])
        assert.deepEqual(selection(), ['false', 'true'])
        for (const node of oldControls) assert.deepEqual(f.listeners(node), [])
        assert.ok(controls().every(node => f.listeners(node).length > 0))
        f.click(controls().at(-1))
        await settle()
        assert.equal(votes.length, 1)
        assert.equal(votes[0].revision, '3')
        assert.deepEqual(votes[0].optionIds, ['no'])
      } else if (stage === 'recovery failure') {
        for (const node of f.targets.keys()) assert.deepEqual(f.listeners(node), [])
        publish({ ...revisionResult('3', 1, 3), currentUserVote: ['no'] })
        assert.deepEqual(percentages(), ['25%', '75%'])
        assert.ok(controls().every(node => f.listeners(node).length > 0))
      } else {
        assert.equal(output.children.length, old.length)
        for (const [index, node] of old.entries()) assert.equal(output.children[index], node)
        assert.deepEqual(oldControls.map(f.listeners), oldSubscriptions)
        assert.deepEqual(percentages(), ['75%', '25%'])
        assert.deepEqual(selection(), ['true', 'false'])
        f.click(oldControls.at(-1))
        assert.deepEqual(votes, [], 'a retained control cannot submit an undisplayed result')
        assert.deepEqual(percentages(), ['50%', '50%'])
        assert.deepEqual(selection(), ['false', 'true'])
        for (const node of oldControls) assert.deepEqual(f.listeners(node), [])
        f.click(controls().at(-1))
        await settle()
        assert.equal(votes.length, 1)
        assert.equal(votes[0].revision, '2')
        assert.deepEqual(votes[0].optionIds, ['no'])
      }
    } finally {
      output.replaceChildren = replace
      renderer.destroy(output)
    }
    assert.ok([...f.targets.keys()].every(node => f.listeners(node).length === 0))
  })
}

test('Poll does not dispatch a vote from a control inserted before its publication completes', async () => {
  const f = subscriptionDocument(), votes = []
  let publish
  const renderer = createPollRenderer('test', {}, {
    dataSource: {
      async load() { return { ...revisionResult('1', 3, 1), currentUserVote: ['yes'] } },
      async vote(request) { votes.push(request); return revisionResult('3', 1, 3) },
      subscribe({ onUpdate }) { publish = onUpdate },
    },
  })
  const output = renderer.render(block, value => ({ textContent: value }), { ownerDocument: f.document })
  const replace = output.replaceChildren.bind(output)
  try {
    await settle()
    let clicked = false
    output.replaceChildren = (...nodes) => {
      replace(...nodes)
      if (!clicked) {
        clicked = true
        f.click(output.querySelector('.test-poll__submit'))
      }
    }
    publish({ ...revisionResult('2', 2, 2), currentUserVote: ['no'] })
    assert.equal(clicked, true)
    assert.deepEqual(votes, [])
    output.replaceChildren = replace
    f.click(output.querySelector('.test-poll__submit'))
    await settle()
    assert.equal(votes.length, 1)
    assert.equal(votes[0].revision, '2')
    assert.deepEqual(votes[0].optionIds, ['no'])
  } finally { output.replaceChildren = replace; renderer.destroy(output) }
})

for (const operation of ['load', 'vote']) {
  for (const outcome of ['fulfilled', 'rejected']) {
    test(`renderer Poll contains a failed async ${operation} projection after a ${outcome} provider request`, async () => {
      const doc = ownerDocument(), errors = [], votes = []
      const providerFailure = new Error('Remote request failed')
      const projectionFailure = new Error('Inline projection failed')
      let finish, reject, publish, failProjection = false, failedParses = 0
      const pending = () => new Promise((resolve, refuse) => { finish = resolve; reject = refuse })
      const initial = { ...revisionResult('1', 3, 1), currentUserVote: ['yes'] }
      const renderer = createPollRenderer('test', {}, {
        dataSource: {
          load() { return operation === 'load' ? pending() : Promise.resolve(initial) },
          vote(request) {
            votes.push(request)
            return votes.length === 1 && operation === 'vote' ? pending()
              : Promise.resolve({ ...revisionResult('4', 1, 3), currentUserVote: request.optionIds })
          },
          subscribe(request) { publish = request.onUpdate },
        },
        onError(error) { errors.push(error) },
      })
      const output = renderer.render({ ...block, data: { ...block.data, initialResults: initial } }, value => {
        if (failProjection && value === 'No') { failedParses++; throw projectionFailure }
        return { textContent: value }
      }, { ownerDocument: doc })
      const submit = () => output.querySelector('.test-poll__submit')
      const selection = () => output.querySelectorAll('.test-poll__marker').map(node => node.getAttribute('aria-pressed'))
      const percentages = () => output.querySelectorAll('.test-poll__pct').map(node => node.textContent)
      try {
        await settle()
        if (operation === 'vote') {
          output.querySelectorAll('.test-poll__marker')[1].listeners.get('click')()
          submit().listeners.get('click')()
          assert.equal(votes.length, 1)
        }
        assert.equal(typeof finish, 'function')
        const old = [...output.children]
        failProjection = true
        if (outcome === 'fulfilled') finish({ ...revisionResult('2', 2, 2), currentUserVote: ['no'] })
        else reject(providerFailure)
        // The Node test runner must not observe an unhandled rejection.
        await settle()
        assert.deepEqual(errors, outcome === 'fulfilled' ? [projectionFailure] : [providerFailure, projectionFailure])
        assert.equal(failedParses, 1, 'a failed completion must not repeatedly rebuild the same view')
        assert.equal(output.children.length, old.length)
        for (const [index, node] of old.entries()) assert.equal(output.children[index], node)

        failProjection = false
        publish({ ...revisionResult('3', 1, 3), currentUserVote: ['no'] })
        assert.deepEqual(percentages(), ['25%', '75%'])
        assert.deepEqual(selection(), ['false', 'true'])
        assert.equal(submit().disabled, false)
        assert.equal(output.querySelector('.test-poll__status'), null)
        submit().listeners.get('click')()
        await settle()
        assert.equal(votes.length, operation === 'vote' ? 2 : 1)
        assert.equal(votes.at(-1).revision, '3')
        assert.deepEqual(votes.at(-1).optionIds, ['no'])
        assert.deepEqual(errors, outcome === 'fulfilled' ? [projectionFailure] : [providerFailure, projectionFailure])
      } finally {
        failProjection = false
        renderer.destroy(output)
      }
    })
  }
}

for (const operation of ['load', 'vote']) {
  for (const outcome of ['fulfilled', 'rejected']) {
    test(`renderer Poll recovers a failed ${operation} completion view without another provider notification (${outcome})`, async () => {
      const doc = ownerDocument(), errors = [], votes = []
      const providerFailure = new Error('Remote request failed')
      const projectionFailure = new Error('Inline projection failed')
      let finish, reject, failProjection = false
      const pending = () => new Promise((resolve, refuse) => { finish = resolve; reject = refuse })
      const initial = { ...revisionResult('1', 3, 1), currentUserVote: ['yes'] }
      const renderer = createPollRenderer('test', { 'renderer.poll.refresh': 'Refresh results display' }, {
        dataSource: {
          load() { return operation === 'load' ? pending() : Promise.resolve(initial) },
          vote(request) {
            votes.push(request)
            return votes.length === 1 && operation === 'vote' ? pending()
              : Promise.resolve({ ...revisionResult('4', 1, 3), currentUserVote: request.optionIds })
          },
        },
        onError(error) { errors.push(error) },
      })
      const output = renderer.render({ ...block, data: { ...block.data, initialResults: initial } }, value => {
        if (failProjection && value === 'No') throw projectionFailure
        return { textContent: value }
      }, { ownerDocument: doc })
      const submit = () => output.querySelector('.test-poll__submit')
      const selection = () => output.querySelectorAll('.test-poll__marker').map(node => node.getAttribute('aria-pressed'))
      const percentages = () => output.querySelectorAll('.test-poll__pct').map(node => node.textContent)
      // Like native button.click(), do not dispatch a click on a disabled button.
      const activate = node => { if (!node.disabled) node.listeners.get('click')?.() }
      try {
        await settle()
        if (operation === 'vote') {
          activate(output.querySelectorAll('.test-poll__marker')[1])
          activate(submit())
        }
        const previous = submit(), dispatched = votes.length
        assert.equal(previous.disabled, true)
        assert.equal(typeof finish, 'function')
        failProjection = true
        if (outcome === 'fulfilled') finish({ ...revisionResult('2', 2, 2), currentUserVote: ['no'] })
        else reject(providerFailure)
        await settle()
        const initialErrors = outcome === 'fulfilled' ? [projectionFailure] : [providerFailure, projectionFailure]
        assert.deepEqual(errors, initialErrors)
        assert.equal(submit(), previous)
        assert.equal(previous.disabled, false)
        assert.equal(previous.getAttribute('aria-disabled'), null)
        assert.equal(previous.textContent, 'Refresh results display')
        assert.equal(votes.length, dispatched)

        activate(previous)
        assert.equal(submit(), previous, 'a repeated projection failure retains the retry action')
        assert.equal(previous.disabled, false)
        assert.equal(votes.length, dispatched)
        assert.deepEqual(errors, [...initialErrors, projectionFailure], 'the explicit retry failure must be reported once')
        const reported = errors.length

        failProjection = false
        activate(previous)
        assert.equal(votes.length, dispatched, 'refresh must never submit a ballot')
        assert.ok(submit() !== previous)
        assert.equal(previous.listeners.has('click'), false)
        assert.equal(submit().textContent, 'Vote')
        assert.equal(submit().disabled, false)
        assert.deepEqual(percentages(), outcome === 'fulfilled' ? ['50%', '50%'] : ['75%', '25%'])
        const choice = outcome === 'fulfilled' || operation === 'vote' ? 'no' : 'yes'
        assert.deepEqual(selection(), choice === 'no' ? ['false', 'true'] : ['true', 'false'])
        assert.equal(errors.length, reported)

        activate(submit())
        await settle()
        assert.equal(votes.length, dispatched + 1)
        assert.equal(votes.at(-1).revision, outcome === 'fulfilled' ? '2' : '1')
        assert.deepEqual(votes.at(-1).optionIds, [choice])
        assert.equal(submit().textContent, 'Vote')
        assert.equal(submit().disabled, false)
      } finally { renderer.destroy(output) }
    })
  }
}

test('renderer Poll submits the selection and revision from the same displayed ballot when a subscription publishes during preparation', async () => {
  const doc = ownerDocument(), votes = [], errors = []
  let publish, advanceOnParse = false
  const renderer = createPollRenderer('test', {}, {
    compareRevisions: (next, current) => Number(next) - Number(current),
    dataSource: {
      async load() { return { ...revisionResult('1', 3, 1), currentUserVote: ['yes'] } },
      vote(request) {
        return new Promise(resolve => votes.push({ ...request, resolve }))
      },
      subscribe({ onUpdate }) { publish = onUpdate },
    },
    onError: error => errors.push(error),
  })
  const output = renderer.render(block, value => {
    if (advanceOnParse && value === 'No') {
      advanceOnParse = false
      publish({ ...revisionResult('2', 2, 2), currentUserVote: ['yes'] })
    }
    return { textContent: value }
  }, { ownerDocument: doc })
  const markers = () => output.querySelectorAll('.test-poll__marker')
  const submit = () => output.querySelector('.test-poll__submit')
  const percentages = () => output.querySelectorAll('.test-poll__pct').map(node => node.textContent)
  const selection = () => markers().map(node => node.getAttribute('aria-pressed'))
  try {
    await settle()
    assert.deepEqual(percentages(), ['75%', '25%'])
    markers()[1].listeners.get('click')()
    assert.deepEqual(selection(), ['false', 'true'])
    advanceOnParse = true
    submit().listeners.get('click')()
    assert.equal(advanceOnParse, false)
    assert.equal(votes.length, 1)
    assert.deepEqual({ pollId: votes[0].pollId, optionIds: votes[0].optionIds, revision: votes[0].revision },
      { pollId: 'p', optionIds: ['no'], revision: '1' })
    assert.deepEqual(percentages(), ['50%', '50%'])
    assert.equal(votes[0].signal.aborted, false)
    votes[0].resolve({ ...revisionResult('3', 1, 3), currentUserVote: ['no'] })
    await settle()
    assert.deepEqual(percentages(), ['25%', '75%'])
    assert.deepEqual(selection(), ['false', 'true'])
    assert.equal(submit().disabled, false)
    assert.deepEqual(errors, [])
  } finally { renderer.destroy(output) }
})

for (const stage of ['error observer', 'refresh label']) {
  for (const action of ['destroy', 'successor']) {
    test(`renderer Poll preserves ${action} during recovery from ${stage}`, async () => {
      const doc = ownerDocument(), errors = [], votes = []
      const failure = new Error('Completion view failed')
      const replacement = { textContent: 'Replacement owned by host' }
      let output, publish, finish, failProjection = false, activated = false
      const intervene = () => {
        if (activated) return
        activated = true
        failProjection = false
        if (action === 'destroy') {
          renderer.destroy(output)
          output.replaceChildren(replacement)
        } else publish({ ...revisionResult('3', 1, 3), currentUserVote: ['no'] })
      }
      const locale = {}
      Object.defineProperty(locale, 'renderer.poll.refresh', {
        get() {
          if (stage === 'refresh label') intervene()
          return 'Refresh only'
        },
      })
      const renderer = createPollRenderer('test', locale, {
        compareRevisions: (next, current) => Number(next) - Number(current),
        dataSource: {
          load() { return new Promise(resolve => { finish = resolve }) },
          async vote(request) {
            votes.push(request)
            return { ...revisionResult('4', 1, 3), currentUserVote: request.optionIds }
          },
          subscribe({ onUpdate }) { publish = onUpdate },
        },
        onError(error) {
          errors.push(error)
          if (stage === 'error observer') intervene()
        },
      })
      output = renderer.render(block, value => {
        if (failProjection && value === 'No') throw failure
        return { textContent: value }
      }, { ownerDocument: doc })
      try {
        await settle()
        const previous = output.querySelector('.test-poll__submit')
        const oldClick = previous.listeners.get('click')
        assert.equal(previous.disabled, true)
        const label = previous.textContent
        failProjection = true
        finish({ ...revisionResult('2', 2, 2), currentUserVote: ['no'] })
        await settle()
        assert.equal(activated, true)
        assert.deepEqual(errors, [failure])
        assert.equal(previous.textContent, label, 'a retired recovery action modified its old control')
        assert.equal(previous.disabled, true)
        assert.equal(previous.listeners.has('click'), false)
        oldClick()
        assert.deepEqual(votes, [])
        if (action === 'destroy') {
          assert.deepEqual(output.children, [replacement])
        } else {
          const submit = output.querySelector('.test-poll__submit')
          assert.equal(submit.textContent, 'Vote')
          assert.equal(submit.disabled, false)
          assert.deepEqual(output.querySelectorAll('.test-poll__pct').map(node => node.textContent), ['25%', '75%'])
          submit.listeners.get('click')()
          await settle()
          assert.equal(votes.length, 1)
          assert.equal(votes[0].revision, '3')
          assert.deepEqual(votes[0].optionIds, ['no'])
          assert.deepEqual(errors, [failure])
        }
      } finally { renderer.destroy(output) }
    })
  }
}
