import test from 'node:test'
import assert from 'node:assert/strict'
import { reconcileEmbeddedStyleRules, applyEmbeddedMediaQueries } from './embeddedStyleRules.js'

// CSSOM port: model rule identity, mutable declarations and indexed updates.
// Real CSS parsing, media matching and layout remain browser responsibilities.
function sheet(rules = []) {
  const mutations = []
  return {
    cssRules: [...rules], mutations,
    deleteRule(index) { mutations.push(['delete', index]); this.cssRules.splice(index, 1) },
    insertRule(text, index) { mutations.push(['insert', text, index]); this.cssRules.splice(index, 0, { cssText: text }) },
  }
}
function styleRule(selectorText, declarations) {
  const style = { cssText: declarations }
  return { type: 1, selectorText, style, get cssText() { return `${selectorText}{${style.cssText}}` } }
}
const live = () => true

test('embedded styles update declarations in place and preserve unchanged resource rule identity', () => {
  const font = { type: 5, cssText: '@font-face{font-family:Example;src:url(example.woff2)}' }
  const original = styleRule('.card', 'width:100px')
  const target = sheet([font, original])
  const incoming = sheet([{ ...font }, styleRule('.card', 'width:200px')])
  reconcileEmbeddedStyleRules(target, incoming, live)
  assert.equal(target.cssRules[0], font)
  assert.equal(target.cssRules[1], original)
  assert.equal(original.style.cssText, 'width:200px')
  assert.deepEqual(target.mutations, [])
  reconcileEmbeddedStyleRules(target, incoming, live)
  assert.equal(target.cssRules[1], original)
  assert.deepEqual(target.mutations, [])
})

test('embedded styles replace a changed rule header without replacing its unchanged sibling', () => {
  const first = styleRule('.old', 'width:100px')
  const sibling = styleRule('.stable', 'color:green')
  const target = sheet([first, sibling, styleRule('.obsolete', 'color:red')])
  const incoming = sheet([styleRule('.new', 'width:200px'), styleRule('.stable', 'color:green')])
  reconcileEmbeddedStyleRules(target, incoming, live)
  assert.deepEqual(target.cssRules.map(rule => rule.cssText), ['.new{width:200px}', '.stable{color:green}'])
  assert.equal(target.cssRules[1], sibling)
  assert.deepEqual(target.mutations, [['delete', 0], ['insert', '.new{width:200px}', 0], ['delete', 2]])
})

test('embedded styles do not delete the current rule when capturing its replacement retires the owner', () => {
  let owned = true
  const original = styleRule('.original', 'color:green')
  const target = sheet([original])
  const next = sheet([{ type: 0, get cssText() { owned = false; return '@layer replacement;' } }])
  reconcileEmbeddedStyleRules(target, next, () => owned)
  assert.deepEqual(target.cssRules, [original])
  assert.deepEqual(target.mutations, [])
})

test('embedded styles do not publish declarations captured after retirement', () => {
  let owned = true
  const original = styleRule('.card', 'width:100px')
  const next = { type: 1, selectorText: '.card', cssText: '.card{width:200px}', style: {
    get cssText() { owned = false; return 'width:200px' },
  } }
  const target = sheet([original])
  reconcileEmbeddedStyleRules(target, sheet([next]), () => owned)
  assert.equal(target.cssRules[0], original)
  assert.equal(original.style.cssText, 'width:100px')
  assert.deepEqual(target.mutations, [])
})

test('embedded styles do not update a media rule after its incoming condition retires the owner', () => {
  let owned = true
  const original = { type: 4, cssText: '@media all{}', media: { mediaText: 'all' } }
  const incoming = { type: 4, cssText: '@media not all{}', media: {
    get mediaText() { owned = false; return 'not all' },
  } }
  const target = sheet([original])
  reconcileEmbeddedStyleRules(target, sheet([incoming]), () => owned)
  assert.equal(original.media.mediaText, 'all')
  assert.deepEqual(target.cssRules, [original])
  assert.deepEqual(target.mutations, [])
})

test('embedded styles do not remove trailing rules after length capture retires their owner', () => {
  let owned = true
  const original = styleRule('.keep', 'color:green')
  const target = sheet([original])
  Object.defineProperty(target, 'cssRules', { get() { owned = false; return [original] } })
  // Record a forbidden removal without making the fixture throw incidentally.
  target.deleteRule = index => target.mutations.push(['delete', index])
  reconcileEmbeddedStyleRules(target, sheet([]), () => owned)
  assert.deepEqual(target.mutations, [])
})

test('embedded styles insert the same CSS text that was captured for comparison', () => {
  let reads = 0
  const incoming = { type: 0, get cssText() { return ++reads === 1 ? '@layer first;' : '@layer changed;' } }
  const target = sheet([])
  reconcileEmbeddedStyleRules(target, sheet([incoming]), live)
  assert.deepEqual(target.cssRules.map(rule => rule.cssText), ['@layer first;'])
  assert.equal(reads, 1)
})

test('embedded styles update from the first captured declaration value only', () => {
  let reads = 0
  const incoming = { type: 1, selectorText: '.card', cssText: '.card{width:200px}', style: {
    get cssText() { return ++reads === 1 ? 'width:200px' : 'width:300px' },
  } }
  const original = styleRule('.card', 'width:100px')
  const target = sheet([original])
  reconcileEmbeddedStyleRules(target, sheet([incoming]), live)
  assert.equal(original.style.cssText, 'width:200px')
  assert.equal(reads, 1)
})

test('embedded styles do not insert a replacement after deletion itself retires the owner', () => {
  let owned = true
  const target = sheet([styleRule('.old', 'color:red')])
  const remove = target.deleteRule.bind(target)
  target.deleteRule = index => { remove(index); owned = false }
  reconcileEmbeddedStyleRules(target, sheet([styleRule('.new', 'color:green')]), () => owned)
  assert.deepEqual(target.mutations, [['delete', 0]])
  assert.deepEqual(target.cssRules, [])
})

function mediaRule(condition, rules) {
  const list = sheet(rules), media = { mediaText: condition }
  return {
    ...list, type: 4, media,
    get conditionText() { return media.mediaText },
    get cssText() { return `@media ${media.mediaText}{${this.cssRules.map(rule => rule.cssText).join('')}}` },
  }
}

test('embedded styles update media conditions and nested declarations without replacing live rules', () => {
  const child = styleRule('.card', 'height:100px')
  const original = mediaRule('all', [child])
  const target = sheet([original])
  reconcileEmbeddedStyleRules(target, sheet([mediaRule('not all', [styleRule('.card', 'height:200px')])]), live)
  assert.equal(target.cssRules[0], original)
  assert.equal(original.media.mediaText, 'not all')
  assert.equal(original.cssRules[0], child)
  assert.equal(child.style.cssText, 'height:200px')
  assert.deepEqual(target.mutations, [])
  assert.deepEqual(original.mutations, [])
})

function keyframe(keyText, declarations) {
  const style = { cssText: declarations }
  return { type: 8, keyText, style, get cssText() { return `${keyText}{${style.cssText}}` } }
}
function animation(name, rules) {
  return { type: 7, name, cssRules: rules,
    get cssText() { return `@keyframes ${name}{${this.cssRules.map(rule => rule.cssText).join('')}}` },
  }
}

test('embedded styles retain matching keyframes while rebasing their declarations', () => {
  const first = keyframe('0%', 'left:10px'), last = keyframe('100%', 'left:100px')
  const original = animation('move', [first, last])
  const target = sheet([original])
  const incoming = animation('move', [keyframe('0%', 'left:20px'), keyframe('100%', 'left:200px')])
  reconcileEmbeddedStyleRules(target, sheet([incoming]), live)
  assert.equal(target.cssRules[0], original)
  assert.deepEqual(original.cssRules, [first, last])
  assert.equal(first.style.cssText, 'left:20px')
  assert.equal(last.style.cssText, 'left:200px')
  assert.deepEqual(target.mutations, [])
})

test('embedded media queries project the current page match on every refresh', () => {
  const first = { rule: { media: { mediaText: '(min-width: 100px)' } }, query: { matches: true } }
  const second = { rule: { media: { mediaText: '(min-width: 200px)' } }, query: { matches: false } }
  assert.equal(applyEmbeddedMediaQueries([first, second], live), true)
  assert.equal(first.rule.media.mediaText, 'all')
  assert.equal(second.rule.media.mediaText, 'not all')
  first.query.matches = false
  second.query.matches = true
  assert.equal(applyEmbeddedMediaQueries([first, second], live), true)
  assert.equal(first.rule.media.mediaText, 'not all')
  assert.equal(second.rule.media.mediaText, 'all')
})

test('embedded media queries stop before writing a condition captured during retirement', () => {
  let owned = true, laterReads = 0
  const first = { rule: { media: { mediaText: '(min-width: 100px)' } }, query: {
    get matches() { owned = false; return true },
  } }
  const second = { rule: { media: { mediaText: '(min-width: 200px)' } }, query: {
    get matches() { laterReads++; return false },
  } }
  assert.equal(applyEmbeddedMediaQueries([first, second], () => owned), false)
  assert.equal(first.rule.media.mediaText, '(min-width: 100px)')
  assert.equal(second.rule.media.mediaText, '(min-width: 200px)')
  assert.equal(laterReads, 0)
})

test('embedded media queries stop refreshing after a CSSOM write retires their owner', () => {
  let owned = true, current = '(min-width: 100px)', laterReads = 0
  const first = { rule: { media: {
    get mediaText() { return current },
    set mediaText(value) { current = value; owned = false },
  } }, query: { matches: true } }
  const second = { rule: { media: { mediaText: '(min-width: 200px)' } }, query: {
    get matches() { laterReads++; return false },
  } }
  assert.equal(applyEmbeddedMediaQueries([first, second], () => owned), false)
  assert.equal(current, 'all')
  assert.equal(laterReads, 0)
  assert.equal(second.rule.media.mediaText, '(min-width: 200px)')
})

test('embedded media queries do not read a match after acquiring a retired media rule', () => {
  let owned = true, reads = 0
  const media = { mediaText: '(min-width: 100px)' }
  const query = { get matches() { reads++; return true } }
  const rule = { get media() { owned = false; return media } }
  assert.equal(applyEmbeddedMediaQueries([{ rule, query }], () => owned), false)
  assert.equal(media.mediaText, '(min-width: 100px)')
  assert.equal(reads, 0)
})
