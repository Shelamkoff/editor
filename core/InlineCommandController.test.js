import test from 'node:test'
import assert from 'node:assert/strict'

import { InlineCommandController } from './InlineCommandController.js'

function harness({ onFreshText = null } = {}) {
  const calls = []
  const carets = []
  let preparing = false
  const runtime = {
    prepareExtensionValue(operation) {
      preparing = true
      try { return operation() }
      finally { preparing = false }
    },
    readOnly: false,
    insertInlineWidget() {},
    interact(_name, operation) { return operation() },
    replaceRichTextWithInlineSegments(blockId, fieldKey, range, segments) {
      calls.push({ blockId, fieldKey, range, segments })
      const logicalLength = segments.reduce((total, segment) => (
        total + (segment.kind === 'widget' ? 1 : segment.text.length)
      ), 0)
      return { blockId, fieldKey, offset: range.start + logicalLength }
    },
  }
  const definition = {
    paste: {
      patterns: [/^#[0-9a-f]{3}$/i, /^#[0-9a-f]{6}$/i],
      fromMatch(match) { return { value: match.toLowerCase() } },
    },
  }
  const registry = {
    inlineTypes: ['color'],
    getInlineDefinition(type) { return type === 'color' ? definition : undefined },
  }
  const selection = {
    capture() {
      return {
        anchor: { blockId: 'a', fieldKey: 'text', offset: 2 },
        focus: { blockId: 'a', fieldKey: 'text', offset: 2 },
      }
    },
    setCaret(blockId, target) { carets.push({ blockId, target }); return true },
  }
  const controller = new InlineCommandController({ runtime, registry, selection, onFreshText })
  return { controller, runtime, registry, selection, calls, carets, definition, isPreparing: () => preparing }
}

test('pasteText recognizes a complete six-digit color and keeps surrounding text', () => {
  const { controller, calls, carets } = harness()

  assert.equal(controller.pasteText('#ff0000 tail'), true)
  assert.equal(calls.length, 1)
  assert.deepEqual(calls[0], {
    blockId: 'a',
    fieldKey: 'text',
    range: { start: 2, end: 2 },
    segments: [
      { kind: 'widget', type: 'color', data: { value: '#ff0000' } },
      { kind: 'text', text: ' tail' },
    ],
  })
  assert.deepEqual(carets, [{
    blockId: 'a',
    target: { fieldKey: 'text', offset: 8 },
  }])
})

test('pasteText converts multiple non-overlapping words in source order', () => {
  const { controller, calls } = harness()

  assert.equal(controller.pasteText('#f00 mid #00ff00 tail'), true)
  assert.deepEqual(calls[0].segments, [
    { kind: 'widget', type: 'color', data: { value: '#f00' } },
    { kind: 'text', text: ' mid ' },
    { kind: 'widget', type: 'color', data: { value: '#00ff00' } },
    { kind: 'text', text: ' tail' },
  ])
})

test('pasteText leaves unmatched text to the normal clipboard path', () => {
  const { controller, calls, carets } = harness()

  assert.equal(controller.pasteText('plain text'), false)
  assert.deepEqual(calls, [])
  assert.deepEqual(carets, [])
})

test('throwing inline matcher fails the owned Paste before any mutation', () => {
  const { controller, definition, isPreparing, calls } = harness()
  definition.paste.fromMatch = () => {
    assert.equal(isPreparing(), true)
    throw new Error('matcher failed')
  }
  assert.throws(() => controller.pasteText('#fff'), /matcher failed/)
  assert.equal(calls.length, 0)
})

test('async inline matcher result cannot become a persisted widget payload', () => {
  const { controller, definition, calls } = harness()
  definition.paste.fromMatch = () => Promise.resolve({ value: '#fff' })
  assert.throws(() => controller.pasteText('#fff'), /synchron|thenable/i)
  assert.equal(calls.length, 0)
})

test('accessor-backed inline matcher result is captured under preparation guard', () => {
  const { controller, definition, isPreparing, calls } = harness()
  definition.paste.fromMatch = () => ({
    get value() {
      assert.equal(isPreparing(), true)
      throw new Error('paste payload getter failed')
    },
  })
  assert.throws(() => controller.pasteText('#fff'), /paste payload getter failed/)
  assert.equal(calls.length, 0)
})

// Preparation is an extension boundary. Verify its actual transaction and
// widget-write ports, not the unrelated inline-segment replacement log.
for (const source of ['default', 'factory', 'trigger']) {
  for (const fails of [false, true]) {
    test(`${source} preparation ${fails ? 'propagates its failure without starting a transaction' : 'finishes before the widget transaction starts'}`, () => {
      const h = harness()
      const effects = [], writes = [], history = []
      const failure = new Error('Extension preparation failed')
      const data = { value: '#abc' }
      const input = { value: '  #abc  ' }
      const target = { blockId: 'a', fieldKey: 'text', range: { start: 0, end: 2 } }
      const prepare = (kind, result, argument) => {
        effects.push(['prepare', kind, h.isPreparing(), argument])
        if (fails) throw failure
        return result
      }

      h.definition.schema = {
        createDefault() { return prepare('default', data) },
        encode(value) { return prepare('trigger', { dataVersion: 1, data }, value) },
      }
      h.definition.insertion = { trailingText: ' ' }
      if (source === 'factory') {
        h.definition.insertion.createInitial = () => prepare('factory', { kind: 'widget', data })
      }
      h.runtime.insertInlineWidget = (...args) => {
        effects.push(['write', h.isPreparing()])
        writes.push(args)
        return 'widget-1'
      }
      h.runtime.interact = (name, operation, after) => {
        effects.push(['transaction', name, h.isPreparing()])
        const result = operation()
        history.push(after(result))
        return result
      }
      const perform = () => source === 'trigger'
        ? h.controller.commitTrigger('color', target, input)
        : h.controller.insert('color')
      const preparation = ['prepare', source, true, source === 'trigger' ? input : undefined]

      if (fails) {
        assert.throws(perform, error => error === failure)
        assert.deepEqual(effects, [preparation], 'failed preparation must not enter the model command')
        assert.deepEqual(writes, [])
        assert.deepEqual(history, [])
        assert.deepEqual(h.carets, [])
      } else {
        assert.equal(perform(), true)
        const range = source === 'trigger' ? target.range : { start: 2, end: 2 }
        const point = { blockId: 'a', fieldKey: 'text', offset: source === 'trigger' ? 2 : 4 }
        assert.deepEqual(effects, [preparation, ['transaction', 'inline.insert', false], ['write', false]])
        assert.deepEqual(writes, [['a', 'text', range, 'color', data, { trailingText: ' ' }]])
        assert.deepEqual(history, [{ anchor: point, focus: point }])
        assert.deepEqual(h.carets, [{ blockId: 'a', target: { fieldKey: 'text', offset: point.offset } }])
      }
      assert.equal(h.isPreparing(), false, 'preparation must be released on both paths')
      assert.deepEqual(h.calls, [], 'widget insertion must not use the segment replacement port')
    })
  }
}

// A declined model command must actually be reached. A controller that
// rejects every request at admission would otherwise pass negative tests.
for (const kind of ['insert', 'trigger']) {
  test(`a refused ${kind} widget command does not claim success or move the caret`, () => {
    const { controller, runtime, definition, carets } = harness()
    const attempted = []
    definition.schema = { createDefault: () => ({ value: '#fff' }),
      encode: data => ({ dataVersion: 1, data }) }
    runtime.insertInlineWidget = (...args) => { attempted.push(args); return false }
    const target = { blockId: 'a', fieldKey: 'text', range: { start: 0, end: 2 } }
    const result = kind === 'insert' ? controller.insert('color')
      : controller.commitTrigger('color', target, { value: '#fff' })
    assert.equal(result, false)
    assert.deepEqual(attempted, [['a', 'text', kind === 'insert' ? { start: 2, end: 2 } : target.range,
      'color', { value: '#fff' }, { trailingText: '' }]])
    assert.deepEqual(carets, [], 'rejected widget insert displaced the caret')
  })
}

for (const source of ['default', 'factory', 'explicit']) {
  test(`widget insertion preserves the selected interval, ${source} payload and configured trailing text`, () => {
    const h = harness()
    const writes = [], observed = [], preparations = []
    const data = Object.freeze({ value: '#a1B2c3' })
    h.selection.capture = () => ({
      anchor: { blockId: 'selected', fieldKey: 'caption', offset: 7 },
      focus: { blockId: 'selected', fieldKey: 'caption', offset: 2 },
    })
    h.definition.schema = { createDefault() {
      preparations.push('default')
      return source === 'default' ? data : { value: '#000' }
    } }
    h.definition.insertion = { trailingText: '\u00a0' }
    if (source !== 'default') h.definition.insertion.createInitial = () => {
      preparations.push('factory'); return { kind: 'widget', data }
    }
    h.runtime.insertInlineWidget = (...args) => { writes.push(args); return 'widget-42' }
    h.runtime.interact = (name, operation, after) => {
      const result = operation()
      observed.push({ name, selectionAfter: after(result) })
      return result
    }
    assert.equal(h.controller.insert('color', source === 'explicit' ? data : undefined), true)
    assert.deepEqual(preparations, source === 'explicit' ? [] : [source])
    assert.deepEqual(writes, [['selected', 'caption', { start: 2, end: 7 }, 'color',
      { value: '#a1B2c3' }, { trailingText: '\u00a0' }]])
    const point = { blockId: 'selected', fieldKey: 'caption', offset: 4 }
    assert.deepEqual(observed, [{ name: 'inline.insert', selectionAfter: { anchor: point, focus: point } }])
    assert.deepEqual(h.carets, [{ blockId: 'selected', target: { fieldKey: 'caption', offset: 4 } }])
    assert.deepEqual(data, { value: '#a1B2c3' })
  })
}

test('fresh inline text inserts the actual authored Unicode text before notifying the trigger', () => {
  const writes = [], notices = [], observed = []
  const h = harness({ onFreshText: details => notices.push({ details, writes: writes.length }) })
  h.runtime.replaceRichText = (...args) => { writes.push(args) }
  h.runtime.interact = (name, operation, after) => {
    const result = operation()
    observed.push({ name, selectionAfter: after(result) })
    return result
  }
  h.definition.insertion = { createInitial: () => ({ kind: 'text', text: '@🦊' }) }
  assert.equal(h.controller.insert('color'), true)
  assert.deepEqual(writes, [['a', 'text', { start: 2, end: 2 }, { kind: 'text', text: '@🦊' }]])
  const point = { blockId: 'a', fieldKey: 'text', offset: 5 }
  assert.deepEqual(observed, [{ name: 'inline.insert', selectionAfter: { anchor: point, focus: point } }])
  assert.deepEqual(h.carets, [{ blockId: 'a', target: { fieldKey: 'text', offset: 5 } }])
  assert.deepEqual(notices, [{ details: { type: 'color', blockId: 'a', fieldKey: 'text' }, writes: 1 }])
})

test('rejected fresh inline text insertion cannot fire the success observer', () => {
  const notices = [], writes = []
  const { controller, runtime, definition, carets } = harness({ onFreshText: details => notices.push(details) })
  runtime.replaceRichText = (...args) => { writes.push(args); return false }
  definition.insertion = { createInitial: () => ({ kind: 'text', text: 'Hello' }) }
  assert.equal(controller.insert('color'), false)
  assert.deepEqual(writes, [['a', 'text', { start: 2, end: 2 }, { kind: 'text', text: 'Hello' }]])
  assert.deepEqual(notices, [], 'rejected insertion notified a fresh trigger')
  assert.deepEqual(carets, [])
})

for (const [options, trailingText, expectedOffset] of [[{}, ' ', 5], [{ trailingText: '' }, '', 4], [{ trailingText: '\u00a0🦊' }, '\u00a0🦊', 7]]) {
  test(`trigger commit uses the encoded value and ${JSON.stringify(options)} trailing-text override`, () => {
    const { controller, runtime, definition, carets, isPreparing } = harness()
    const encoded = [], writes = []
    const source = Object.freeze({ value: '  #abc  ' })
    const session = { blockId: 'mention-owner', fieldKey: 'caption', range: { start: 3, end: 10 } }
    definition.schema = { encode(data) {
      encoded.push([data, isPreparing()])
      return { dataVersion: 1, data: { value: '#abc' } }
    } }
    definition.insertion = { trailingText: ' ' }
    runtime.insertInlineWidget = (...args) => { writes.push(args); return 'accepted-widget' }
    assert.equal(controller.commitTrigger('color', session, source, options), true)
    assert.deepEqual(encoded, [[source, true]])
    assert.deepEqual(writes, [['mention-owner', 'caption', { start: 3, end: 10 },
      'color', { value: '#abc' }, { trailingText }]])
    assert.deepEqual(carets, [{ blockId: 'mention-owner', target: { fieldKey: 'caption', offset: expectedOffset } }])
    assert.deepEqual(source, { value: '  #abc  ' })
  })
}

for (const kind of ['explicit', 'factory', 'trigger']) {
  test(`${kind} widget insertion rejects a multiline trailing-text declaration without model edits`, () => {
    const h = harness(), writes = []
    h.definition.schema = { createDefault: () => ({ value: '#abc' }), encode: data => ({ dataVersion: 1, data }) }
    h.definition.insertion = { trailingText: '\n', createInitial: () => ({ kind: 'widget', data: { value: '#abc' } }) }
    h.runtime.insertInlineWidget = (...args) => { writes.push(args); return 'widget-1' }
    const data = { value: '#abc' }
    assert.throws(() => kind === 'trigger'
      ? h.controller.commitTrigger('color', { blockId: 'a', fieldKey: 'text', range: { start: 0, end: 2 } }, data)
      : h.controller.insert('color', kind === 'explicit' ? data : undefined), /single-line string/)
    assert.deepEqual(writes, [])
    assert.deepEqual(h.carets, [])
  })
}

test('frozen inline Paste patterns remain usable without writable lastIndex', () => {
  const { controller, calls, definition } = harness()
  definition.paste.patterns = Object.freeze([
    Object.freeze(/^#[a-f0-9]{3}$/gi),
  ])
  assert.equal(controller.pasteText('#fff tail'), true,
    'inline paste tried to mutate a frozen extension-owned RegExp')
  assert.equal(calls.length, 1)
  assert.deepEqual(calls[0].segments, [
    { kind: 'widget', type: 'color', data: { value: '#fff' } },
    { kind: 'text', text: ' tail' },
  ])
})

test('inline Paste does not reset or advance extension-owned RegExp lastIndex', () => {
  const { controller, calls, definition } = harness()
  const pattern = /^#[a-f0-9]{3}$/gi
  pattern.lastIndex = 2
  definition.paste.patterns = [pattern]

  assert.equal(controller.pasteText('#f00 tail'), true)
  assert.equal(calls.length, 1)
  assert.equal(pattern.lastIndex, 2,
    'a reusable plugin pattern had its observable state overwritten by Paste')
  assert.equal(controller.pasteText('#fff tail'), true,
    'subsequent matches depend on a mutable extension pattern cursor')
  assert.equal(pattern.lastIndex, 2)
})


for (const action of ['insert', 'pasteText']) {
  test(`${action} keeps a committed command but never restores caret after editor teardown in the commit observer`, () => {
    const { controller, runtime, definition, carets } = harness()
    runtime.health = 'ready'
    runtime.modeEpoch = 0
    runtime.generation = 1
    definition.schema = { createDefault: () => ({ value: '#fff' }) }
    runtime.insertInlineWidget = () => 'inline-1'
    runtime.interact = (_name, operation) => {
      const result = operation()
      runtime.health = 'destroyed'
      return result
    }

    assert.equal(action === 'insert' ? controller.insert('color') : controller.pasteText('#fff'), true)
    assert.deepEqual(carets, [],
      'an already committed inline action restored selection inside a destroyed editor')
  })

  test(`${action} does not restore a prior author caret after read-only mode changes in the commit observer`, () => {
    const { controller, runtime, definition, carets } = harness()
    runtime.health = 'ready'
    runtime.modeEpoch = 0
    runtime.generation = 1
    definition.schema = { createDefault: () => ({ value: '#fff' }) }
    runtime.insertInlineWidget = () => 'inline-1'
    runtime.interact = (_name, operation) => {
      const result = operation()
      runtime.readOnly = true
      runtime.modeEpoch++
      runtime.readOnly = false
      runtime.modeEpoch++
      return result
    }

    assert.equal(action === 'insert' ? controller.insert('color') : controller.pasteText('#fff'), true)
    assert.deepEqual(carets, [],
      'an outdated inline command reclaimed the caret after a read-only round trip')
  })
}


test('typed color word followed by space becomes an inline widget in one canonical command', () => {
  const { controller, calls, carets } = harness()
  const target = { blockId: 'a', fieldKey: 'text', range: { start: 2, end: 6 } }
  assert.equal(controller.commitTypedPattern('#fff', target, ' '), true)
  assert.equal(calls.length, 1)
  assert.deepEqual(calls[0], {
    blockId: 'a', fieldKey: 'text', range: { start: 2, end: 6 },
    segments: [
      { kind: 'widget', type: 'color', data: { value: '#fff' } },
      { kind: 'text', text: ' ' },
    ],
  })
  assert.deepEqual(carets, [{
    blockId: 'a', target: { fieldKey: 'text', offset: 4 },
  }])
})

test('typed color word followed by Enter converts without inserting newline or splitting the block', () => {
  const { controller, calls, carets } = harness()
  assert.equal(controller.commitTypedPattern('#ff0000', {
    blockId: 'a', fieldKey: 'text', range: { start: 0, end: 7 },
  }, 'Enter'), true)
  assert.deepEqual(calls[0].segments, [
    { kind: 'widget', type: 'color', data: { value: '#ff0000' } },
  ])
  assert.deepEqual(carets, [{
    blockId: 'a', target: { fieldKey: 'text', offset: 1 },
  }])
})

test('typed unmatched or partial color word leaves native delimiter ownership unchanged', () => {
  const { controller, calls, carets } = harness()
  for (const word of ['plain', 'prefix#fff', '#ggg']) {
    assert.equal(controller.commitTypedPattern(word, {
      blockId: 'a', fieldKey: 'text', range: { start: 0, end: word.length },
    }, ' '), false)
  }
  assert.deepEqual(calls, [])
  assert.deepEqual(carets, [])
})

test('a partial matching custom pattern still converts the entire typed word, as in v1', () => {
  const { controller, definition, calls } = harness()
  definition.paste.patterns = [/foo/]
  assert.equal(controller.commitTypedPattern('prefixfoosuffix', {
    blockId: 'a', fieldKey: 'text', range: { start: 0, end: 15 },
  }, 'Enter'), true)
  assert.deepEqual(calls[0].segments, [
    { kind: 'widget', type: 'color', data: { value: 'prefixfoosuffix' } },
  ])
})

test('typed word conversion never writes to extension-owned RegExp lastIndex', () => {
  const { controller, definition, calls } = harness()
  const pattern = /^#[0-9a-f]{3}$/gi
  pattern.lastIndex = 2
  Object.freeze(pattern)
  definition.paste.patterns = [pattern]
  assert.equal(controller.commitTypedPattern('#f00', {
    blockId: 'a', fieldKey: 'text', range: { start: 0, end: 4 },
  }, ' '), true)
  assert.equal(pattern.lastIndex, 2)
  assert.equal(calls.length, 1)
})

test('typed pattern matcher failures are atomic and never author a half-converted word', () => {
  const { controller, definition, calls, isPreparing } = harness()
  definition.paste.fromMatch = () => {
    assert.equal(isPreparing(), true)
    throw new Error('invalid typed matcher')
  }
  assert.throws(() => controller.commitTypedPattern('#fff', {
    blockId: 'a', fieldKey: 'text', range: { start: 0, end: 4 },
  }, ' '), /invalid typed matcher/)
  assert.deepEqual(calls, [])
})

test('committed typed conversion does not restore a caret in a synchronously destroyed editor', () => {
  const { controller, runtime, calls, carets } = harness()
  runtime.health = 'ready'
  runtime.generation = 1
  runtime.modeEpoch = 0
  runtime.interact = (_name, operation) => {
    const result = operation()
    runtime.health = 'destroyed'
    return result
  }
  assert.equal(controller.commitTypedPattern('#fff', {
    blockId: 'a', fieldKey: 'text', range: { start: 0, end: 4 },
  }, ' '), true)
  assert.equal(calls.length, 1)
  assert.deepEqual(carets, [])
})


for (const operation of ['commitTypedPattern', 'pasteText']) {
  test(operation + ' cannot start a canonical transaction if its matcher retires the editor during preparation', () => {
    const { controller, runtime, definition, calls, carets } = harness()
    runtime.health = 'ready'
    runtime.generation = 1
    runtime.modeEpoch = 0
    let attempts = 0
    definition.paste.fromMatch = word => {
      runtime.health = 'destroyed'
      return { value: word }
    }
    runtime.interact = () => {
      attempts++
      throw new Error('dead runtime was invoked after matcher')
    }
    const target = { blockId: 'a', fieldKey: 'text', range: { start: 0, end: 4 } }
    const result = operation === 'commitTypedPattern'
      ? controller.commitTypedPattern('#fff', target, ' ')
      : controller.pasteText('#fff', target)
    assert.equal(result, false)
    assert.equal(attempts, 0, 'retired command tried to begin a new authoring transaction')
    assert.deepEqual(calls, [])
    assert.deepEqual(carets, [])
  })
}

test('inline insertion preparation that retires the editor cannot mutate a detached owner', () => {
  const { controller, runtime, definition, carets } = harness()
  runtime.health = 'ready'
  runtime.generation = 1
  runtime.modeEpoch = 0
  definition.schema = { createDefault: () => ({ value: '#fff' }) }
  definition.insertion = {
    createInitial() {
      runtime.health = 'destroyed'
      return null
    },
  }
  let attempts = 0
  runtime.interact = () => {
    attempts++
    throw new Error('dead runtime reached through insertion')
  }
  assert.equal(controller.insert('color'), false)
  assert.equal(attempts, 0)
  assert.deepEqual(carets, [])
})


test('explicit inline insertion data cannot outlive reentrant trailing-text preparation',()=>{
  const {controller,runtime,definition,carets}=harness()
  runtime.health='ready'
  runtime.generation=1
  runtime.modeEpoch=0
  definition.insertion={
    get trailingText(){
      runtime.health='destroyed'
      return ' '
    },
  }
  let transactions=0
  runtime.interact=()=>{transactions++;throw new Error('retired explicit insertion invoked model')}
  assert.equal(controller.insert('color',{value:'#fff'}),false)
  assert.equal(transactions,0)
  assert.deepEqual(carets,[])
})

test('trigger encoding teardown prevents a stale inline widget transaction',()=>{
  const {controller,runtime,definition,carets}=harness()
  runtime.health='ready'
  runtime.generation=1
  runtime.modeEpoch=0
  definition.schema={
    encode(data){
      runtime.health='destroyed'
      return {dataVersion:1,data}
    },
  }
  let transactions=0
  runtime.interact=()=>{transactions++;throw new Error('retired trigger invoked model')}
  assert.equal(controller.commitTrigger('color',{
    blockId:'a',fieldKey:'text',range:{start:0,end:2},
  },{value:'#fff'}),false)
  assert.equal(transactions,0)
  assert.deepEqual(carets,[])
})

test('typed matcher cannot claim an edit after a control-mode round trip during preparation',()=>{
  const {controller,runtime,definition,carets}=harness()
  runtime.health='ready'
  runtime.generation=1
  runtime.modeEpoch=0
  definition.paste.fromMatch=word=>{
    runtime.modeEpoch+=2
    return {value:word}
  }
  let transactions=0
  runtime.interact=()=>{transactions++;throw new Error('stale typed command invoked model')}
  assert.equal(controller.commitTypedPattern('#fff',{
    blockId:'a',fieldKey:'text',range:{start:0,end:4},
  },' '),false)
  assert.equal(transactions,0)
  assert.deepEqual(carets,[])
})


for (const retirement of ['commit observer', 'control-mode callback', 'caret focus callback']) {
  test('fresh inline text does not refresh a retired editor after ' + retirement, () => {
    const notices = []
    const { controller, runtime, definition, selection, carets } = harness({
      onFreshText: details => notices.push(details),
    })
    runtime.health = 'ready'
    runtime.generation = 1
    runtime.modeEpoch = 0
    runtime.replaceRichText = () => undefined
    definition.insertion = { createInitial: () => ({ kind: 'text', text: '@' }) }
    runtime.interact = (_name, operation) => {
      const result = operation()
      if (retirement === 'commit observer') runtime.health = 'destroyed'
      if (retirement === 'control-mode callback') runtime.modeEpoch += 2
      return result
    }
    if (retirement === 'caret focus callback') {
      selection.setCaret = () => {
        runtime.health = 'destroyed'
        carets.push({ blockId: 'a', target: { fieldKey: 'text', offset: 3 } })
        return true
      }
    }
    assert.equal(controller.insert('color'), true, 'successful canonical insertion lost its committed result')
    assert.deepEqual(notices, [], 'retired fresh-text command notified a detached inline owner')
    assert.equal(carets.length, retirement === 'caret focus callback' ? 1 : 0)
  })
}

test('fresh inline text notifies its trigger exactly once after a live committed edit', () => {
  const notices = []
  const { controller, runtime, definition, carets } = harness({
    onFreshText: details => notices.push(details),
  })
  runtime.health = 'ready'
  runtime.generation = 1
  runtime.modeEpoch = 0
  runtime.replaceRichText = () => undefined
  definition.insertion = { createInitial: () => ({ kind: 'text', text: '@' }) }
  assert.equal(controller.insert('color'), true)
  assert.deepEqual(notices, [{ type: 'color', blockId: 'a', fieldKey: 'text' }])
  assert.deepEqual(carets, [{ blockId: 'a', target: { fieldKey: 'text', offset: 3 } }])
})


for (const action of ['insert', 'pasteText', 'commitTypedPattern']) {
  test(action + ' preserves a newer author selection in another block after commit', () => {
    const { controller, runtime, definition, selection, carets } = harness()
    runtime.health = 'ready'
    runtime.generation = 1
    runtime.modeEpoch = 0
    definition.schema = { createDefault: () => ({ value: '#fff' }) }
    runtime.insertInlineWidget = () => 'inline-1'
    runtime.interact = (_name, operation) => {
      const result = operation()
      selection.capture = () => ({
        anchor: { blockId: 'new', fieldKey: 'text', offset: 1 },
        focus: { blockId: 'new', fieldKey: 'text', offset: 1 },
      })
      return result
    }
    const committed = action === 'insert' ? controller.insert('color')
      : action === 'pasteText' ? controller.pasteText('#fff')
        : controller.commitTypedPattern('#fff', {
            blockId: 'a', fieldKey: 'text', range: { start: 0, end: 4 },
          }, ' ')
    assert.equal(committed, true, 'a successful command was mistaken for a failed edit')
    assert.deepEqual(carets, [],
      'the old inline command stole an author caret moved to a different block')
  })
}

test('inline widget insertion preserves a newer author caret in a different field of the same block', () => {
  const { controller, runtime, definition, selection, carets } = harness()
  runtime.health = 'ready'
  runtime.generation = 1
  runtime.modeEpoch = 0
  definition.schema = { createDefault: () => ({ value: '#fff' }) }
  runtime.insertInlineWidget = () => 'inline-1'
  runtime.interact = (_name, operation) => {
    const result = operation()
    selection.capture = () => ({
      anchor: { blockId: 'a', fieldKey: 'caption', offset: 1 },
      focus: { blockId: 'a', fieldKey: 'caption', offset: 1 },
    })
    return result
  }
  assert.equal(controller.insert('color'), true)
  assert.deepEqual(carets, [],
    'inline command reclaimed the original field after the author focused its sibling')
})

test('inline caret restoration stops if capturing post-commit selection destroys its editor', () => {
  const { controller, runtime, definition, selection, carets } = harness()
  runtime.health = 'ready'
  runtime.generation = 1
  runtime.modeEpoch = 0
  definition.schema = { createDefault: () => ({ value: '#fff' }) }
  let committed = false
  runtime.insertInlineWidget = () => { committed = true; return 'inline-1' }
  let captures = 0
  const capture = selection.capture.bind(selection)
  selection.capture = () => {
    captures++
    // Additional pre-commit ownership checks are legitimate. Only a read
    // *after* canonical insertion models the post-commit observer teardown.
    if (committed) runtime.health = 'destroyed'
    return capture()
  }
  assert.equal(controller.insert('color'), true)
  assert.equal(committed, true)
  assert.equal(captures >= 2, true, 'did not inspect the post-commit author caret')
  assert.deepEqual(carets, [], 'selection capture retired the owner but old code restored focus')
})


test('inline Paste never converts a color pattern embedded in a longer nonwhitespace word', () => {
  const { controller, calls, carets } = harness()
  assert.equal(controller.pasteText('prefix#fff'), false,
    'a URL or identifier containing a color-like substring was partially converted')
  assert.deepEqual(calls, [])
  assert.deepEqual(carets, [])
  assert.equal(controller.pasteText('https://example.test/#fff #f00'), true)
  assert.deepEqual(calls[0].segments, [
    { kind: 'text', text: 'https://example.test/#fff ' },
    { kind: 'widget', type: 'color', data: { value: '#f00' } },
  ])
})

test('unanchored inline Paste pattern replaces the entire v1 word, not its substring', () => {
  const { controller, definition, calls } = harness()
  definition.paste.patterns = [/foo/]
  assert.equal(controller.pasteText('prefixfoosuffix tail'), true)
  assert.deepEqual(calls[0].segments, [
    { kind: 'widget', type: 'color', data: { value: 'prefixfoosuffix' } },
    { kind: 'text', text: ' tail' },
  ])
})

test('a pasted word satisfying multiple patterns of one extension creates only one widget', () => {
  const { controller, definition, calls } = harness()
  definition.paste.patterns = [/foo/, /bar/]
  assert.equal(controller.pasteText('foobar'), true)
  assert.deepEqual(calls[0].segments, [
    { kind: 'widget', type: 'color', data: { value: 'foobar' } },
  ], 'the same source word created multiple overlapping inline widgets')
})

for (const operation of ['paste', 'typed']) {
  test(`${operation} respects registration order and a declined candidate without duplicating widgets`, () => {
    const h = harness(), matched = []
    h.registry.inlineTypes = ['first', 'second', 'third']
    const definitions = {
      first: { paste: { patterns: [/^#abc$/], fromMatch(word) { matched.push(['first', word]); return null } } },
      second: { paste: { patterns: [/^#abc$/], fromMatch(word) { matched.push(['second', word]); return { value: 'second:' + word } } } },
      third: { paste: { patterns: [/^#abc$/], fromMatch(word) { matched.push(['third', word]); return { value: 'third:' + word } } } },
    }
    h.registry.getInlineDefinition = type => definitions[type]
    h.selection.capture = () => ({ anchor: { blockId: 'a', fieldKey: 'text', offset: 6 },
      focus: { blockId: 'a', fieldKey: 'text', offset: 6 } })
    const accepted = operation === 'paste' ? h.controller.pasteText('#abc') : h.controller.commitTypedPattern('#abc', {
      blockId: 'a', fieldKey: 'text', range: { start: 2, end: 6 },
    }, 'Enter')
    assert.equal(accepted, true)
    assert.deepEqual(matched, [['first', '#abc'], ['second', '#abc']])
    assert.deepEqual(h.calls, [{ blockId: 'a', fieldKey: 'text',
      range: { start: operation === 'paste' ? 6 : 2, end: 6 },
      segments: [{ kind: 'widget', type: 'second', data: { value: 'second:#abc' } }],
    }])
  })
}

test('typed conversion rejects a mismatched word span or unsupported delimiter before invoking the matcher', () => {
  const h = harness(), accepted = []
  h.definition.paste.fromMatch = value => { accepted.push(value); return { value } }
  h.selection.capture = () => ({ anchor: { blockId: 'a', fieldKey: 'text', offset: 6 },
    focus: { blockId: 'a', fieldKey: 'text', offset: 6 } })
  const target = { blockId: 'a', fieldKey: 'text', range: { start: 2, end: 6 } }
  for (const [word, range, delimiter] of [['#abc', { start: 2, end: 5 }, ' '], ['#abc', target.range, 'Tab']]) {
    assert.equal(h.controller.commitTypedPattern(word, { ...target, range }, delimiter), false)
  }
  assert.deepEqual(accepted, [])
  assert.deepEqual(h.calls, [])
  assert.deepEqual(h.carets, [])
  assert.equal(h.controller.commitTypedPattern('#abc', target, 'Enter'), true)
  assert.deepEqual(accepted, ['#abc'])
  assert.deepEqual(h.calls, [{ ...target, segments: [{ kind: 'widget', type: 'color', data: { value: '#abc' } }] }])
})

test('inline Paste matches only complete whitespace-delimited tokens, including punctuation', () => {
  const { controller, calls } = harness()
  assert.equal(controller.pasteText('#fff,#f00'), false)
  assert.deepEqual(calls, [])
})
test('inline insertion does not author into an obsolete caret after its factory moves selection', () => {
  const h = harness()
  h.runtime.health = 'ready'
  h.runtime.generation = 1
  h.runtime.modeEpoch = 0
  const first = h.selection.capture()
  let current = first
  h.selection.capture = () => current
  h.definition.insertion = {
    createInitial() {
      current = {
        anchor: { blockId: 'new-block', fieldKey: 'text', offset: 0 },
        focus: { blockId: 'new-block', fieldKey: 'text', offset: 0 },
      }
      return { kind: 'widget', data: { value: '#fff' } }
    },
  }
  h.definition.schema = { createDefault: () => ({ value: '#f00' }) }
  let writes = 0
  h.runtime.insertInlineWidget = () => { writes++; return 'inline-1' }
  assert.equal(h.controller.insert('color'), false,
    'stale inline factory inserted a widget into the old author selection')
  assert.equal(writes, 0)
  assert.deepEqual(h.carets, [])
})

test('inline paste matcher cannot convert text after a newer caret is selected', () => {
  const h = harness()
  h.runtime.health = 'ready'
  h.runtime.generation = 1
  h.runtime.modeEpoch = 0
  const initial = h.selection.capture()
  let current = initial
  h.selection.capture = () => current
  h.definition.paste.fromMatch = () => {
    current = {
      anchor: { blockId: 'elsewhere', fieldKey: 'text', offset: 1 },
      focus: { blockId: 'elsewhere', fieldKey: 'text', offset: 1 },
    }
    return { value: '#fff' }
  }
  assert.equal(h.controller.pasteText('#fff'), false,
    'stale paste matcher converted a widget in the former field')
  assert.deepEqual(h.calls, [])
  assert.deepEqual(h.carets, [])
})

test('typed inline matcher cannot convert the former word after it moves the author caret', () => {
  const h = harness()
  let current = {
    anchor: { blockId: 'a', fieldKey: 'text', offset: 4 },
    focus: { blockId: 'a', fieldKey: 'text', offset: 4 },
  }
  h.selection.capture = () => current
  h.definition.paste.fromMatch = () => {
    current = {
      anchor: { blockId: 'elsewhere', fieldKey: 'text', offset: 1 },
      focus: { blockId: 'elsewhere', fieldKey: 'text', offset: 1 },
    }
    return { value: '#fff' }
  }

  assert.equal(h.controller.commitTypedPattern('#fff', {
    blockId: 'a', fieldKey: 'text', range: { start: 0, end: 4 },
  }, 'Enter'), false, 'typed conversion authored into the former logical field')
  assert.deepEqual(h.calls, [], 'the obsolete typed word changed canonical content')
  assert.deepEqual(h.carets, [], 'typed conversion reclaimed the newer author caret')
})

test('inline Paste owns each matcher result before requesting the next word', () => {
  const h = harness()
  const reused = { value: '', details: { tokens: [] } }
  h.definition.paste.fromMatch = word => {
    reused.value = word
    reused.details.tokens.splice(0, reused.details.tokens.length, word)
    return reused
  }
  assert.equal(h.controller.pasteText('#abc \t #def'), true)
  const expected = [
    { kind: 'widget', type: 'color', data: { value: '#abc', details: { tokens: ['#abc'] } } },
    { kind: 'text', text: ' \t ' },
    { kind: 'widget', type: 'color', data: { value: '#def', details: { tokens: ['#def'] } } },
  ]
  assert.deepEqual(h.calls, [{ blockId: 'a', fieldKey: 'text', range: { start: 2, end: 2 }, segments: expected }])
  reused.details.tokens.push('late change')
  assert.deepEqual(h.calls[0].segments, expected)
})
