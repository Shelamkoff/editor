import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import test from 'node:test'

const CANONICAL_ACCENT = '#4357b4'

// These files declare literal palette values in flat, named rules. Inspect
// the effective declaration within that rule, not arbitrary text in the file.
// This is not a CSS cascade or computed-style test; browser fixtures own that.
function readToken(css, selector, name) {
  let value
  for (const [, selectors, declarations] of css.replace(/\/\*[\s\S]*?\*\//g, '').matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
    if (!selectors.split(',').some(rule => rule.trim() === selector)) continue
    for (const declaration of declarations.split(';')) {
      const colon = declaration.indexOf(':')
      if (colon >= 0 && declaration.slice(0, colon).trim() === `--${name}`) value = declaration.slice(colon + 1).trim()
    }
  }
  return value
}

function relativeLuminance(hex) {
  const value = hex.replace('#', '')
  const normalized = value.length === 3
    ? [...value].map(channel => channel.repeat(2)).join('')
    : value
  const channels = normalized.match(/[a-f\d]{2}/gi).map(channel => parseInt(channel, 16) / 255)
  const [red, green, blue] = channels.map(value => value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4)
  return (0.2126 * red) + (0.7152 * green) + (0.0722 * blue)
}

function contrastRatio(foreground, background) {
  const lighter = Math.max(relativeLuminance(foreground), relativeLuminance(background))
  const darker = Math.min(relativeLuminance(foreground), relativeLuminance(background))
  return (lighter + 0.05) / (darker + 0.05)
}

test('explicit light and dark themes preserve the previous editor accent color', async () => {
  const [variables, dark, light] = await Promise.all([
    readFile(new URL('./themes/variables.css', import.meta.url), 'utf8'),
    readFile(new URL('./themes/dark.css', import.meta.url), 'utf8'),
    readFile(new URL('./themes/light.css', import.meta.url), 'utf8'),
  ])

  assert.equal(readToken(variables, '.oe-editor', 'oe-accent'), CANONICAL_ACCENT)
  assert.equal(readToken(dark, '.oe-theme-dark', 'oe-accent'), CANONICAL_ACCENT)
  assert.equal(readToken(light, '.oe-theme-light', 'oe-accent'), CANONICAL_ACCENT)
  assert.equal(readToken(light, '.oe-theme-light', 'oe-accent-text'), CANONICAL_ACCENT)
  assert.equal(readToken(light, '.oe-theme-light', 'oe-border-focus'), '#565656')
  assert.equal(readToken(light, '.oe-theme-light', 'oe-code-inline-text'), CANONICAL_ACCENT)
})

test('Graphite keeps the Calyth palette and usable contrast for its editor roles', async () => {
  const css = await readFile(new URL('./themes/graphite.css', import.meta.url), 'utf8')
  const token = name => readToken(css, '.oe-editor.oe-theme-graphite', `oe-${name}`)
  for (const [name, value] of Object.entries({
    bg: '#191919', card: '#1f1f1f', surface: '#272727', 'surface-elevated': '#303030',
    'input-bg': '#343434', 'text-1': '#f0f0f0', 'text-2': '#c5c5c5',
    accent: '#2b549b', 'accent-text': '#9bbcff', 'border-focus': '#aeaeae', danger: '#f88d93',
  })) assert.equal(token(name), value, name)

  for (const [text, background] of [
    ['text-1', 'bg'], ['text-2', 'card'], ['text-3', 'input-bg'],
    ['accent-text', 'surface'], ['danger', 'card'], ['text-on-accent', 'accent'],
  ]) assert.ok(contrastRatio(token(text), token(background)) >= 4.5, `${text} against ${background}`)
  assert.ok(contrastRatio(token('border-focus'), token('input-bg')) >= 3, 'focus against control')
})

test('filled toolbar fields keep text and placeholder contrast in every interactive state', async () => {
  const base = await readFile(new URL('./themes/variables.css', import.meta.url), 'utf8')
  assert.equal(readToken(base, '.oe-editor', 'oe-field-placeholder'), 'var(--oe-text-2)')
  for (const theme of ['graphite', 'dark', 'light']) {
    const css = await readFile(new URL(`./themes/${theme}.css`, import.meta.url), 'utf8')
    const selector = theme === 'graphite' ? '.oe-editor.oe-theme-graphite' : `.oe-theme-${theme}`
    const token = name => readToken(css, selector, `oe-${name}`)
    const surfaces = ['input-bg', 'input-bg-hover', 'input-bg-focus'].map(token)
    assert.equal(new Set(surfaces).size, 3, `${theme} needs distinct rest, hover and focus fills`)
    for (const background of surfaces) {
      for (const foreground of ['text-1', 'text-2']) {
        assert.ok(contrastRatio(token(foreground), background) >= 4.5, `${theme} ${foreground} on ${background}`)
      }
    }
  }
})

test('light theme tertiary text keeps accessible contrast', async () => {
  const light = await readFile(new URL('./themes/light.css', import.meta.url), 'utf8')
  const background = readToken(light, '.oe-theme-light', 'oe-bg')
  const tertiaryText = readToken(light, '.oe-theme-light', 'oe-text-3')

  assert.ok(contrastRatio(tertiaryText, background) >= 4.5)
})


test('Graphite renderer matches the documented editor palette for shared semantic roles', async () => {
  const css = await readFile(new URL('./themes/graphite.css', import.meta.url), 'utf8')
  const editor = name => readToken(css, '.oe-editor.oe-theme-graphite', `oe-${name}`)
  const renderer = name => readToken(css, '.editor-content.editor-content--graphite', `er-${name}`)
  for (const role of ['bg', 'text-1', 'text-2', 'text-3', 'accent', 'accent-text', 'border', 'border-hover', 'text-on-accent', 'danger']) {
    assert.ok(editor(role), `missing editor role ${role}`)
    assert.equal(renderer(role), editor(role), role)
  }
  assert.equal(renderer('focus-ring'), editor('border-focus'))
  for (const [text, background] of [
    ['text-1', 'bg'], ['text-2', 'surface'], ['text-3', 'surface'],
    ['accent-text', 'surface'], ['danger', 'surface'], ['text-on-accent', 'accent'],
  ]) assert.ok(contrastRatio(renderer(text), renderer(background)) >= 4.5, `${text} against ${background}`)
  assert.ok(contrastRatio(renderer('focus-ring'), renderer('surface')) >= 3)
})
