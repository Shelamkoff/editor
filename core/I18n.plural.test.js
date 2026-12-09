import assert from 'node:assert/strict'
import test from 'node:test'
import { I18n } from './I18n.js'

const forms = { one: 'one:{count}', few: 'few:{count}', many: 'many:{count}', other: 'other:{count}' }

test('Russian plural forms use the absolute integer value and other for fractions', () => {
  const i18n = new I18n({ amount: forms }, undefined, 'ru')
  for (const [value, expected] of [
    [-21, 'one:-21'], [-2, 'few:-2'], [-1, 'one:-1'],
    [0, 'many:0'], [1, 'one:1'], [2, 'few:2'], [5, 'many:5'],
    [11, 'many:11'], [12, 'many:12'], [21, 'one:21'],
    [1.5, 'other:1.5'], [-2.5, 'other:-2.5'], [0.1, 'other:0.1'],
  ]) assert.equal(i18n.plural('amount', value), expected)
})

test('English plural selection ignores the sign but interpolation preserves it', () => {
  const i18n = new I18n({ amount: forms }, undefined, 'en')
  assert.equal(i18n.plural('amount', -1), 'one:-1')
  assert.equal(i18n.plural('amount', -2), 'other:-2')
  assert.equal(i18n.plural('amount', 1.5), 'other:1.5')
})

test('English and Russian integer categories agree with the platform plural rules', () => {
  for (const lang of ['en', 'ru']) {
    const i18n = new I18n({ amount: forms }, undefined, lang)
    const rules = new Intl.PluralRules(lang)
    for (let value = -150; value <= 150; value++) {
      assert.equal(i18n.plural('amount', value), `${rules.select(value)}:${value}`)
    }
  }
})
test('fallback English plural forms use English categories under Russian UI locale', () => {
  const i18n = new I18n(
    { primary: forms },
    { fallback: { one: '{count} item', other: '{count} items' } },
    'ru',
  )
  for (const [value, expected] of [
    [1, '1 item'], [2, '2 items'], [21, '21 items'], [101, '101 items'],
  ]) assert.equal(i18n.plural('fallback', value), expected)
  assert.equal(i18n.plural('primary', 21), 'one:21', 'primary language still uses Russian grammar')
})

test('late English fallback plugin translations retain English plural grammar after freeze', () => {
  const i18n = new I18n({ __lang: 'ru', existing: forms }, {}, 'ru')
  i18n.mergeFallback({ 'plugin.count': { one: 'One ({count})', other: 'Many ({count})' } })
  i18n.freeze()
  assert.equal(i18n.plural('plugin.count', 21), 'Many (21)')
  assert.equal(i18n.plural('plugin.count', 1), 'One (1)')
  assert.equal(i18n.plural('existing', 21), 'one:21')
})
test('regional and case-insensitive Russian locale tags select Russian plural rules', () => {
  for (const tag of ['ru-RU', 'ru_RU', 'RU', 'RU-ru']) {
    const i18n = new I18n({ amount: forms }, undefined, tag)
    for (const value of [1, 2, 5, 11, 21, 22, 101]) {
      assert.equal(
        i18n.plural('amount', value),
        `${new Intl.PluralRules('ru').select(value)}:${value}`,
        `plural form for ${tag}, count ${value}`,
      )
    }
  }
})

test('regional Russian primary and English fallback follow their respective language rules', () => {
  const i18n = new I18n(
    { native: forms },
    { fallback: { one: 'one', other: 'other' } },
    'ru-RU',
  )
  assert.equal(i18n.plural('native', 21), 'one:21')
  assert.equal(i18n.plural('fallback', 21), 'other')
})

test('primary and fallback locale merges own their forms and cannot change a frozen editor dictionary', () => {
  const primary = { text: 'Primary', amount: { one: 'one:{count}', other: 'other:{count}' } }
  const fallback = { text: 'Fallback', amount: { one: 'fallback one', other: 'fallback other' } }
  const first = new I18n(primary, fallback, 'ru')
  const second = new I18n(primary, fallback, 'ru')
  const forms = { one: 'first {count}', few: 'few {count}', other: 'many {count}' }
  const translated = { one: 'fallback {count}', other: 'fallback many {count}' }
  first.merge({ amount: forms, empty: '' })
  first.mergeFallback({ added: translated, empty: 'not empty' })
  forms.one = 'caller change'
  translated.other = 'caller change'
  assert.equal(first.t('text'), 'Primary')
  assert.equal(first.t('empty'), '')
  assert.equal(first.has('added'), true)
  assert.equal(second.has('added'), false)
  assert.equal(first.plural('amount', 21), 'first 21')
  assert.equal(first.plural('added', 21), 'fallback many 21')
  assert.equal(second.plural('amount', 21), 'one:21')
  assert.equal(first.isFrozen, false)
  first.freeze()
  first.freeze()
  assert.equal(first.isFrozen, true)
  assert.throws(() => first.merge({ text: 'late' }), /frozen/)
  assert.throws(() => first.mergeFallback({ added: 'late' }), /frozen/)
  assert.equal(first.t('text'), 'Primary')
  assert.equal(first.plural('added', 21), 'fallback many 21')
  assert.equal(Object.isFrozen(forms), false)
  assert.equal(Object.isFrozen(translated), false)
  second.merge({ text: 'Second editor' })
  assert.equal(second.t('text'), 'Second editor')
  assert.equal(first.t('text'), 'Primary')
})

test('plural fallback forms preserve empty messages, inject the actual count and support ordinary strings', () => {
  const i18n = new I18n({ amount: { one: '', other: 'Count {count}: {label}' },
    partial: { few: 'Few {count}' }, plain: 'Count {count}: {label}' }, undefined, 'ru')
  const params = { count: 99, label: 'items' }
  assert.equal(i18n.plural('amount', 1, params), '')
  assert.equal(i18n.plural('amount', 2, params), 'Count 2: items')
  assert.equal(i18n.plural('partial', 1), 'Few 1')
  assert.equal(i18n.t('partial'), 'Few {count}')
  assert.equal(i18n.plural('plain', 3, params), 'Count 3: items')
  assert.deepEqual(params, { count: 99, label: 'items' })
})
